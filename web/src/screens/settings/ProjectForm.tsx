import { useState } from "react";
import type { Project } from "@/lib/types";
import { Button, Field, Icon } from "@/ui";
import { type Changes, isZone, savedWords, useDraft, useSaveProject, words, zones } from "./save";

const ZONES = zones();
/** Ready-made project colours. They are saved with the project, so they are values here and not tokens. */
const SWATCHES = [["Pink", "#e88fa8"], ["Coral", "#ee8b72"], ["Orange", "#eba351"], ["Yellow", "#e6c34a"], ["Green", "#7bb07a"], ["Teal", "#4fb3aa"], ["Blue", "#5a9fdc"], ["Purple", "#8f7fd1"], ["Berry", "#b8649f"], ["Navy", "#4a5a8f"]].map(([name, value]) => ({ name: name!, value: value! }));

function Colour({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <fieldset className="set-colours">
      <legend>Colour</legend>
      <div className="set-swatches">
        {SWATCHES.map((s) => (
          <label key={s.name} title={s.name} className="set-swatch" style={{ background: s.value }}>
            <input type="radio" name="set-colour" aria-label={s.name} checked={value === s.value} onChange={() => onChange(s.value)} />
            {value === s.value && <span><Icon name="check" size={16} /></span>}
          </label>
        ))}
      </div>
      <label className="set-any"><input className="set-colour" type="color" value={value} onChange={(e) => onChange(e.target.value)} />Any other colour</label>
      <p className="small muted">The dot beside the project name.</p>
    </fieldset>
  );
}

export function ZoneField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <Field label="Time zone" hint="Type a city to search. Post times are read in this zone." error={value && !isZone(value) ? "Pick a zone from the list." : undefined}>
      <input className="input" list="set-zones" value={value} autoComplete="off" autoCapitalize="none" aria-invalid={!isZone(value)} onChange={(e) => onChange(e.target.value)} />
      <datalist id="set-zones">{ZONES.map((z) => <option key={z} value={z} />)}</datalist>
    </Field>
  );
}

export function ProjectForm({ project }: { project: Project }) {
  const save = useSaveProject(), [busy, setBusy] = useState(false), [note, setNote] = useState<{ text: string; bad?: boolean }>({ text: "" });
  const server = { name: project.name, about: project.about, tz: project.tz, color: project.color.toLowerCase(), never_say: project.never_say.join("\n"), topics: project.topics.join("\n") };
  const { draft, patch, dirty, sending } = useDraft(server);
  const zoneOk = draft.tz === server.tz || isZone(draft.tz);
  const submit = async () => {
    setBusy(true);
    setNote({ text: "" });
    const changes: Record<string, unknown> = {};
    for (const k of Object.keys(server) as (keyof typeof server)[]) {
      if (draft[k] !== server[k]) changes[k] = k === "never_say" || k === "topics" ? words(draft[k]) : draft[k].trim();
    }
    try { await sending(() => save(changes as Changes)); } catch (e) { setNote({ text: (e as Error).message, bad: true }); } finally { setBusy(false); }
  };
  return (
    <section className="set-panel" id="set-s-project" aria-labelledby="set-project">
      <h2 id="set-project">Project</h2>
      <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <div className="set-pair">
          <Field label="Name"><input className="input" required value={draft.name} onChange={(e) => patch({ name: e.target.value })} /></Field>
          <Field label="About, in one line"><input className="input" value={draft.about} onChange={(e) => patch({ about: e.target.value })} /></Field>
          <ZoneField value={draft.tz} onChange={(tz) => patch({ tz })} />
          <Colour value={draft.color} onChange={(color) => patch({ color })} />
          <Field label="Topics to follow" hint="One per line."><textarea className="input" rows={4} value={draft.topics} onChange={(e) => patch({ topics: e.target.value })} /></Field>
          <Field label="Words never to use" hint="One per line. Posts that use them are flagged."><textarea className="input" rows={4} value={draft.never_say} onChange={(e) => patch({ never_say: e.target.value })} /></Field>
        </div>
        <div className="set-row">
          <Button look="soft" type="submit" disabled={busy || !dirty || !zoneOk || !draft.name.trim()}>Save project</Button>
          {note.bad ? <p className="set-bad" role="alert">{note.text}</p> : <p className="set-state" role="status">{!dirty && !busy && <Icon name="check" size={18} />}{savedWords(dirty, busy)}</p>}
        </div>
      </form>
    </section>
  );
}
