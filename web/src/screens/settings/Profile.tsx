import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { api, ApiError, projectPath } from "@/lib/api";
import { keys, useSlug } from "@/lib/data";
import { SITE } from "@/lib/states";
import type { Platform, Project } from "@/lib/types";
import { FeedPost } from "@/previews";
import { Button, Field, Icon, PlatformMark, useToast } from "@/ui";
import { savedWords, squareOf, useDraft, useSaveProject } from "./save";

/** Cuts the middle square and shrinks it here, so only that leaves the browser's file picker. */
async function square(file: File): Promise<Blob> {
  const image = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => { throw new Error("That picture can't be opened. Use a JPEG, PNG or WebP."); });
  const { x, y, side } = squareOf(image.width, image.height);
  const canvas = Object.assign(document.createElement("canvas"), { width: 400, height: 400 });
  canvas.getContext("2d")!.drawImage(image, x, y, side, side, 0, 0, 400, 400);
  image.close();
  const type = file.type === "image/jpeg" ? "image/jpeg" : "image/png";
  return new Promise((done, fail) => canvas.toBlob((b) => (b ? done(b) : fail(new Error("That picture can't be read."))), type, 0.92));
}

function Photo({ platform, avatar }: { platform: Platform; avatar: string }) {
  const slug = useSlug(), qc = useQueryClient(), input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState("");
  const path = projectPath(slug, `/profile/${platform}/photo`);
  const run = async (job: () => Promise<unknown>) => {
    setBusy(true);
    setProblem("");
    try { await job(); await qc.invalidateQueries({ queryKey: keys.project(slug) }); }
    catch (e) { setProblem(e instanceof ApiError && e.status === 404 ? "This server can't save photos yet. Restart Soonfeed and try again." : (e as Error).message); }
    finally { setBusy(false); }
  };
  const upload = (file: File) => run(async () => {
    const form = new FormData();
    form.append("file", await square(file), "photo");
    await api(path, { method: "PUT", form });
  });
  return (
    <div className="set-photo">
      {avatar ? <img src={avatar} alt={`Your ${SITE[platform]} photo`} width={64} height={64} /> : <span className="set-nophoto" aria-hidden="true"><Icon name="image" /></span>}
      <Button look="quiet" disabled={busy} onClick={() => input.current?.click()} aria-label={`${avatar ? "Change" : "Add"} ${SITE[platform]} photo`}>{busy ? "Saving" : avatar ? "Change photo" : "Add photo"}</Button>
      {avatar && <Button look="plain" disabled={busy} onClick={() => run(() => api(path, { method: "DELETE" }))} aria-label={`Remove ${SITE[platform]} photo`}>Remove</Button>}
      <input ref={input} type="file" hidden accept="image/jpeg,image/png,image/webp,image/gif" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void upload(f); }} />
      {problem && <p className="set-bad" role="alert">{problem}</p>}
    </div>
  );
}

export function ProfileCard({ project, platform }: { project: Project; platform: Platform }) {
  const slug = useSlug(), save = useSaveProject(), toast = useToast(), [busy, setBusy] = useState(false), [now] = useState(() => Date.now());
  const saved = project.profiles[platform];
  const second = platform === "linkedin" ? "headline" : "handle";
  const { draft, patch, dirty, sending } = useDraft({ name: saved.name, [second]: (saved as unknown as Record<string, string>)[second] ?? "" } as Record<string, string>);
  const profiles = { ...project.profiles, [platform]: { ...saved, ...draft } };
  const submit = async () => {
    setBusy(true);
    const clean = Object.fromEntries(Object.entries(draft).map(([k, v]) => [k, k === "handle" ? v.trim().replace(/^@+/, "") : v.trim()]));
    try { await sending(() => save({ profiles: { [platform]: clean } })); toast.say("Saved"); } catch (e) { toast.fail(e); } finally { setBusy(false); }
  };
  return (
    <section className="set-profile" aria-label={`${SITE[platform]} profile`}>
      <h3><PlatformMark platform={platform} /> {SITE[platform]}</h3>
      <div className="set-preview">
        <p className="small">How previews show you</p>
        <FeedPost platform={platform} parts={[{ role: "body", text: "Your words will sit here.", delay_min: 0, media: [] }]} profiles={profiles} slug={slug} postedMs={null} atMs={now} device="phone" foldOnly />
      </div>
      <Photo platform={platform} avatar={saved.avatar} />
      <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <Field label="Name"><input className="input" value={draft.name} onChange={(e) => patch({ name: e.target.value })} /></Field>
        <Field label={second === "headline" ? "Headline" : "Handle"} hint={second === "handle" ? "Without the @." : undefined}>
          <input className="input" value={draft[second]} autoCapitalize={second === "handle" ? "none" : undefined} onChange={(e) => patch({ [second]: e.target.value })} />
        </Field>
        <div className="set-row">
          <Button look="soft" type="submit" disabled={busy || !dirty} aria-label={`Save ${SITE[platform]} profile`}>Save</Button>
          <p className="set-state">{!dirty && !busy && <Icon name="check" size={18} />}{savedWords(dirty, busy)}</p>
        </div>
      </form>
    </section>
  );
}
