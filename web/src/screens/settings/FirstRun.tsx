/** A short path for a new project. Every step can be skipped. */
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useSlug } from "@/lib/data";
import { myZone } from "@/lib/time";
import type { Project } from "@/lib/types";
import { Button, Field, useToast } from "@/ui";
import { fillFacts } from "../library/memoryFiles";
import { readMemory, writeMemory } from "../library/memoryStore";
import { useVoiceActions } from "../ideas/api";
import { onePast, pasted, PastPosts } from "../ideas/Voice";
import { ZoneField } from "./ProjectForm";
import { useSaveProject, isZone } from "./save";

const STEPS = ["Name and time zone", "Who you are", "The facts", "Your voice"];

export function FirstRun({ project, done }: { project: Project; done: () => void }) {
  const slug = useSlug(), qc = useQueryClient(), save = useSaveProject(), toast = useToast();
  const [step, setStep] = useState(0), [busy, setBusy] = useState(false), [problem, setProblem] = useState("");
  const browserZone = myZone();
  const [name, setName] = useState(project.name), [tz, setTz] = useState(project.tz === "UTC" && browserZone ? browserZone : project.tz);
  const { linkedin, x } = project.profiles;
  const [li, setLi] = useState({ name: linkedin.name, headline: linkedin.headline }), [tw, setTw] = useState({ name: x.name, handle: x.handle });
  const [facts, setFacts] = useState({ what: project.about, does: "", links: "" });

  const [past, setPast] = useState(onePast), voice = useVoiceActions();

  const next = () => { setProblem(""); if (step === STEPS.length - 1) done(); else setStep(step + 1); };
  const submit = async () => {
    setBusy(true);
    setProblem("");
    try {
      if (step === 0) await save({ name: name.trim(), tz });
      if (step === 1) await save({ profiles: { linkedin: li, x: { ...tw, handle: tw.handle.trim().replace(/^@+/, "") } } });
      if (step === 2 && Object.values(facts).some((v) => v.trim())) {
        await writeMemory(qc, slug, "facts.md", fillFacts(await readMemory(slug, "facts.md"), facts)); // read just before writing
        toast.say("Facts saved");
      }
      if (step === 3 && pasted(past).length) {
        await voice.gold(pasted(past));
        toast.say("Past posts saved");
      }
      next();
    } catch (e) { setProblem((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <section className="set-panel set-first" aria-labelledby="set-first">
      <h2 id="set-first">Set up {project.name}</h2>
      <div className="set-steps">
        <span aria-hidden="true">{STEPS.map((s, i) => <i key={s} className={i <= step ? "on" : ""} />)}</span>
        <p role="status">Step {step + 1} of {STEPS.length}: {STEPS[step]}</p>
      </div>
      <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        {step === 0 && <>
          <Field label="Project name"><input className="input" required value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <ZoneField value={tz} onChange={setTz} />
        </>}
        {step === 1 && <>
          <Field label="Your name on LinkedIn"><input className="input" value={li.name} onChange={(e) => setLi({ ...li, name: e.target.value })} /></Field>
          <Field label="Your LinkedIn headline"><input className="input" value={li.headline} onChange={(e) => setLi({ ...li, headline: e.target.value })} /></Field>
          <Field label="Your name on X"><input className="input" value={tw.name} onChange={(e) => setTw({ ...tw, name: e.target.value })} /></Field>
          <Field label="Your X handle" hint="Without the @."><input className="input" autoCapitalize="none" value={tw.handle} onChange={(e) => setTw({ ...tw, handle: e.target.value })} /></Field>
        </>}
        {step === 2 && <>
          <p>Posts only claim what is written here. Leave anything you don't know.</p>
          <Field label="What is it?" hint="One or two sentences."><textarea className="input" rows={2} value={facts.what} onChange={(e) => setFacts({ ...facts, what: e.target.value })} /></Field>
          <Field label="What does it do today?" hint="One thing per line."><textarea className="input" rows={4} value={facts.does} onChange={(e) => setFacts({ ...facts, does: e.target.value })} /></Field>
          <Field label="Links" hint="One per line."><textarea className="input" rows={2} value={facts.links} onChange={(e) => setFacts({ ...facts, links: e.target.value })} /></Field>
        </>}
        {step === 3 && <>
          <p>Paste up to 5 posts you wrote and liked. The writer learns how you sound from them.</p>
          <PastPosts value={past} onChange={setPast} />
        </>}
        {problem && <p className="set-bad" role="alert">{problem}</p>}
        <div className="set-row">
          <Button type="submit" disabled={busy || (step === 0 && (!name.trim() || !isZone(tz)))}>{step === STEPS.length - 1 ? "Save and finish" : "Save and continue"}</Button>
          <Button look="plain" disabled={busy} onClick={next}>Skip this step</Button>
        </div>
      </form>
    </section>
  );
}
