import { useQueryClient } from "@tanstack/react-query";
import { type CSSProperties, useRef, useState } from "react";
import { api, projectPath } from "@/lib/api";
import { keys, useSlug } from "@/lib/data";
import type { Asset } from "@/lib/types";
import { Button, copyText, Field, Icon, useToast } from "@/ui";
import { LibHead } from "../head";
import type { PictureStatus } from "./api";
import { JobState, Results, Shape, Tiles, useMade, useOptions, useWork } from "./shared";

const SHAPES = ([["1:1", "Square"], ["4:5", "Tall"], ["16:9", "Wide"], ["9:16", "Story"]] as const).map(([value, word]) => ({ value, label: value, name: `${value} ${word}`, art: <Shape ratio={value} /> }));
const money = (n: number) => `$${n.toFixed(2)}`;

export default function Picture() {
  const slug = useSlug(), toast = useToast(), qc = useQueryClient(), options = useOptions();
  const [brief, setBrief] = useState(""), [shape, setShape] = useState<(typeof SHAPES)[number]["value"]>("1:1"), [prompt, setPrompt] = useState("");
  const [dropped, setDropped] = useState<number[]>([]), [saving, setSaving] = useState(false);
  const work = useWork("picture"), made = useMade(work);
  const status = options.data?.picture, ask = useRef<HTMLTextAreaElement>(null);
  const [w = 1, h = 1] = shape.split(":").map(Number);
  const copy = async () => ((await copyText(prompt)) ? toast.say("Prompt copied") : toast.fail(new Error("Copying was blocked. Select the text and copy it.")));

  const write = async () => {
    try { setPrompt((await api<{ prompt: string }>(projectPath(slug, "/make/picture-prompt"), { json: { brief, shape } })).prompt); }
    catch (e) { toast.fail(e); }
  };
  const drop = async (file: File | undefined) => {
    if (!file) return;
    const form = new FormData();
    form.set("file", file);
    form.set("prompt", prompt);
    form.set("description", brief);
    setSaving(true);
    try {
      const a = await api<Asset>(projectPath(slug, "/make/by-hand"), { form });
      await qc.invalidateQueries({ queryKey: keys.assets(slug) });
      setDropped((ids) => [a.id, ...ids]);
      toast.say("Added to the library, marked as AI made");
    } catch (e) { toast.fail(e); } finally { setSaving(false); }
  };

  return (
    <>
      <LibHead tab="make">
        {!prompt ? <Button onClick={() => (brief.trim() ? void write() : ask.current?.focus())}>Write the prompt</Button>
          : status?.ready ? <Button disabled={work.busy} onClick={() => work.run({ prompt, shape, description: brief, ok_usd: status.estimate_usd })}>Make picture for about {money(status.estimate_usd)}</Button>
          : <Button onClick={() => void copy()}><Icon name="copy" size={20} />Copy prompt</Button>}
      </LibHead>
      <div className="make-split make-hand">
        <div className="make-side">
          <JobState work={work} />
          <section className="make-stagebox make-picture-stage">
            <h2>Make it by hand</h2>
            <label className="make-drop make-blank" style={{ aspectRatio: `${w} / ${h}`, "--r": w / h } as CSSProperties} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); e.stopPropagation(); void drop(e.dataTransfer.files[0]); }}>
              <Icon name="image" size={40} />
              <strong>{saving ? "Adding" : "Drop the picture here, or choose a file"}</strong>
              <input type="file" accept=".png,.jpg,.jpeg,.webp,.gif" disabled={saving} onChange={(e) => { void drop(e.target.files?.[0]); e.target.value = ""; }} />
            </label>
            <p className="make-note">Paste the prompt into any image app you already use, then add the result here. It is kept with its prompt and marked as AI made.</p>
          </section>
        </div>
        <div className="make-form">
          <div className="make-panel">
            <label className="field"><span>What should the picture show?</span><textarea ref={ask} className="input" rows={3} maxLength={1500} value={brief} onChange={(e) => setBrief(e.target.value)} /></label>
            <Tiles shapes label="Shape" value={[shape]} onChange={([v]) => setShape(v!)} options={SHAPES} />
            {prompt ? <>
              <Field label="Prompt" hint="Change anything you like"><textarea className="input" rows={6} value={prompt} onChange={(e) => setPrompt(e.target.value)} /></Field>
              <div className="make-row">
                {status?.ready && <Button look="quiet" onClick={() => void copy()}>Copy prompt</Button>}
                <Button look="quiet" onClick={() => void write()} disabled={!brief.trim()}>Write it again</Button>
              </div>
            </> : <Button look="dark" onClick={() => void write()} disabled={!brief.trim()}>Write my prompt</Button>}
          </div>
          <section className="make-panel">
            <h2>Make it here with your own service</h2>
            {status && (status.ready
              ? <>
                <p>About {money(status.estimate_usd)} for one picture. {money(status.spent_usd)} of your {money(status.settings.cap_usd)} monthly cap used.</p>
                {!prompt && <p className="small muted">Write the prompt first.</p>}
              </>
              : <p className="muted">{status.reason}</p>)}
            {status && <Service key={JSON.stringify(status.settings)} status={status} />}
          </section>
        </div>
      </div>
      <Results ids={[...made, ...dropped]} />
    </>
  );
}

function Service({ status }: { status: PictureStatus }) {
  const slug = useSlug(), toast = useToast(), qc = useQueryClient(), s = status.settings;
  const [provider, setProvider] = useState(s.provider), [keyEnv, setKeyEnv] = useState(s.key_env), [keychain, setKeychain] = useState(s.keychain);
  const [price, setPrice] = useState(String(s.price_usd || "")), [cap, setCap] = useState(String(s.cap_usd || ""));
  const save = async () => {
    try {
      await api(projectPath(slug, "/make/picture-settings"), { method: "PUT", json: { provider, keychain, key_env: keychain ? "" : keyEnv, price_usd: Number(price) || 0, cap_usd: Number(cap) || 0 } });
      await qc.invalidateQueries({ queryKey: ["p", slug, "make-options"] });
      toast.say("Picture service saved");
    } catch (e) { toast.fail(e); }
  };
  return (
    <details className="make-details">
      <summary>Service settings</summary>
      <form className="make-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Field label="Service">
          <select className="input" value={provider} onChange={(e) => setProvider(e.target.value as typeof provider)}>
            <option value="">None</option><option value="openai">OpenAI compatible</option><option value="gemini">Google Gemini</option>
          </select>
        </Field>
        {provider && <>
          <label className="make-check"><input type="checkbox" checked={keychain} onChange={(e) => setKeychain(e.target.checked)} />Read the key from the macOS Keychain (service "soonfeed")</label>
          {!keychain && <Field label="Name of the environment variable with the key" hint="The name only. Never paste the key itself."><input className="input" value={keyEnv} autoComplete="off" spellCheck={false} placeholder="OPENAI_API_KEY" onChange={(e) => setKeyEnv(e.target.value)} /></Field>}
          <Field label="Price of one picture, US dollars" hint="For the estimate. Check your service's price list."><input className="input" type="number" min="0" step="0.001" value={price} onChange={(e) => setPrice(e.target.value)} /></Field>
          <Field label="Most to spend in a month, US dollars"><input className="input" type="number" min="0" step="0.5" value={cap} onChange={(e) => setCap(e.target.value)} /></Field>
        </>}
        <Button type="submit" look="quiet">Save service</Button>
      </form>
    </details>
  );
}
