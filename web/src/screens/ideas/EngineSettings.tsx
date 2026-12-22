import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { api, projectPath } from "@/lib/api";
import { useSlug } from "@/lib/data";
import { Button, copyText, Failed, Field, Loading, Segmented, useToast } from "@/ui";
import { useDraft } from "../settings/save";
import { type EngineChoice, type EngineStatus, type Found, useEngine } from "./api";
import "./ideas.css";

const NAMES: { value: EngineChoice["engine"]; name: string; about: string }[] = [
  { value: "", name: "No AI", about: "You write every post yourself. Everything else works." },
  { value: "claude", name: "Claude Code", about: "Uses the claude program on this computer and your own plan." },
  { value: "codex", name: "Codex", about: "Uses the codex program on this computer and your own plan." },
  { value: "openai-compatible", name: "Another service or a local model", about: "OpenAI, OpenRouter, Ollama, LM Studio and others like them." },
];
const SERVICES = [["OpenAI", "https://api.openai.com/v1", "OPENAI_API_KEY"], ["OpenRouter", "https://openrouter.ai/api/v1", "OPENROUTER_API_KEY"]] as const;
type KeyFrom = "none" | "env" | "keychain";

const hostOf = (url: string) => { try { return new URL(url).hostname; } catch { return "your-service.example.com"; } };

function Form({ status, found }: { status: EngineStatus; found: Found[] }) {
  const slug = useSlug(), qc = useQueryClient(), toast = useToast();
  const chosen = JSON.stringify(status.config), saved: KeyFrom = status.config.keychain ? "keychain" : status.config.key_env ? "env" : "none";
  const { draft: { from, ...c }, patch: set, sending } = useDraft({ ...status.config, from: saved });
  const [busy, setBusy] = useState<"" | "save" | "test">(""), [last, setResult] = useState<{ ok: boolean; message: string; chosen: string; sent: string } | null>(null);
  const body = { ...c, key_env: from === "env" ? c.key_env : "", keychain: from === "keychain" }, shown = JSON.stringify(body);
  // a test says nothing about other settings, saved or on screen (which may still be as typed, not as the server keeps them)
  const result = last?.chosen === chosen && (shown === last.sent || shown === chosen) ? last : null;
  const command = `security add-generic-password -s soonfeed -a ${hostOf(c.base_url)} -w`;
  const local = found.filter((f) => f.engine === "openai-compatible" && f.found);
  const models = found.find((f) => f.base_url === c.base_url)?.models ?? [];

  const save = () => sending(async () => {
    const saved = await api<EngineStatus>(projectPath(slug, "/engine"), { method: "PUT", json: body });
    await qc.invalidateQueries({ queryKey: ["p", slug, "engine"], exact: true });
    return saved;
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setBusy("save");
    save().then((s) => toast.say(s.ready || !s.config.engine ? "Saved" : "Saved. It isn't ready yet, see below."), toast.fail).finally(() => setBusy(""));
  };
  const test = () => {
    setBusy("test");
    setResult(null);
    save().then(async (s) => setResult({ ...(await api<{ ok: boolean; message: string }>(projectPath(slug, "/engine/test"), { method: "POST" })), chosen: JSON.stringify(s.config), sent: shown })).catch(toast.fail).finally(() => setBusy(""));
  };

  return (
    <form className="ideas-form" onSubmit={submit}>
      <fieldset className="ideas-choices">
        <legend className="sr">Writing engine</legend>
        {NAMES.map((n) => {
          const here = found.find((f) => f.id === n.value);
          return (
            <label key={n.value}>
              <input type="radio" name="engine" checked={c.engine === n.value} onChange={() => set({ engine: n.value, model: "" })} />
              <span><strong>{n.name}</strong><span className="small muted">{n.about}{here ? (here.found ? " Found on this computer." : " Not found on this computer.") : ""}</span></span>
            </label>
          );
        })}
      </fieldset>

      {c.engine === "openai-compatible" && (
        <>
          <div className="ideas-row">
            {SERVICES.map(([name, url, env]) => <Button key={name} look="quiet" onClick={() => set({ base_url: url, key_env: env, from: "env" })}>{name}</Button>)}
            {local.map((f) => <Button key={f.id} look="quiet" onClick={() => set({ base_url: f.base_url, model: f.models[0] ?? "", from: "none" })}>{f.name}</Button>)}
          </div>
          <Field label="Address" hint="https, or http for a model on this computer."><input className="input" type="url" required value={c.base_url} onChange={(e) => set({ base_url: e.target.value })} placeholder="https://api.example.com/v1" /></Field>
          <Field label="Model"><input className="input" required list="ideas-models" value={c.model} onChange={(e) => set({ model: e.target.value })} /></Field>
          <datalist id="ideas-models">{models.map((m) => <option key={m} value={m} />)}</datalist>
          <div>
            <p className="ideas-label">Where is the key?</p>
            <Segmented label="Where is the key?" value={from} onChange={(v) => set({ from: v })} options={[{ value: "none", label: "No key" }, { value: "env", label: "Variable" }, { value: "keychain", label: "Keychain" }]} />
          </div>
          {from === "env" && <Field label="Name of the environment variable" hint="The name only, never the key. Set it where you start Soonfeed."><input className="input" value={c.key_env} onChange={(e) => set({ key_env: e.target.value })} placeholder="OPENAI_API_KEY" autoComplete="off" spellCheck={false} /></Field>}
          {from === "keychain" && (
            <div className="ideas-command">
              <p className="small muted">Run this in Terminal once. It asks for the key, which stays in your Keychain.</p>
              <code>{command}</code>
              <Button look="quiet" onClick={async () => toast.say((await copyText(command)) ? "Copied" : "Select the text and copy it")}>Copy command</Button>
            </div>
          )}
          <p className="small muted">Your drafts and facts are sent to this service when it writes. Soonfeed never saves the key.</p>
        </>
      )}
      {(c.engine === "claude" || c.engine === "codex") && <Field label="Model (optional)" hint="Leave empty for the program's own choice."><input className="input" value={c.model} onChange={(e) => set({ model: e.target.value })} /></Field>}

      <div className="ideas-row">
        <Button look="dark" type="submit" disabled={!!busy}>{busy === "save" ? "Saving" : "Save"}</Button>
        {c.engine !== "" && <Button look="quiet" disabled={!!busy} onClick={test}>{busy === "test" ? "Testing, up to a minute" : "Save and test"}</Button>}
      </div>
      <div role="status">
        {result ? <p className={result.ok ? "" : "ideas-bad"}>{result.ok ? "It works. " : "It didn't work. "}{result.message}</p>
          : status.config.engine && !status.ready && <p className="ideas-bad">{status.reason}</p>}
      </div>
    </form>
  );
}

export default function EngineSettings() {
  const slug = useSlug(), status = useEngine();
  const found = useQuery({ queryKey: ["p", slug, "engine", "detect"], queryFn: () => api<Found[]>(projectPath(slug, "/engine/detect")) });
  return (
    <section className="ideas-engine-settings" aria-labelledby="ideas-engine-h">
      <h2 id="ideas-engine-h">Writing engine</h2>
      <p className="muted">One choice for every project on this computer.</p>
      {status.isLoading ? <Loading rows={2} /> : status.error ? <Failed what="The engine setting" error={status.error} retry={() => status.refetch()} />
        : <Form status={status.data!} found={found.data ?? []} />}
    </section>
  );
}
