/** What each memory file is for, what is still missing in it, and names for new ones. */
import type { MemoryFile } from "@/lib/types";

const KNOWN: Record<string, [string, string]> = {
  "facts.md": ["Facts", "Everything a post may claim comes from here."],
  "voice.md": ["Voice", "How your posts sound."],
  "audience.md": ["Audience", "Who the posts are for and what they care about."],
  "playbook.md": ["Playbook", "What has worked, with its proof."],
  "rubric.md": ["Rubric", "How each draft is scored before it reaches you."],
  "platforms/linkedin.md": ["LinkedIn rules", "Length, layout and link habits on LinkedIn."],
  "platforms/x.md": ["X rules", "Length, threads and link habits on X."],
  "stories.md": ["Stories", "Your answers to the questions before writing. They count as facts."],
  "gold/README.md": ["About gold posts", "What to put in this folder."],
};
export const describeFile = (name: string): [string, string] =>
  KNOWN[name] ?? [name.replace(/^.*\//, "").replace(/\.md$/, "").replace(/[-_]+/g, " "), name.startsWith("gold/") ? "A post you are proud of. Studied for voice, never for facts." : "Your own note."];

export const GROUPS = ["Basics", "Platforms", "Gold posts", "Other"] as const;
export const groupOf = (name: string): (typeof GROUPS)[number] =>
  name.startsWith("gold/") ? "Gold posts" : name.startsWith("platforms/") ? "Platforms" : name in KNOWN ? "Basics" : "Other";

const CORE = ["facts.md", "voice.md", "audience.md", "playbook.md", "rubric.md", "platforms/linkedin.md", "platforms/x.md"];
/** The files on disk, with the usual ones listed even when missing, in a steady order. */
export function listed(files: MemoryFile[]): MemoryFile[] {
  const all = [...files, ...CORE.filter((n) => !files.some((f) => f.name === n)).map((name) => ({ name, text: "" }))];
  const rank = (n: string) => (CORE.includes(n) ? CORE.indexOf(n) : CORE.length);
  return all.sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name));
}

export const needs = (text: string) => text.match(/\[NEED:[^\]]*\]/g)?.length ?? 0;
/** Only headings, gaps and empty bullets: nothing has been written yet. */
export const unfilled = (text: string) =>
  !text.replace(/^#.*$/gm, "").replace(/\[NEED:[^\]]*\]/g, "").split("\n").some((l) => {
    const rest = l.replace(/^\s*([-*+]|\d+[.)])\s*/, "").trim();
    return rest && !rest.endsWith(":");
  });

export function mark(text: string): string {
  if (unfilled(text)) return "Not filled in yet";
  const n = needs(text);
  return n ? `${n} ${n === 1 ? "gap" : "gaps"} to fill` : "";
}

/** "gold/our-launch.md", never one that is already there. */
export function goldName(title: string, taken: string[], today: string): string {
  const stem = title.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+/, "").slice(0, 50).replace(/-+$/, "") || `post-${today}`;
  const used = new Set(taken.map((n) => n.toLowerCase()));
  let name = `gold/${stem}.md`;
  for (let n = 2; used.has(name); n++) name = `gold/${stem}-${n}.md`;
  return name;
}

/** The starter facts file still has its first gap. */
export const factsEmpty = (text: string) => !text.trim() || /\[NEED: one or two sentences\]/.test(text);

/** Puts what the person typed under the matching heading; blank answers leave that part alone. */
export function fillFacts(text: string, answers: { what: string; does: string; links: string }): string {
  let out = text.trim() ? text : "# Facts\n";
  const bullets = (s: string) => s.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => `- ${l.replace(/^[-*]\s+/, "")}`).join("\n");
  for (const [heading, body] of [["What it is", answers.what.trim()], ["What it does (true today)", bullets(answers.does)], ["Links", bullets(answers.links)]] as const) {
    if (!body) continue;
    const lines = out.split("\n"), at = lines.findIndex((l) => l.trim() === `## ${heading}`);
    if (at < 0) { out = `${out.trimEnd()}\n\n## ${heading}\n\n${body}\n`; continue; }
    let end = at + 1;
    while (end < lines.length && !lines[end]!.startsWith("## ")) end++;
    const kept = lines.slice(at + 1, end).join("\n").replace(/\[NEED:[^\]]*\]/g, "").replace(/^-\s*$/gm, "").trim();
    lines.splice(at, end - at, `## ${heading}`, "", kept ? `${kept}\n${body}` : body, "");
    out = lines.join("\n");
  }
  return out.replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
}
