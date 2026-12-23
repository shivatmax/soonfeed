/** Pure moves on a post's parts: split, merge, reorder, and cutting long pasted text into a thread. */
import twitter from "twitter-text";
import type { Part, Platform, Post } from "@/lib/types";
import { X_LIMIT, xCount, xFits } from "@/lib/xcount";

/** A part on screen. `k` stays with it through reorders; `joint` is the space a split took out, so a merge puts it back. */
export interface DPart extends Part { k: string; joint?: string }
export interface Draft { parts: DPart[]; title: string; note: string; hooks: string[] }

let n = 0;
export const uid = () => `p${Date.now().toString(36)}-${++n}`;
export const blank = (role: Part["role"] = "reply"): DPart => ({ k: uid(), role, text: "", delay_min: 0, media: [] });

/** The title someone typed; "" when the server only borrowed the first line. */
export function rawTitle(p: Pick<Post, "title" | "parts">): string {
  const line = (p.parts[0]?.text ?? "").split("\n").map((l) => l.trim()).find(Boolean) ?? "";
  return p.title === ([...line].slice(0, 140).join("") || "Untitled post") ? "" : p.title;
}
export const draftOf = (p: Post, old: DPart[] = []): Draft => ({
  parts: p.parts.map((x, i) => ({ ...x, id: undefined, k: old[i]?.k ?? uid() })), title: rawTitle(p), note: p.note, hooks: [...p.hooks],
});

/** The first post is always the body; nothing else is. */
const fix = (parts: DPart[]): DPart[] =>
  parts.map((p, i) => (i === 0 ? (p.role === "body" && !p.delay_min ? p : { ...p, role: "body", delay_min: 0 }) : p.role === "body" ? { ...p, role: "reply" } : p));

export function splitAt(parts: DPart[], i: number, pos: number): DPart[] {
  const p = parts[i]!;
  const head = p.text.slice(0, pos), tail = p.text.slice(pos);
  const left = head.trimEnd(), right = tail.trimStart();
  const joint = head.slice(left.length) + tail.slice(0, tail.length - right.length);
  const keep = left !== ""; // media stays with the first words
  return fix([...parts.slice(0, i), { ...p, text: left, media: keep ? p.media : [] }, { ...blank(), text: right, joint, media: keep ? [] : p.media }, ...parts.slice(i + 1)]);
}

export const canMerge = (parts: DPart[], i: number, platform: Platform) => i > 0 && i < parts.length && (platform === "x" || parts[i - 1]!.role !== "body");

/** Joins a part onto the one before. Returns the new parts and where the seam is. */
export function mergeUp(parts: DPart[], i: number): { parts: DPart[]; at: number; k: string } {
  const a = parts[i - 1]!, b = parts[i]!;
  const joint = b.joint ?? (a.text && b.text && !/\s$/.test(a.text) && !/^\s/.test(b.text) ? "\n\n" : "");
  const merged = { ...a, text: a.text + joint + b.text, media: [...a.media, ...b.media] };
  return { parts: fix([...parts.slice(0, i - 1), merged, ...parts.slice(i + 1)]), at: a.text.length + joint.length, k: a.k };
}

export function canMove(parts: DPart[], from: number, to: number, platform: Platform): boolean {
  if (from === to || from < 0 || to < 0 || from >= parts.length || to >= parts.length) return false;
  return platform === "x" || (parts[from]!.role === "reply" && parts[to]!.role === "reply");
}
export function move(parts: DPart[], from: number, to: number): DPart[] {
  const out = [...parts];
  const [p] = out.splice(from, 1);
  out.splice(to, 0, { ...p!, joint: undefined });
  return fix(out);
}
export const removeAt = (parts: DPart[], i: number) => fix(parts.filter((_, j) => j !== i));
export const insertAt = (parts: DPart[], i: number, p: DPart) => fix([...parts.slice(0, i), p, ...parts.slice(i)]);

export function replaceFirstLine(text: string, line: string): string {
  const lines = text.split("\n"), i = lines.findIndex((l) => l.trim());
  if (i < 0) return line;
  lines[i] = line;
  return lines.join("\n");
}
export const firstLine = (text: string) => text.split("\n").map((l) => l.trim()).find(Boolean) ?? "";

/* ---- long text into a thread */
export interface Chunk { text: string; joint: string }

/** A line with only --- is always a cut. Long pieces are then cut at paragraph, sentence, line or word ends, never inside a link or an emoji. */
export function smartSplit(input: string, limit = X_LIMIT): Chunk[] {
  const out: Chunk[] = [];
  let joint = "";
  input.trim().split(/^([ \t]*---[ \t]*)$/m).forEach((block, i) => {
    const core = i % 2 ? "" : block.trim();
    if (!core) { joint += block; return; }
    const lead = block.indexOf(core);
    const [first, ...rest] = bySize(core, limit);
    out.push({ text: first!.text, joint: out.length ? joint + block.slice(0, lead) : "" }, ...rest);
    joint = block.slice(lead + core.length);
  });
  return out.length ? out : [{ text: "", joint: "" }];
}

function bySize(input: string, limit: number): Chunk[] {
  const out: Chunk[] = [];
  let rest = input, joint = "";
  while (xCount(rest) > limit) {
    const cut = cutPoint(rest, limit);
    if (cut <= 0 || cut >= rest.length) break;
    const head = rest.slice(0, cut), tail = rest.slice(cut);
    const left = head.trimEnd(), right = tail.trimStart();
    out.push({ text: left, joint });
    joint = head.slice(left.length) + tail.slice(0, tail.length - right.length);
    rest = right;
  }
  out.push({ text: rest, joint });
  return out;
}

function cutPoint(text: string, limit: number): number {
  const links = twitter.extractUrlsWithIndices(text, { extractUrlsWithoutProtocol: true }).map((u) => u.indices);
  const inLink = (i: number) => links.some(([a, b]) => i > a && i < b);
  const fits = (i: number) => i > 0 && !inLink(i) && xCount(text.slice(0, i).trimEnd()) <= limit;
  const max = xFits(text, limit);
  // Links count 23 however long they are, so a good cut can lie past the plain prefix that fits.
  const reach = Math.max(max, ...links.filter(([a]) => a <= max).map(([, b]) => b + 40));
  const last = (re: RegExp) => [...text.matchAll(re)].map((m) => m.index + m[0].length).filter((i) => i <= reach + 2 && fits(i)).pop() ?? 0;
  const para = last(/\n[ \t]*\n\s*/g);
  if (para >= max / 2) return para;
  const sentence = Math.max(para, last(/[.!?…]["'”’)\]]*\s+|[。！？]\s*/g));
  if (sentence) return sentence;
  const soft = last(/\n+/g) || last(/\s+/g);
  if (soft) return soft;
  let hard = 0;
  for (const { index } of new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)) {
    if (index > reach) break;
    if (fits(index)) hard = index;
  }
  return hard;
}

/* ---- bold: Unicode's mathematical sans-serif bold letters and digits, which every composer takes */
const RANGES = [["A", "Z", 0x1d5d4], ["a", "z", 0x1d5ee], ["0", "9", 0x1d7ec]] as const;
const PLAIN = /[A-Za-z0-9]/g, BOLD = /[\u{1D5D4}-\u{1D607}\u{1D7EC}-\u{1D7F5}]/gu;
export const hasBold = (text: string) => text.search(BOLD) >= 0;

function boldOf(c: string): string {
  const [from, , to] = RANGES.find(([a, b]) => c >= a && c <= b)!;
  return String.fromCodePoint(to + c.charCodeAt(0) - from.charCodeAt(0));
}

/** What must stay as typed to keep working: links, addresses, tags, mentions and [NEED] gaps. */
function kept(text: string): (readonly [number, number])[] {
  const found = [...text.matchAll(/\S+@\S+\.\S+|(?<![\p{L}\p{N}_&])[#@＃＠][\p{L}\p{M}\p{N}_]+(?:[.-][\p{L}\p{N}_]+)*|\[(?:NEED|TODO|TBD|INSERT)[^\]]*\]/gu)];
  return [...found.map((m) => [m.index, m.index + m[0].length] as const), ...twitter.extractUrlsWithIndices(text, { extractUrlsWithoutProtocol: true }).map((u) => u.indices)];
}

/** Bolds what can be bolded in the selection; when nothing can, the selection goes back to plain. */
export function toggleBold(text: string, start: number, end: number): { text: string; start: number; end: number } {
  const skip = kept(text), picked = text.slice(start, end);
  const bolder = picked.replace(PLAIN, (c, i: number) => (skip.some(([a, b]) => start + i >= a && start + i < b) ? c : boldOf(c)));
  const out = bolder !== picked ? bolder : picked.replace(BOLD, (c) => c.normalize("NFKC"));
  return { text: text.slice(0, start) + out + text.slice(end), start, end: start + out.length };
}
