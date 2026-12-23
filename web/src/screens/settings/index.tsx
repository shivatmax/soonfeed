import { type ComponentType, lazy, Suspense, useState } from "react";
import { api, ApiError, projectPath } from "@/lib/api";
import { useMemoryFiles, useProject, useSlug } from "@/lib/data";
import { PageHead } from "@/shell/PageHead";
import { Button, Failed, Icon, type IconName, Loading } from "@/ui";
import { CopyPath } from "../library/CopyPath";
import { factsEmpty } from "../library/memoryFiles";
import "../library/library.css";
import { YourVoice } from "../ideas/Voice";
import { FirstRun } from "./FirstRun";
import { Look } from "./Look";
import { ProfileCard } from "./Profile";
import { ProjectForm } from "./ProjectForm";
import "./settings.css";

// Built elsewhere; shown when it is there.
const engine = Object.values(import.meta.glob<{ default: ComponentType }>("../ideas/EngineSettings.tsx"))[0];
const Engine = engine && lazy(engine);

export default function Settings() {
  const slug = useSlug();
  return <Page key={slug} />;
}

function Page() {
  const slug = useSlug(), project = useProject(), memory = useMemoryFiles();
  const flag = `soonfeed.setup.${slug}`;
  const [hidden, setHidden] = useState(() => localStorage.getItem(flag) === "done");
  const [started, setStarted] = useState(false);
  const head = <PageHead title="Settings" lead={project.data ? `How ${project.data.name} works. Each part saves on its own.` : "How this project works."} />;
  if (project.error) return <>{head}<Failed what="Settings" error={project.error} retry={() => project.refetch()} /></>;
  if (!project.data) return <>{head}<Loading /></>;
  const empty = !!memory.data && factsEmpty(memory.data.find((f) => f.name === "facts.md")?.text ?? "");
  if (empty && !started) setStarted(true); // stays open while its own save fills the facts
  const contents: [string, IconName, string][] = [["project", "settings", "Project"], ["you", "eye", "You on each site"], ["voice", "star", "Your voice"], ...(Engine ? [["engine", "edit", "Writing engine"] as [string, IconName, string]] : []), ["look", "moon", "Light or dark"], ["folder", "library", "Folder and backup"]];
  return (
    <div className="set">
      {head}
      <nav className="set-toc" aria-label="On this page">
        {contents.map(([id, icon, name]) => <a key={id} href={`#set-s-${id}`}><Icon name={icon} size={20} />{name}</a>)}
      </nav>
      <div className="set-main">
        {!hidden && started && <FirstRun project={project.data} done={() => { localStorage.setItem(flag, "done"); setHidden(true); }} />}
        <ProjectForm project={project.data} />
        <section className="set-you" id="set-s-you" aria-labelledby="set-you">
          <h2 id="set-you">You on each site</h2>
          <p>Only for previews. Nothing is read from or sent to the platforms.</p>
          <div className="set-profiles">
            <ProfileCard project={project.data} platform="linkedin" />
            <ProfileCard project={project.data} platform="x" />
          </div>
        </section>
        <section className="set-panel" id="set-s-voice" aria-labelledby="set-voice"><YourVoice /></section>
        {Engine && <section className="set-panel" id="set-s-engine" aria-label="Writing engine"><Suspense fallback={<Loading rows={1} />}><Engine /></Suspense></section>}
        <Look />
        <Folder folder={project.data.folder} />
      </div>
    </div>
  );
}

function Folder({ folder }: { folder: string }) {
  const slug = useSlug(), [busy, setBusy] = useState(false), [made, setMade] = useState(""), [problem, setProblem] = useState("");
  const backup = async () => {
    setBusy(true);
    setMade("");
    setProblem("");
    try { setMade((await api<{ file: string }>(projectPath(slug, "/backup"), { method: "POST" })).file); }
    catch (e) { setProblem(e instanceof ApiError && e.status === 404 ? "This server can't make backups yet. Restart Soonfeed and try again." : (e as Error).message); }
    finally { setBusy(false); }
  };
  return (
    <section className="set-panel" id="set-s-folder" aria-labelledby="set-folder">
      <h2 id="set-folder">Folder and backup</h2>
      <CopyPath path={folder} note="Everything for this project is in" />
      <p className="small muted">A backup is a copy of posts, campaigns, ideas, research and numbers. Memory files and media are not in it, so copy the whole folder to keep those.</p>
      <div className="set-row">
        <Button look="quiet" disabled={busy} onClick={backup}>Make a backup now</Button>
        {problem ? <p className="set-bad" role="alert">{problem}</p> : <p role="status">{made && <>Saved in backups as <code>{made}</code></>}</p>}
      </div>
    </section>
  );
}
