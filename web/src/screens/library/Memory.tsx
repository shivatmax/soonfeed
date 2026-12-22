import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { useMemoryFiles, useProject, useSlug } from "@/lib/data";
import { useMedia } from "@/lib/media";
import type { MemoryFile } from "@/lib/types";
import { Button, Failed, Field, Icon, Loading, Segmented, Sheet } from "@/ui";
import { CopyPath } from "./CopyPath";
import { LibHead } from "./head";
import { Markdown } from "./markdown";
import { describeFile, goldName, GROUPS, groupOf, listed, mark, needs, unfilled } from "./memoryFiles";
import { readMemory, useSaver, writeMemory } from "./memoryStore";

export default function Memory() {
  const slug = useSlug(), files = useMemoryFiles(), project = useProject(), phone = useMedia("(max-width: 699px)");
  const [params] = useSearchParams(), [adding, setAdding] = useState(false);
  if (files.error) return <><LibHead tab="memory" /><Failed what="The memory files" error={files.error} retry={() => files.refetch()} /></>;
  if (!files.data) return <><LibHead tab="memory" /><Loading /></>;
  const all = listed(files.data), asked = params.get("file");
  const current = all.find((f) => f.name === asked) ?? (phone ? undefined : all[0]);
  const to = (name: string) => `/${slug}/library/memory?file=${encodeURIComponent(name)}`;
  return (
    <div className="lib-memory">
      {!current && <LibHead tab="memory" />}
      {!(phone && current) && (
        <nav className="lib-mlist" aria-label="Memory files">
          {GROUPS.map((group) => {
            const mine = all.filter((f) => groupOf(f.name) === group);
            if (!mine.length && group !== "Gold posts") return null;
            return (
              <section key={group}>
                <h3>{group}</h3>
                <ul>{mine.map((f) => {
                  const [title, what] = describeFile(f.name), gap = group === "Gold posts" ? "" : mark(f.text);
                  return (
                    <li key={f.name}>
                      <Link to={to(f.name)} aria-current={current?.name === f.name ? "true" : undefined}>
                        <strong>{title}</strong><span className="small muted">{what}</span>{gap && <span className="lib-gap small">{gap}</span>}
                      </Link>
                    </li>
                  );
                })}</ul>
                {group === "Gold posts" && <Button look="quiet" onClick={() => setAdding(true)}><Icon name="plus" size={18} />Paste a post</Button>}
              </section>
            );
          })}
          {project.data && <CopyPath path={`${project.data.folder}/memory`} note="On disk, for you and your agents:" />}
        </nav>
      )}
      {current && <Editor key={current.name} file={current} back={phone ? `/${slug}/library/memory` : ""} />}
      {adding && <AddGold taken={all.map((f) => f.name)} onClose={() => setAdding(false)} />}
    </div>
  );
}

function Editor({ file, back }: { file: MemoryFile; back: string }) {
  const slug = useSlug(), qc = useQueryClient(), { saver, state } = useSaver(qc, slug, file);
  const [view, setView] = useState<"edit" | "read">(() => (unfilled(state.draft) ? "edit" : "read"));
  const [title, what] = describeFile(file.name), gaps = needs(state.draft);
  const word = { saved: "Saved", dirty: "Not saved yet", saving: "Saving", conflict: "Changed on disk", error: "Not saved" }[state.status];
  return (
    <section className="lib-editor" aria-label={title}>
      <LibHead tab="memory">
        {view === "read" ? <Button onClick={() => setView("edit")}><Icon name="edit" size={20} />Edit {title.toLowerCase()}</Button>
          : state.status === "saved" ? <Button onClick={() => setView("read")}><Icon name="check" size={20} />Done</Button>
          : <Button onClick={() => void saver.flush()}><Icon name="check" size={20} />Save</Button>}
      </LibHead>
      {back && <Link className="btn plain lib-back" to={back}><Icon name="back" size={18} />All files</Link>}
      <header>
        <div><h2>{title}</h2><p className="small muted">{what} <code>{file.name}</code></p></div>
        <Segmented label="View" value={view} options={[{ value: "edit", label: "Edit" }, { value: "read", label: "Read" }]} onChange={setView} />
      </header>
      <p className="small lib-status"><span role="status">{word}</span>{gaps > 0 && <span className="lib-gap">{gaps} [NEED] {gaps === 1 ? "gap" : "gaps"} left</span>}</p>
      {state.status === "conflict" && (
        <div className="lib-conflict" role="alert">
          <p><strong><Icon name="bang" size={18} />This file changed on disk while you were editing.</strong> Nothing has been written over. Choose which to keep.</p>
          <details><summary>Show the version on disk</summary><pre>{state.disk || "(empty)"}</pre></details>
          <div><Button look="dark" onClick={() => void saver.keepMine()}>Keep mine</Button><Button look="quiet" onClick={saver.takeDisk}>Use the one on disk</Button></div>
        </div>
      )}
      {state.status === "error" && <div className="lib-conflict" role="alert"><p>{state.error} Your words are still here.</p><div><Button look="quiet" onClick={() => void saver.flush()}>Try again</Button></div></div>}
      {view === "edit" ? (
        <textarea className="input lib-text" aria-label={`${title}, text`} value={state.draft} spellCheck
          onChange={(e) => saver.edit(e.target.value)} onBlur={() => void saver.flush()}
          onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === "s") { e.preventDefault(); void saver.flush(); } }} />
      ) : state.draft.trim() ? <div className="lib-reading"><Markdown text={state.draft} /></div> : <p className="lib-reading muted">Nothing written yet.</p>}
    </section>
  );
}

function AddGold({ taken, onClose }: { taken: string[]; onClose: () => void }) {
  const slug = useSlug(), qc = useQueryClient(), go = useNavigate();
  const [title, setTitle] = useState(""), [text, setText] = useState(""), [busy, setBusy] = useState(false), [problem, setProblem] = useState("");
  const add = async () => {
    setBusy(true);
    setProblem("");
    try {
      const today = new Date().toISOString().slice(0, 10), used = [...taken];
      let name = goldName(title || (text.split("\n")[0] ?? ""), used, today);
      while (await readMemory(slug, name)) { used.push(name); name = goldName(title || (text.split("\n")[0] ?? ""), used, today); }
      await writeMemory(qc, slug, name, `${text.trim()}\n`);
      onClose();
      go(`/${slug}/library/memory?file=${encodeURIComponent(name)}`);
    } catch (e) {
      setProblem((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Sheet title="Add a gold post" onClose={() => { if (!text.trim() || window.confirm("Close without adding this post?")) onClose(); }}>
      <form className="lib-gold" onSubmit={(e) => { e.preventDefault(); void add(); }}>
        <Field label="The post" hint="Paste one you are proud of. It is studied for voice, never for facts."><textarea className="input" rows={10} required value={text} onChange={(e) => setText(e.target.value)} /></Field>
        <Field label="Short name" hint="Optional. Becomes the file name."><input className="input" value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
        {problem && <p className="lib-bad" role="alert">{problem}</p>}
        <Button type="submit" look="dark" disabled={busy || !text.trim()}>Add post</Button>
      </form>
    </Sheet>
  );
}
