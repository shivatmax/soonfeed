/** Numbers you read on the platform, typed here or imported from a file, with a preview before anything is stored. */
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ApiError, api, projectPath } from "@/lib/api";
import { useSlug } from "@/lib/data";
import { SITE } from "@/lib/states";
import type { Post } from "@/lib/types";
import { Button, Field, PlatformMark, Sheet, useToast } from "@/ui";

export interface Due { post_id: number; checkpoint: "24h" | "3d" | "7d"; due_at: string }
const AFTER = { "24h": "24 hours", "3d": "3 days", "7d": "7 days" } as const;
const MAIN = [["impressions", "Impressions"], ["reactions", "Reactions"], ["comments", "Comments"], ["reposts", "Reposts"]] as const;
const MORE = [["clicks", "Clicks"], ["saves", "Saves"], ["profile_visits", "Profile visits"], ["followers_gained", "New followers"]] as const;
export const restartWords = (e: unknown) => (e instanceof ApiError && e.status === 404 ? "Restart Soonfeed to use numbers." : e instanceof Error ? e.message : "That didn't work.");

const FIRST = 3;
/** One closed row per post, so the page stays short. A row you opened stays, whatever else becomes due while you type. */
export function NumbersList({ due }: { due: { post: Post; due: Due }[] }) {
  const [opened, setOpened] = useState<number[]>([]), [all, setAll] = useState(false);
  const shown = due.filter(({ post }, i) => all || i < FIRST || opened.includes(post.id));
  return (
    <>
      <ul className="today-forms">{shown.map(({ post, due: d }) => (
        <li key={post.id}><NumbersForm post={post} due={d} onOpen={() => setOpened((o) => (o.includes(post.id) ? o : [...o, post.id]))} /></li>
      ))}</ul>
      {due.length > shown.length && <Button look="plain" onClick={() => setAll(true)}>Show all {due.length}</Button>}
    </>
  );
}

function NumbersForm({ post, due, onOpen }: { post: Post; due: Due; onOpen: () => void }) {
  const slug = useSlug(), qc = useQueryClient(), toast = useToast();
  const [values, setValues] = useState<Record<string, string>>({}), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const filled = Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim()));
  const field = ([key, label]: readonly [string, string]) => (
    <label key={key} className="today-num"><span className="small">{label}</span>
      <input className="input" inputMode="decimal" autoComplete="off" value={values[key] ?? ""} onChange={(e) => setValues({ ...values, [key]: e.target.value })} /></label>
  );
  return (
    <details className="today-due" onToggle={(e) => { if (e.currentTarget.open) onOpen(); }}>
    <summary><PlatformMark platform={post.platform} size={18} /><span><strong>{post.title}</strong><span className="small muted">{AFTER[due.checkpoint]} after it went out</span></span></summary>
    <form className="today-numbers" aria-label={`Numbers for ${post.title}`} onSubmit={async (e) => {
      e.preventDefault();
      setBusy(true); setError("");
      try {
        await api(projectPath(slug, `/posts/${post.id}/numbers`), { json: { values: filled } });
        toast.say("Numbers saved");
        await qc.invalidateQueries({ queryKey: ["p", slug, "today"] });
      } catch (err) { setError(restartWords(err)); }
      finally { setBusy(false); }
    }}>
      {post.url && <a className="small today-read" href={post.url} target="_blank" rel="noopener noreferrer">Read them on {SITE[post.platform]}</a>}
      <div className="today-num-grid">{MAIN.map(field)}</div>
      <details><summary>More numbers</summary><div className="today-num-grid">{MORE.map(field)}</div></details>
      {error && <span className="today-error" role="alert">{error}</span>}
      <Button look="quiet" type="submit" disabled={busy || !Object.keys(filled).length}>Save numbers</Button>
    </form>
    </details>
  );
}

interface Preview {
  sheets: string[]; sheet: string; columns: string[]; mapping: Record<string, number | number[]>; problems: string[];
  rows: { row: number; post_id: number; title: string; how: "link" | "text"; values: Record<string, number> }[];
  unmatched: { row: number; reason: string; link: string; text: string }[];
}
const COLUMNS = [["link", "Link"], ["text", "Words"], ...MAIN, ...MORE] as const;

export function ImportButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button look="plain" onClick={() => setOpen(true)}>Import a file</Button>
      {open && <Sheet title="Import numbers" onClose={() => setOpen(false)}><Import done={() => setOpen(false)} /></Sheet>}
    </>
  );
}

function Import({ done }: { done: () => void }) {
  const slug = useSlug(), qc = useQueryClient(), toast = useToast();
  const [file, setFile] = useState<File | null>(null), [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const [chosen, setChosen] = useState<{ sheet?: string; mapping?: Preview["mapping"] }>({});

  const send = async <T,>(f: File, pick: typeof chosen, apply: boolean) => {
    const form = new FormData();
    form.set("file", f);
    if (pick.sheet !== undefined) form.set("sheet", pick.sheet);
    if (pick.mapping) form.set("mapping", JSON.stringify(pick.mapping));
    return api<T>(projectPath(slug, `/numbers/import${apply ? "?apply=true" : ""}`), { form });
  };
  const look = async (f: File, pick: typeof chosen) => {
    setChosen(pick); setBusy(true); setError("");
    try { setPreview(await send<Preview>(f, pick, false)); }
    catch (e) { setError(restartWords(e)); if (!pick.mapping) setPreview(null); }
    finally { setBusy(false); }
  };
  const column = (field: string) => { const c = (chosen.mapping ?? preview?.mapping)?.[field]; return Array.isArray(c) ? c[0] : c; };

  return (
    <div className="today-import">
      <Field label="A CSV or XLSX file" hint="LinkedIn's own analytics export, or any table with the post's link or words and its numbers. You see what matches before anything is saved.">
        <input className="input" type="file" accept=".csv,.tsv,.xlsx" onChange={(e) => { const f = e.target.files?.[0] ?? null; setFile(f); setPreview(null); if (f) void look(f, {}); }} />
      </Field>
      {error && <p className="today-error" role="alert">{error}</p>}
      {busy && <p role="status">Reading the file</p>}
      {file && preview && (
        <>
          {preview.sheets.length > 1 && <Field label="Sheet"><select className="input" value={preview.sheet} onChange={(e) => look(file, { sheet: e.target.value })}>{preview.sheets.map((s) => <option key={s}>{s}</option>)}</select></Field>}
          <details open={!preview.rows.length}>
            <summary>Which column is which</summary>
            <div className="today-num-grid">{COLUMNS.map(([key, label]) => (
              <label key={key} className="today-num"><span className="small">{label}</span>
                <select className="input" value={column(key) ?? ""} onChange={(e) => {
                  const mapping = { ...(chosen.mapping ?? preview.mapping) };
                  if (e.target.value === "") delete mapping[key]; else mapping[key] = key === "link" || key === "text" ? [Number(e.target.value)] : Number(e.target.value);
                  void look(file, { sheet: preview.sheet, mapping });
                }}>
                  <option value="">Not used</option>
                  {preview.columns.map((c, i) => <option key={i} value={i}>{c || `Column ${i + 1}`}</option>)}
                </select></label>
            ))}</div>
          </details>
          {preview.problems.length > 0 && <ul className="today-error">{preview.problems.map((p) => <li key={p}>{p}</li>)}</ul>}
          <h3>{preview.rows.length} {preview.rows.length === 1 ? "post matches" : "posts match"}</h3>
          <ul className="today-rows">{preview.rows.map((r) => (
            <li key={r.post_id}><strong>{r.title}</strong><span className="small muted">Matched by {r.how === "link" ? "link" : "its first words"}. {Object.entries(r.values).map(([k, v]) => `${k.replace(/_/g, " ")} ${v.toLocaleString("en-GB")}`).join(", ")}</span></li>
          ))}</ul>
          {preview.unmatched.length > 0 && (
            <details><summary>{preview.unmatched.length} {preview.unmatched.length === 1 ? "row is" : "rows are"} left out</summary>
              <ul className="today-rows">{preview.unmatched.map((u, i) => <li key={i}><span>Row {u.row}: {u.reason}</span><span className="small muted">{u.text || u.link}</span></li>)}</ul>
            </details>
          )}
          <Button disabled={busy || !preview.rows.length} onClick={async () => {
            setBusy(true);
            try {
              const got = await send<{ added: number; already: number }>(file, chosen, true);
              toast.say(`Saved ${got.added}. ${got.already} already there.`);
              await qc.invalidateQueries({ queryKey: ["p", slug, "today"] });
              done();
            } catch (e) { setError(restartWords(e)); }
            finally { setBusy(false); }
          }}>Save these numbers</Button>
        </>
      )}
    </div>
  );
}
