/** What is in a post, playable where it stands. Nothing is cropped, and only one video plays at a time. */
import { type CSSProperties, type SyntheticEvent, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { fileUrl } from "@/lib/api";
import { useSlug } from "@/lib/data";
import type { Media as M, Post } from "@/lib/types";
import { Icon } from "@/ui";

const only = (e: SyntheticEvent<HTMLVideoElement>) => document.querySelectorAll("video").forEach((v) => { if (v !== e.currentTarget) v.pause(); });
const words = (m: M) => m.alt_text || m.asset?.description || "";
/** Width to height, for a place of the right shape before the file is there. */
const shape = (m: M) => ({ "--ratio": m.asset?.width && m.asset.height ? m.asset.width / m.asset.height : 0.8 }) as CSSProperties;

function Video({ m }: { m: M }) {
  const slug = useSlug();
  return <video src={fileUrl(slug, m.asset!)} poster={m.poster ? fileUrl(slug, m.poster) : undefined} preload={m.poster ? "none" : "metadata"} controls playsInline onPlay={only} aria-label={words(m) || "Video"} />;
}

function File({ m }: { m: M }) {
  return <a className="btn quiet" href={fileUrl(useSlug(), m.asset!)} target="_blank" rel="noopener noreferrer">{m.asset!.kind === "pdf" ? "Open the PDF" : "Open the file"}</a>;
}

/** Large, with the video's own controls. More than one picture: press a small one to see it large. */
export function BigMedia({ media, from }: { media: M[]; /** Where it stands, when that is not the post itself. */ from?: string }) {
  const slug = useSlug(), [at, setAt] = useState(0), m = media[at] ?? media[0];
  if (!m) return null;
  return (
    <div className="drafts-media" style={shape(m)}>
      <div className="drafts-big" key={m.asset_id}>
        {!m.asset ? <span className="drafts-gone">File not found</span> : m.asset.kind === "video" ? <Video m={m} /> : m.asset.kind === "image" ? <img src={fileUrl(slug, m.asset)} alt={words(m)} loading="lazy" /> : <File m={m} />}
      </div>
      {media.length > 1 && (
        <ul className="drafts-strip" aria-label="Files in this post">{media.map((x, i) => (
          <li key={`${x.asset_id}/${i}`}><button type="button" aria-pressed={x === m} aria-label={`Show file ${i + 1} of ${media.length}`} onClick={() => setAt(i)}>{x.asset?.kind === "image" ? <img src={fileUrl(slug, x.asset)} alt="" loading="lazy" /> : i + 1}</button></li>
        ))}</ul>
      )}
      {from && <p>{from}</p>}
    </div>
  );
}

/** Small, on a card. A video is its cover with a play button; pressing it plays right there. */
export function SmallMedia({ post }: { post: Post }) {
  const slug = useSlug(), [playing, setPlaying] = useState(0), box = useRef<HTMLDivElement>(null);
  /** Starts within the press itself, so the browser allows the sound, and the keyboard stays on the video. */
  const play = (id: number) => { flushSync(() => setPlaying(id)); const v = box.current?.querySelector("video"); v?.focus(); v?.play()?.catch(() => {}); };
  const media = post.parts[0]?.media.length ? post.parts[0].media : post.parts.flatMap((p) => p.media), m = media[0];
  if (!m) return null;
  return (
    <div className="drafts-small" ref={box}>
      {!m.asset ? <span className="drafts-gone">File not found</span>
        : m.asset.kind === "image" ? <img src={fileUrl(slug, m.asset)} alt={words(m)} loading="lazy" />
        : m.asset.kind !== "video" ? <File m={m} />
        : playing === m.asset_id ? <Video m={m} />
        : <button type="button" className="drafts-play" aria-label={`Play the video: ${post.title}`} onClick={() => play(m.asset_id)}>
            {m.poster ? <img src={fileUrl(slug, m.poster)} alt="" loading="lazy" /> : <video src={fileUrl(slug, m.asset)} preload="metadata" muted tabIndex={-1} aria-hidden="true" />}
            <i><Icon name="play" size={24} /></i>
          </button>}
      {media.length > 1 && <span className="drafts-count">{media.length} files</span>}
    </div>
  );
}
