/** The post kit: every step to get one post out, done by you. Nothing here posts, clicks or reads anything on a platform. */
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ApiError, api, fileUrl, projectPath } from "@/lib/api";
import { usePostActions, useSlug } from "@/lib/data";
import { SITE } from "@/lib/states";
import { myZone, zoneCity } from "@/lib/time";
import type { Post } from "@/lib/types";
import { Button, copyText, Failed, Icon, Loading, Sheet, useToast } from "@/ui";
import { isTicked, type Kit, readTicks, setTick, type Step, tickKey } from "./logic";
import { PasteLink } from "./PasteLink";
import "./today.css";

export function GoLiveButton({ post, label = "Open post kit", look = "main" }: { post: Post; label?: string; look?: "main" | "soft" | "quiet" }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button look={look} onClick={() => setOpen(true)}>{label}</Button>
      {open && <Sheet title={`Post kit for ${SITE[post.platform]}`} onClose={() => setOpen(false)}><KitSteps post={post} /></Sheet>}
    </>
  );
}

export function KitSteps({ post }: { post: Post }) {
  const slug = useSlug(), key = tickKey(slug, post.id);
  const kit = useQuery({ queryKey: ["p", slug, "kit", post.id, post.version], queryFn: () => api<Kit>(projectPath(slug, `/posts/${post.id}/kit`)), placeholderData: (old) => (old?.post_id === post.id ? old : undefined) });
  const [ticks, setTicks] = useState(() => readTicks(key));
  const tick = (s: Step, on = true) => setTicks((t) => setTick(key, t, s, on));

  if (kit.error instanceof ApiError && kit.error.status === 404) return <p role="alert">The post kit isn't there yet. Restart Soonfeed, then open this again.</p>;
  if (kit.error) return <Failed what="The post kit" error={kit.error} retry={() => kit.refetch()} />;
  if (!kit.data) return <Loading />;
  const { steps, blocked, why, mode } = kit.data;
  if (blocked) return <p>{blocked}</p>;
  const list = (title: string, items: Step[]) => items.length > 0 && (
    <section>
      <h3>{title}</h3>
      <ol className="live-steps">
        {items.map((s) => (
          <li key={s.id} className={isTicked(ticks, s) ? "live-step live-done" : "live-step"}>
            <label className="live-tick"><input type="checkbox" checked={isTicked(ticks, s)} onChange={(e) => tick(s, e.target.checked)} aria-label={`Done: ${s.title}`} /></label>
            <div className="live-body">
              <strong>{s.title}</strong>
              <span className="muted">{s.detail}</span>
              <StepAction step={s} post={post} tz={kit.data.tz} done={() => tick(s)} />
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
  return (
    <div className="live">
      {why && <p className="live-why">{why}</p>}
      {list(mode === "scheduler" && post.status !== "handed_over" ? "Put it in the scheduler" : "Now", steps.filter((s) => s.when === "now"))}
      {list("After it is out", steps.filter((s) => s.when === "later"))}
    </div>
  );
}

function StepAction({ step, post, tz, done }: { step: Step; post: Post; tz: string; done: () => void }) {
  switch (step.action) {
    case "copy": return <CopyText text={String(step.value ?? "")} done={done} />;
    case "open": return <a className="btn quiet" href={String(step.value)} target="_blank" rel="noopener noreferrer" onClick={done}>{step.title.startsWith("Open") ? step.title : "Open"}</a>;
    case "download": return <Download value={step.value as FileValue} done={done} />;
    case "start": return <Start value={step.value as { text: string; url: string }} label={step.title} done={done} />;
    case "files": return <Files post={post} value={step.value as FilesValue} label={step.title} done={done} />;
    case "note": return null;
    case "time": return step.value ? <When at={String(step.value)} zone={tz} /> : null;
    case "confirm": return <Confirm post={post} done={done} />;
    case "link": return <PasteLink post={post} done={done} />;
  }
}

function CopyText({ text, done }: { text: string; done: () => void }) {
  const [state, setState] = useState<"" | "ok" | "no">("");
  return (
    <>
      <Button look="quiet" onClick={async () => { const ok = await copyText(text); setState(ok ? "ok" : "no"); if (ok) done(); }}>
        <Icon name={state === "ok" ? "check" : "copy"} size={18} />{state === "ok" ? "Copied" : "Copy"}
      </Button>
      {state === "no" && <ByHand text={text} />}
    </>
  );
}

const ByHand = ({ text }: { text: string }) => <label className="live-manual"><span>Your browser would not copy. Select this and copy it.</span><textarea className="input" readOnly rows={5} value={text} onFocus={(e) => e.target.select()} /></label>;

/** One press: the words go to the clipboard and the composer opens. A real link, so no pop-up blocker stops it. */
function Start({ value, label, done }: { value: { text: string; url: string }; label: string; done: () => void }) {
  const [failed, setFailed] = useState(false);
  return (
    <>
      <a className="btn soft" href={value.url} target="_blank" rel="noopener noreferrer"
        onClick={() => void copyText(value.text).then((ok) => { setFailed(!ok); if (ok) done(); })}>{label}</a>
      {failed && <ByHand text={value.text} />}
    </>
  );
}

interface FilesValue { part: number; reveal: boolean; files: (FileValue & { asset_id: number })[] }
/** The server puts the files on this Mac's clipboard or shows them in Finder. Save file works without either. */
function Files({ post, value, label, done }: { post: Post; value: FilesValue; label: string; done: () => void }) {
  const slug = useSlug(), toast = useToast();
  const [busy, setBusy] = useState(false), [copied, setCopied] = useState(false);
  const ask = async (what: "copy" | "reveal") => {
    setBusy(true);
    try {
      await api(projectPath(slug, `/handover/${what}`), { json: { post_id: post.id, part: value.part } });
      if (what === "copy") { setCopied(true); done(); }
    } catch (e) { toast.fail(e); }
    finally { setBusy(false); }
  };
  return (
    <>
      <span className="live-row">
        <Button look="soft" disabled={busy} onClick={() => void ask("copy")}><Icon name={copied ? "check" : "copy"} size={18} />{copied ? "Copied" : label}</Button>
        {value.reveal && <Button look="quiet" disabled={busy} onClick={() => void ask("reveal")}>Show in Finder</Button>}
        {value.files.map((f, i) => <a key={f.asset_id} className="btn quiet" href={fileUrl(slug, f)} download={f.filename} onClick={done}>{value.files.length > 1 ? `Save file ${i + 1}` : "Save file"}</a>)}
      </span>
      {value.reveal && (
        <details className="live-phone">
          <summary>Post from your phone</summary>
          <p className="small muted">Choose Show in Finder, right click the file, then Share and AirDrop. Send yourself the words too, and paste both in the app on your phone.</p>
        </details>
      )}
    </>
  );
}

interface FileValue { url: string; kind: string; filename: string }
/** Any picture as PNG, the one kind every clipboard takes. */
async function asPng(url: string): Promise<Blob> {
  const res = await fetch(url);
  if (!res.ok) throw new Error("The picture could not be read.");
  const bitmap = await createImageBitmap(await res.blob());
  const canvas = Object.assign(document.createElement("canvas"), { width: bitmap.width, height: bitmap.height });
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
  return new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error("The picture could not be turned into a PNG."))), "image/png"));
}

function Download({ value, done }: { value: FileValue; done: () => void }) {
  const slug = useSlug(), toast = useToast(), url = fileUrl(slug, value);
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      // the promise goes in unresolved: Safari only allows a copy that starts inside the click
      await navigator.clipboard.write([new ClipboardItem({ "image/png": asPng(url) })]);
      setCopied(true);
      done();
    } catch { toast.fail(new Error("This browser can't copy pictures. Use Save file instead.")); }
  };
  return (
    <span className="live-row">
      {value.kind === "image" && <Button look="quiet" onClick={copy}><Icon name={copied ? "check" : "copy"} size={18} />{copied ? "Copied" : "Copy picture"}</Button>}
      <a className="btn quiet" href={url} download={value.kind === "calendar" ? value.filename : true} onClick={done}>{value.kind === "calendar" ? "Add alarm" : "Save file"}</a>
    </span>
  );
}

/** The day and time to type into the other scheduler, which works in this device's zone. */
function When({ at, zone }: { at: string; zone: string }) {
  const here = myZone(), d = new Date(at);
  const fmt = (o: Intl.DateTimeFormatOptions, z: string) => new Intl.DateTimeFormat("en-GB", { timeZone: z, ...o }).format(d);
  const day = { weekday: "short", day: "numeric", month: "long", year: "numeric" } as const, time = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" } as const;
  return (
    <span className="live-when">
      <time dateTime={at}>{fmt(day, here)}</time>
      <time className="live-clock" dateTime={at}>{fmt(time, here)}</time>
      <span className="small muted">Your time here ({zoneCity(here)}).{fmt(time, zone) !== fmt(time, here) && ` That is ${fmt(time, zone)} in ${zoneCity(zone)}.`}</span>
    </span>
  );
}

function Confirm({ post, done }: { post: Post; done: () => void }) {
  const actions = usePostActions(), toast = useToast();
  const [busy, setBusy] = useState(false);
  if (post.status === "handed_over") return <span>Noted.</span>;
  return <Button disabled={busy} onClick={async () => {
    setBusy(true);
    try { await actions.handOver(post.id); done(); toast.say("Marked as handed over"); }
    catch (e) { toast.fail(e); }
    finally { setBusy(false); }
  }}>It's scheduled there</Button>;
}
