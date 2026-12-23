/** Pictures and video of one part: pick, upload, describe, order, cover. */
import { useRef, useState } from "react";
import { fileUrl } from "@/lib/api";
import { useAssets, useSlug } from "@/lib/data";
import type { Asset, AssetRef, Media, Platform } from "@/lib/types";
import { Button, Empty, Failed, Icon, IconButton, Loading, Sheet } from "@/ui";

export const MEDIA_MAX = { x: 4, linkedin: 20 } as const;

export const toMedia = (a: Asset): Media => ({ asset_id: a.id, alt_text: a.alt_text, poster_asset_id: null, asset: ref(a), poster: null });
export const ref = ({ id, kind, url, width, height, duration_s, description, ai_made }: Asset): AssetRef => ({ id, kind, url, width, height, duration_s, description, ai_made });

/** Why these files can't go on this part, or what of them can. */
export function fitMedia(have: Media[], add: Media[], platform: Platform): { take: Media[]; refused: string } {
  const take: Media[] = [];
  let refused = "";
  for (const m of add) {
    const all = [...have, ...take];
    if (all.some((x) => x.asset_id === m.asset_id)) continue;
    if (all.length && (m.asset?.kind === "video" || all.some((x) => x.asset?.kind === "video"))) refused = "A video goes alone in a post.";
    else if (all.length >= MEDIA_MAX[platform]) refused = platform === "x" ? "X takes 4 files in a post." : "LinkedIn takes 20 files in a post.";
    else take.push(m);
  }
  return { take, refused };
}

function Thumb({ asset, alt }: { asset: AssetRef; alt: string }) {
  const slug = useSlug();
  if (asset.kind === "image") return <img src={fileUrl(slug, asset)} alt={alt} loading="lazy" draggable={false} />;
  if (asset.kind === "video") return <video src={fileUrl(slug, asset)} muted preload="metadata" aria-label={alt} />;
  return <span className="write-file">{asset.kind.toUpperCase()}<span className="sr"> {alt}</span></span>;
}

export function Picker({ cover, taken, onPick, onClose, onFiles }: { cover?: boolean; taken: number[]; onPick: (a: Asset[]) => void; onClose: () => void; onFiles: (f: File[]) => void }) {
  const [q, setQ] = useState(""), [chosen, setChosen] = useState<Asset[]>([]);
  const list = useAssets(q, cover ? "image" : "");
  const file = useRef<HTMLInputElement>(null);
  return (
    <Sheet title={cover ? "Choose a cover picture" : "Add from the library"} onClose={onClose} wide>
      <div className="write-picker">
        <div className="write-row">
          <input className="input" type="search" aria-label="Search the library" placeholder="Search the library" value={q} onChange={(e) => setQ(e.target.value)} />
          <Button look="quiet" onClick={() => file.current?.click()}>Upload</Button>
          <input ref={file} hidden type="file" multiple={!cover} accept={cover ? "image/*" : "image/*,video/*,application/pdf"} onChange={(e) => { onFiles([...(e.target.files ?? [])]); e.target.value = ""; onClose(); }} />
        </div>
        {list.isPending ? <Loading /> : list.error ? <Failed what="The library" error={list.error} retry={() => list.refetch()} /> : !list.data.length ? <Empty title={q ? "Nothing matches" : "The library is empty"}>Upload a file to use it here.</Empty> : (
          <ul className="write-grid">{list.data.map((a) => {
            const on = chosen.some((c) => c.id === a.id);
            return (
              <li key={a.id}>
                <button type="button" aria-pressed={cover ? undefined : on} disabled={!cover && taken.includes(a.id)} onClick={() => (cover ? onPick([a]) : setChosen(on ? chosen.filter((c) => c.id !== a.id) : [...chosen, a]))}>
                  <Thumb asset={a} alt="" /><span className="small">{a.description || `File ${a.id}`}</span>
                </button>
              </li>
            );
          })}</ul>
        )}
        {!cover && <div className="write-row end"><Button look="soft" disabled={!chosen.length} onClick={() => onPick(chosen)}>Add {chosen.length || ""}</Button></div>}
      </div>
    </Sheet>
  );
}

function Frame({ asset, onFrame }: { asset: AssetRef; onFrame: (f: File) => void }) {
  const slug = useSlug(), video = useRef<HTMLVideoElement>(null);
  const grab = () => {
    const v = video.current;
    if (!v?.videoWidth) return;
    const c = document.createElement("canvas");
    c.width = v.videoWidth; c.height = v.videoHeight;
    c.getContext("2d")?.drawImage(v, 0, 0);
    c.toBlob((b) => b && onFrame(new File([b], `cover-${asset.id}.png`, { type: "image/png" })), "image/png");
  };
  return <div className="write-frame"><video ref={video} src={fileUrl(slug, asset)} controls preload="metadata" /><Button look="quiet" onClick={grab}>Use this frame as cover</Button></div>;
}

export function MediaList({ media, label, readOnly, onChange, onRemove, onCover, onFrame }: {
  media: Media[]; label: string; readOnly: boolean;
  onChange: (m: Media[], key?: string) => void; onRemove: (i: number) => void; onCover: (i: number) => void; onFrame: (i: number, f: File) => void;
}) {
  if (!media.length) return null;
  const swap = (i: number, j: number) => { const m = [...media]; [m[i], m[j]] = [m[j]!, m[i]!]; onChange(m); };
  return (
    <ul className="write-media" aria-label={`Files of ${label}`}>{media.map((m, i) => (
      <li key={m.asset_id}>
        <div className="write-thumb">{m.asset ? <Thumb asset={m.asset} alt={m.alt_text || m.asset.description} /> : <span className="write-file">Missing</span>}</div>
        <div className="write-media-body">
          {m.asset?.kind === "image" && (
            <label className="field"><span>Alt text, file {i + 1}</span>
              <input className="input" value={m.alt_text} maxLength={1000} readOnly={readOnly} placeholder="Say what the picture shows" aria-invalid={!m.alt_text.trim()}
                onChange={(e) => onChange(media.map((x, j) => (j === i ? { ...x, alt_text: e.target.value } : x)), `alt:${m.asset_id}`)} />
              {!m.alt_text.trim() && <span className="small write-warn">Needed before you can approve.</span>}
            </label>
          )}
          {m.asset?.kind === "video" && (
            <>
              {m.poster && <div className="write-cover"><Thumb asset={m.poster} alt="Cover picture" /><span className="small muted">Cover</span></div>}
              {!readOnly && <Frame asset={m.asset} onFrame={(f) => onFrame(i, f)} />}
              {!readOnly && <div className="write-row"><Button look="plain" onClick={() => onCover(i)}>Choose cover picture</Button>{m.poster_asset_id && <Button look="plain" onClick={() => onChange(media.map((x, j) => (j === i ? { ...x, poster: null, poster_asset_id: null } : x)))}>Remove cover</Button>}</div>}
            </>
          )}
          {!readOnly && (
            <div className="write-row">
              <IconButton label={`Move file ${i + 1} earlier`} disabled={i === 0} onClick={() => swap(i, i - 1)}><Icon name="back" size={18} /></IconButton>
              <IconButton label={`Move file ${i + 1} later`} disabled={i === media.length - 1} onClick={() => swap(i, i + 1)}><Icon name="next" size={18} /></IconButton>
              <IconButton label={`Remove file ${i + 1}`} onClick={() => onRemove(i)}><Icon name="trash" size={18} /></IconButton>
            </div>
          )}
        </div>
      </li>
    ))}</ul>
  );
}
