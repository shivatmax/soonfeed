import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, projectPath } from "@/lib/api";
import { usePosts, useSlug } from "@/lib/data";
import { Button, Field, Icon, IconButton, Segmented, useToast } from "@/ui";
import { LibHead } from "../head";
import { type Kind, KINDS, type Scene, scene, SCENE_FIELDS, sceneRequest, scenesFrom, type Theme } from "./api";
import { AssetPick, JobState, LOOKS, Results, ShapeChecks, useMade, useOptions, useWork } from "./shared";
import ZoomBoxes from "./ZoomBoxes";

const FORMATS = [{ value: "16x9", label: "16:9" }, { value: "1x1", label: "1:1" }, { value: "9x16", label: "9:16" }] as const;
type Format = (typeof FORMATS)[number]["value"];
export interface VideoForm { scenes: Scene[]; formats: Format[]; theme: Theme; music: string; voice: boolean; sounds: boolean }
export const emptyVideo = (): VideoForm => ({ scenes: [scene("title"), scene("end")], formats: ["16x9"], theme: "light", music: "", voice: false, sounds: false });

export default function Video({ form, setForm }: { form: VideoForm; setForm: (f: (old: VideoForm) => VideoForm) => void }) {
  const slug = useSlug(), toast = useToast(), qc = useQueryClient(), options = useOptions(), posts = usePosts();
  const [post, setPost] = useState(""), [adding, setAdding] = useState<Kind>("text");
  const work = useWork("video"), made = useMade(work);
  const notes = work.job?.status === "done" ? (work.job.result as { notes?: string[] }).notes ?? [] : [];
  const patch = (p: Partial<VideoForm>) => setForm((f) => ({ ...f, ...p }));
  const plan = useWork("video_plan", (j) => {
    const spec = (j.result as { spec?: Parameters<typeof scenesFrom>[0] }).spec;
    if (spec) { patch({ scenes: scenesFrom(spec) }); toast.say("The plan is in the form. Check every line."); }
  });
  const move = (i: number, by: number) => setForm((f) => { const s = [...f.scenes]; const [x] = s.splice(i, 1); s.splice(i + by, 0, x!); return { ...f, scenes: s }; });
  const change = (key: number, p: Partial<Scene>) => setForm((f) => ({ ...f, scenes: f.scenes.map((s) => (s.key === key ? { ...s, ...p } : s)) }));
  const addSound = async (file: File | undefined) => {
    if (!file) return;
    const data = new FormData();
    data.set("file", file);
    try {
      const got = await api<{ name: string }>(projectPath(slug, "/make/audio"), { form: data });
      await qc.invalidateQueries({ queryKey: ["p", slug, "make-options"] });
      patch({ music: got.name });
    } catch (e) { toast.fail(e); }
  };
  const spec = () => ({ format: form.formats, theme: form.theme, scenes: form.scenes.map(sceneRequest), ...(form.music && { music: form.music }), ...(form.voice && { voice: { say: "default" } }), ...(form.sounds && { sounds: true }) });

  const off = work.busy || !form.formats.length, start = () => work.run({ spec: spec() });
  return (
    <>
      <LibHead><Button disabled={off} onClick={start}>Make video</Button></LibHead>
      <div className="make-split">
      <div className="make-side">
        <JobState work={work} />
        {notes.length > 0 && (
          <section className="make-panel" aria-label="Notes on this video">
            <h2>Worth a look</h2>
            <ul>{notes.map((n) => <li key={n}>{n}</li>)}</ul>
          </section>
        )}
        <section className="make-stagebox make-video-stage">
          <h2>Storyboard</h2>
          <ol className={`make-board ${form.theme}`} aria-label="Storyboard">
            {form.scenes.map((s, i) => (
              <li key={s.key} style={{ aspectRatio: (form.formats[0] ?? "16x9").replace("x", " / ") }}>
                <span className="small">{i + 1}. {KINDS.find((k) => k.value === s.kind)?.label}</span>
                <strong>{s.text || s.caption}</strong>
              </li>
            ))}
          </ol>
          <p className="make-note">A plan of the order and the words, not the finished video. A 20 second video takes a minute or two for each shape.</p>
        </section>
      </div>
      <form className="make-form" onSubmit={(e) => { e.preventDefault(); work.run({ spec: spec() }); }}>
        <fieldset className="make-list make-panel">
          <legend>Start from a post (needs a writing engine)</legend>
          <div className="make-row">
            <select className="input make-grow" aria-label="Post to plan from" value={post} onChange={(e) => setPost(e.target.value)}>
              <option value="">Choose a post</option>
              {posts.data?.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
            </select>
            <Button look="quiet" disabled={!post || plan.busy} onClick={() => plan.run({ post_id: Number(post), format: form.formats.length ? form.formats : ["16x9"] })}>Plan the scenes</Button>
          </div>
          <JobState work={plan} />
        </fieldset>
        <ol className="make-scenes">
          {form.scenes.map((s, i) => (
            <li key={s.key} className="make-item">
              <div className="make-row">
                <select className="input make-grow" aria-label={`Scene ${i + 1} kind`} value={s.kind} onChange={(e) => change(s.key, { kind: e.target.value as Kind, asset_id: null, focus: [] })}>
                  {KINDS.map((k) => <option key={k.value} value={k.value}>{`${i + 1}. ${k.label}`}</option>)}
                </select>
                <IconButton label={`Move scene ${i + 1} earlier`} disabled={i === 0} onClick={() => move(i, -1)}><span className="make-up"><Icon name="down" /></span></IconButton>
                <IconButton label={`Move scene ${i + 1} later`} disabled={i === form.scenes.length - 1} onClick={() => move(i, 1)}><Icon name="down" /></IconButton>
                <IconButton label={`Remove scene ${i + 1}`} disabled={form.scenes.length === 1} onClick={() => patch({ scenes: form.scenes.filter((x) => x.key !== s.key) })}><Icon name="trash" /></IconButton>
              </div>
              {SCENE_FIELDS[s.kind].map((k) => k === "asset_id" || k === "after_asset_id"
                ? <AssetPick key={k} label={k === "after_asset_id" ? "After picture" : s.kind === "before_after" ? "Before picture" : s.kind.includes("clip") ? "Clip" : "Picture"} kind={s.kind.includes("clip") ? "video" : "image"} value={s[k]} onChange={(id) => change(s.key, k === "asset_id" ? { asset_id: id, focus: [] } : { [k]: id })} />
                : <Field key={k} label={k === "text" ? "Words on screen" : k === "sub" ? "Smaller line" : "Caption"}><input className="input" maxLength={k === "text" ? 120 : 140} value={s[k]} onChange={(e) => change(s.key, { [k]: e.target.value })} /></Field>)}
              {s.kind.includes("clip") && s.asset_id !== null && <ZoomBoxes key={s.asset_id} assetId={s.asset_id} value={s.focus} onChange={(focus) => change(s.key, { focus })} />}
              <Field label="Seconds" hint="Empty means long enough to read"><input className="input make-short" type="number" min="0.5" max="60" step="0.1" value={s.seconds} onChange={(e) => change(s.key, { seconds: e.target.value })} /></Field>
            </li>
          ))}
        </ol>
        <div className="make-row">
          <select className="input make-grow" aria-label="Kind of scene to add" value={adding} onChange={(e) => setAdding(e.target.value as Kind)}>
            {KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
          </select>
          <Button look="quiet" disabled={form.scenes.length >= 20} onClick={() => patch({ scenes: [...form.scenes, scene(adding)] })}><Icon name="plus" size={20} />Add scene</Button>
        </div>
        <section className="make-panel">
          <h2>How it looks and sounds</h2>
          <ShapeChecks label="Shapes to make" options={FORMATS} value={form.formats} onChange={(formats) => patch({ formats })} />
          <div className="make-group"><span>Look</span><Segmented label="Look" value={form.theme} options={LOOKS} onChange={(theme) => patch({ theme })} /></div>
          <Field label="Music" hint="Only sound you have the right to use">
            <select className="input" value={form.music} onChange={(e) => patch({ music: e.target.value })}>
              <option value="">No music</option>
              {options.data?.audio.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </Field>
          <label className="make-drop small"><span>Add a sound file</span><input type="file" accept=".mp3,.wav,.m4a,.aac,.aiff,.flac,.ogg" onChange={(e) => { void addSound(e.target.files?.[0]); e.target.value = ""; }} /></label>
          {options.data?.say && <label className="make-check"><input type="checkbox" checked={form.voice} onChange={(e) => patch({ voice: e.target.checked })} />Read the words aloud with this Mac's voice</label>}
          <label className="make-check"><input type="checkbox" checked={form.sounds} onChange={(e) => patch({ sounds: e.target.checked })} />Quiet clicks and soft sounds between scenes</label>
          {options.data && !(options.data.browser && options.data.ffmpeg) && <p className="make-bad" role="alert">Video needs Chrome or Chromium, and ffmpeg, on this computer.</p>}
          <Button look="soft" disabled={off} onClick={start}>Make this video</Button>
        </section>
      </form>
      </div>
      <Results ids={made} />
    </>
  );
}
