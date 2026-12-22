import { useQueryClient } from "@tanstack/react-query";
import { type FormEvent, type ReactNode, useState } from "react";
import { Navigate, useLocation, useNavigate } from "react-router";
import { api } from "@/lib/api";
import { keys, useProjects } from "@/lib/data";
import { myZone } from "@/lib/time";
import type { Project } from "@/lib/types";
import { Sky, SkyHead } from "@/shell/Sky";
import { TopBar } from "@/shell/Shell";
import { Button, Failed, Field, Icon, Loading } from "@/ui";
import { Stamp } from "@/ui/Stamp";
import "./settings/settings.css";

const HOW = [
  ["08:45", "Write your posts", "For LinkedIn and X, on your own or with a writing engine."],
  ["12:30", "Give each one a time", "Nothing publishes by itself. You always press post."],
  ["19:30", "See your feed early", "Slide forward in time and look before anyone else does."],
];

function Frame({ lead, back, children }: { lead: string; back?: ReactNode; children: ReactNode }) {
  return (
    <main><Sky view={{ hour: 20, size: "tall" }} top={<TopBar left={<span className="project">Soonfeed</span>} />}>
      <SkyHead title="See your feed before it happens." lead={lead}>{back}</SkyHead>
      <div className="page proj">{children}</div>
    </Sky></main>
  );
}

/** First screen: open the last project, choose one, or start one. */
export default function Projects() {
  const all = useProjects(), go = useNavigate(), qc = useQueryClient(), making = useLocation().pathname === "/new";
  const [name, setName] = useState(""), [about, setAbout] = useState(""), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  if (all.isPending) return <Frame lead="Opening your projects."><Loading /></Frame>;
  if (all.error) return <Frame lead="Something is in the way."><Failed what="Your projects" error={all.error} retry={() => all.refetch()} /></Frame>;
  const last = localStorage.getItem("soonfeed.project"), good = all.data.filter((p) => !p.error), lastOne = good.find((p) => p.slug === last);
  if (!making && lastOne) return <Navigate to={`/${lastOne.slug}/today`} replace />;
  const choosing = !making && good.length > 0;
  const start = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError("");
    try {
      const p = await api<Project>("/projects", { json: { name, about, tz: myZone() } });
      await qc.invalidateQueries({ queryKey: keys.projects });
      go(`/${p.slug}/settings`);
    } catch (err) { setError((err as Error).message); setBusy(false); }
  };
  return (
    <Frame lead={choosing ? "Which project?" : "Start a project. It takes a name and one sentence."} back={making && lastOne && <Button look="quiet" onClick={() => go(`/${lastOne.slug}/today`)}><Icon name="back" size={18} />Back to {lastOne.name}</Button>}>
      {!making && all.data.length > 0 && <ul className="proj-cards" aria-label="Your projects">{all.data.map((p) => (
        <li key={p.slug}>
          <button type="button" className="proj-card" disabled={!!p.error} title={p.error} onClick={() => go(`/${p.slug}/today`)}>
            <span className="proj-dot" style={{ background: p.color }} aria-hidden="true" />
            <span className="proj-words"><strong>{p.name}</strong>{p.about && <span className="muted">{p.about}</span>}</span>
            <Icon name="next" />
          </button>
          {p.error && <p className="small" role="alert">{p.error}</p>}
        </li>))}</ul>}
      <div className="proj-start">
        <form className="proj-form" onSubmit={start} aria-labelledby="proj-new">
          <h2 id="proj-new">{good.length ? "Start a new one" : "Your first project"}</h2>
          <p className="muted">One project per app, product or person you post for. Its posts, files and memory live in their own folder on this computer.</p>
          <Field label="Name" error={error}><input className="input" value={name} onChange={(e) => setName(e.target.value)} required maxLength={50} autoFocus={making} /></Field>
          <Field label="What is it, in a sentence?"><input className="input" value={about} onChange={(e) => setAbout(e.target.value)} maxLength={200} /></Field>
          <Button type="submit" disabled={busy || !name.trim()}>Start project</Button>
        </form>
        <ul className="proj-how">{HOW.map(([clock, title, text]) => <li key={clock}><Stamp clock={clock!} /><div><h3>{title}</h3><p>{text}</p></div></li>)}</ul>
      </div>
    </Frame>
  );
}
