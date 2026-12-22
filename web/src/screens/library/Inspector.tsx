import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";
import { api, fileUrl, projectPath } from "@/lib/api";
import { keys, usePosts, useSlug } from "@/lib/data";
import type { Asset, Post } from "@/lib/types";
import { Button, Field, PlatformMark, Sheet, useToast } from "@/ui";

export const nameOf = (a: Asset) => a.description || a.alt_text || `Untitled ${a.kind}`;
const postTitle = (p: Post) => p.title || p.parts.find((x) => x.role === "body")?.text.split("\n")[0]?.slice(0, 80) || "Untitled post";
const tagList = (s: string) => s.split(",").map((t) => t.trim()).filter(Boolean);

const EXT: Record<string, string> = { "image/jpeg": "jpg", "video/quicktime": "mov", "video/x-m4v": "m4v" };

/** The picture as PNG, the one kind every clipboard takes. */
async function pngOf(url: string): Promise<Blob> {
  const image = await createImageBitmap(await (await fetch(url)).blob());
  const canvas = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height });
  canvas.getContext("2d")!.drawImage(image, 0, 0);
  return new Promise((done, fail) => canvas.toBlob((b) => (b ? done(b) : fail(new Error("no picture"))), "image/png"));
}

export function Inspector({ asset, onClose }: { asset: Asset; onClose: () => void }) {
  const slug = useSlug(), qc = useQueryClient(), toast = useToast(), posts = usePosts();
  const [description, setDescription] = useState(asset.description), [alt, setAlt] = useState(asset.alt_text), [tags, setTags] = useState(asset.tags.join(", "));
  const [asking, setAsking] = useState(false), [busy, setBusy] = useState(false), [problem, setProblem] = useState("");
  const src = fileUrl(slug, asset), used = asset.used_in.length;
  const dirty = description !== asset.description || alt !== asset.alt_text || tagList(tags).join() !== asset.tags.join();
  const refresh = () => qc.invalidateQueries({ queryKey: keys.assets(slug) });
  const run = async (job: () => Promise<void>) => { setBusy(true); setProblem(""); try { await job(); } catch (e) { setProblem((e as Error).message); } finally { setBusy(false); } };
  const save = () => run(async () => {
    await api(projectPath(slug, `/assets/${asset.id}`), { method: "PATCH", json: { description, alt_text: alt, tags: tagList(tags) } });
    await refresh();
    toast.say("Saved");
  });
  const remove = () => run(async () => {
    await api<void>(projectPath(slug, `/assets/${asset.id}`), { method: "DELETE" });
    onClose();
    await refresh();
    toast.say("Removed from the library. The file is still in the project folder.");
  });
  const copyImage = () => run(async () => {
    try { await navigator.clipboard.write([new ClipboardItem({ "image/png": pngOf(src) })]); toast.say("Image copied"); }
    catch { throw new Error("Copying the image is blocked here. Use Download instead."); }
  });
  const download = () => run(async () => {
    const res = await fetch(src);
    if (!res.ok) throw new Error("That file couldn't be read.");
    const blob = await res.blob(), url = URL.createObjectURL(blob);
    const ext = EXT[blob.type] ?? blob.type.split("/")[1] ?? "bin";
    const file = nameOf(asset).replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 60) || "file";
    Object.assign(document.createElement("a"), { href: url, download: `${file}.${ext}` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  const size = [asset.width && asset.height ? `${asset.width} × ${asset.height} px` : "", asset.duration_s ? `${Math.round(asset.duration_s)} s` : ""].filter(Boolean).join(", ");
  const close = () => { if (!dirty || window.confirm("Leave without saving your changes?")) onClose(); };

  return (
    <Sheet title={asset.kind === "video" ? "Video" : asset.kind === "pdf" ? "PDF" : "Picture"} onClose={close}>
      <div className="lib-insp">
        {asset.kind === "image" ? <img className="lib-preview" src={src} alt={asset.alt_text || nameOf(asset)} />
          : asset.kind === "video" ? <video className="lib-preview" src={src} controls preload="metadata" playsInline />
          : <a href={src} target="_blank" rel="noopener">Open the PDF</a>}
        {asset.ai_made && <p className="small muted">Made with AI. Say so where the platform asks.</p>}
        <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <Field label="Description" hint="What this is, so you and your agent can find it."><textarea className="input" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
          <Field label="Alt text" hint="What someone who can't see it needs to know."><textarea className="input" rows={2} maxLength={1000} value={alt} onChange={(e) => setAlt(e.target.value)} /></Field>
          <Field label="Tags" hint="Separate with commas."><input className="input" value={tags} onChange={(e) => setTags(e.target.value)} /></Field>
          {dirty && <Button type="submit" look="dark" disabled={busy}>Save changes</Button>}
        </form>
        <dl>
          {asset.prompt && <><dt>Prompt</dt><dd>{asset.prompt}</dd></>}
          <dt>Size</dt><dd>{size || "not given"}</dd>
          <dt>Used in</dt>
          <dd>{used === 0 ? "No posts yet" : <ul>{asset.used_in.map((id) => {
            const p = posts.data?.find((x) => x.id === id);
            return <li key={id}><Link to={`/${slug}/write/${id}`}>{p && <PlatformMark platform={p.platform} />} {p ? postTitle(p) : `Post ${id}`}</Link></li>;
          })}</ul>}</dd>
        </dl>
        <div className="lib-actions">
          {asset.kind === "image" && <Button look="quiet" disabled={busy} onClick={copyImage}>Copy image</Button>}
          <Button look="quiet" disabled={busy} onClick={download}>Download</Button>
        </div>
        {used > 0 ? <p className="small muted">This file is used in {used} {used === 1 ? "post" : "posts"}, so it can't be removed. Take it out there first.</p>
          : asking ? (
            <div className="lib-confirm" role="group" aria-label="Remove this file">
              <p>Remove it from the library? The file stays in the project folder.</p>
              <Button look="danger" disabled={busy} onClick={remove}>Remove</Button><Button look="plain" onClick={() => setAsking(false)}>Keep it</Button>
            </div>
          ) : <Button look="danger" onClick={() => setAsking(true)}>Remove from library</Button>}
        {problem && <p className="lib-bad" role="alert">{problem}</p>}
      </div>
    </Sheet>
  );
}
