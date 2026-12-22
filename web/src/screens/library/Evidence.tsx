import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useSearchParams } from "react-router";
import { api, ApiError, projectPath } from "@/lib/api";
import { useSlug } from "@/lib/data";
import { useMedia } from "@/lib/media";
import { Button, Empty, Failed, Field, Icon, Loading, Sheet, useToast } from "@/ui";
import { LibHead } from "./head";
import { safeUrl } from "./markdown";

export interface Source {
  id: number; kind: string; site: string; url: string; title: string; author: string; excerpt: string; published_at: string | null;
  score: number | null; comments: number | null; reposts: number | null; views: number | null; topic: string; why: string; saved: boolean | number; seen_at: string;
}
const NUMBERS = [["score", "Score"], ["comments", "Comments"], ["reposts", "Reposts"], ["views", "Views"]] as const;
const num = (n: number | null) => (n === null || n === undefined ? <span className="muted">not given</span> : n.toLocaleString("en-GB"));
const day = (s: string | null) => (s && !Number.isNaN(Date.parse(s)) ? new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" }).format(Date.parse(s)) : "not given");

/** In words and a shape, so it never rests on colour: does this source come with any numbers? */
function Proof({ s }: { s: Source }) {
  const has = NUMBERS.some(([k]) => s[k] !== null && s[k] !== undefined);
  return <span className={`lib-proof ${has ? "has" : ""}`}><Icon name={has ? "check" : "minus"} size={15} />{has ? "Has numbers" : "No numbers"}</span>;
}

function AddLink({ onClose }: { onClose: () => void }) {
  const slug = useSlug(), qc = useQueryClient(), toast = useToast();
  const [url, setUrl] = useState(""), [busy, setBusy] = useState(false), [problem, setProblem] = useState("");
  const add = async () => {
    setBusy(true);
    setProblem("");
    try {
      await api(projectPath(slug, "/sources/link"), { json: { url: url.trim() } });
      await qc.invalidateQueries({ queryKey: ["p", slug, "sources"] });
      toast.say("Link added");
      onClose();
    } catch (e) {
      setProblem((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Sheet title="Add a link" onClose={onClose}>
      <form className="lib-gold" onSubmit={(e) => { e.preventDefault(); void add(); }}>
        <Field label="Web address" hint="A post, article or discussion worth learning from."><input className="input" type="url" required placeholder="https://" value={url} onChange={(e) => setUrl(e.target.value)} /></Field>
        {problem && <p className="lib-bad" role="alert">{problem}</p>}
        <Button type="submit" look="dark" disabled={busy || !url.trim()}>{busy ? "Adding" : "Add link"}</Button>
      </form>
    </Sheet>
  );
}

function Claim({ s }: { s: Source }) {
  const href = safeUrl(s.url);
  return (
    <>
      {href ? <a className="lib-title" href={href} target="_blank" rel="noopener noreferrer">{s.title || s.url}</a> : <strong>{s.title || s.url}</strong>}
      <p className="small muted">{[s.author, s.published_at ? day(s.published_at) : "date not given", s.saved ? "saved" : ""].filter(Boolean).join(", ")}</p>
      {s.why && <p className="small">{s.why}</p>}
      {s.excerpt && <details className="small"><summary>Excerpt</summary><p>{s.excerpt}</p></details>}
    </>
  );
}

export default function Evidence() {
  const slug = useSlug(), narrow = useMedia("(max-width: 1099px)"), [adding, setAdding] = useState(false), [params, setParams] = useSearchParams();
  const site = params.get("site") ?? "", topic = params.get("topic") ?? "";
  const q = useQuery({ queryKey: ["p", slug, "sources"], queryFn: () => api<Source[]>(projectPath(slug, "/sources?limit=2000")), retry: false });
  const set = (key: string, value: string) => setParams((p) => { const n = new URLSearchParams(p); if (value) n.set(key, value); else n.delete(key); return n; }, { replace: true });

  const head = (add: boolean) => (
    <>
      <LibHead tab="evidence">{add && <Button onClick={() => setAdding(true)}><Icon name="plus" size={20} />Add a link</Button>}</LibHead>
      {adding && <AddLink onClose={() => setAdding(false)} />}
    </>
  );
  if (q.error) return <>{head(false)}{q.error instanceof ApiError && q.error.status === 404
    ? <Empty title="Saved research isn't available yet" action={<Button look="quiet" onClick={() => q.refetch()}>Try again</Button>}>This server doesn't list research yet. Restarting Soonfeed may fix it.</Empty>
    : <Failed what="Saved research" error={q.error} retry={() => q.refetch()} />}</>;
  if (!q.data) return <>{head(false)}<Loading /></>;
  if (!q.data.length) return <>{head(true)}<Empty title="No saved research yet">Research that your writer finds or you save will be listed here, with its numbers and a link.</Empty></>;

  const values = (k: "site" | "topic") => [...new Set(q.data.map((s) => s[k]).filter(Boolean))].sort();
  const rows = q.data.filter((s) => (!site || s.site === site) && (!topic || s.topic === topic));
  const filter = (label: string, key: "site" | "topic", value: string, all: string) => (
    <Field label={label}><select className="input" value={value} onChange={(e) => set(key, e.target.value)}><option value="">{all}</option>{values(key).map((v) => <option key={v}>{v}</option>)}</select></Field>
  );
  return (
    <div className="lib-evidence">
      {head(true)}
      <div className="lib-bar">{filter("Site", "site", site, "All sites")}{filter("Topic", "topic", topic, "All topics")}<p className="small muted" role="status">{rows.length} of {q.data.length}</p></div>
      {!rows.length ? <Empty title="Nothing matches" action={<Button look="quiet" onClick={() => setParams({}, { replace: true })}>Clear filters</Button>} />
        : narrow ? (
          <ul className="lib-stack">{rows.map((s) => (
            <li key={s.id}>
              <Proof s={s} />
              <Claim s={s} />
              <p className="small muted">{[s.site, s.topic].filter(Boolean).join(", ")}</p>
              <dl>{NUMBERS.map(([k, label]) => <div key={k}><dt>{label}</dt><dd>{num(s[k])}</dd></div>)}</dl>
            </li>
          ))}</ul>
        ) : (
          <div className="lib-tablewrap" tabIndex={0} role="group" aria-label="Saved research">
            <table>
              <thead><tr><th scope="col">What</th><th scope="col">Site</th><th scope="col">Topic</th><th scope="col">Proof</th>{NUMBERS.map(([k, label]) => <th key={k} scope="col" className="lib-num">{label}</th>)}</tr></thead>
              <tbody>{rows.map((s) => <tr key={s.id}><td><Claim s={s} /></td><td>{s.site}</td><td>{s.topic || <span className="muted">none</span>}</td><td><Proof s={s} /></td>{NUMBERS.map(([k]) => <td key={k} className="lib-num">{num(s[k])}</td>)}</tr>)}</tbody>
            </table>
          </div>
        )}
    </div>
  );
}
