import { useState } from "react";
import { minutesIn } from "@/lib/parts";
import { age } from "@/lib/time";
import type { Media, Part } from "@/lib/types";
import { X_LIMIT, xCount } from "@/lib/xcount";
import type { PreviewProps } from "./index";
import { firstDomain, Rich, xCut } from "./rich";
import { Avatar, clamp, Icon, Later, LinkCard, ratio, Tile, useReportFold } from "./shared";

function Gallery({ media, slug, swipe }: { media: Media[]; slug: string; swipe: boolean }) {
  if (!media.length) return null;
  const n = Math.min(media.length, 4);
  const kind = n === 1 ? "single" : swipe ? "swipe" : `grid-${n}`;
  const r = n === 1 ? ratio(media[0]!) : null;
  // More than four cannot be posted; the rest are left out here and the checks say so.
  return (
    <div className={`pv-grid pv-x-${kind}`} data-layout={kind} tabIndex={kind === "swipe" ? 0 : undefined} role={kind === "swipe" ? "group" : undefined} aria-label={kind === "swipe" ? "Images, scroll sideways" : undefined}>
      {media.slice(0, 4).map((m, i) => <Tile key={i} m={m} slug={slug} style={r ? { aspectRatio: clamp(r, 0.75, 3) } : undefined} />)}
    </div>
  );
}

function Body({ raw, still, onFold }: { raw: string; still: boolean; onFold?: PreviewProps["onFold"] }) {
  const [open, setOpen] = useState(false);
  const text = raw.normalize("NFC").trim();
  const over = xCount(text) > X_LIMIT;
  const cut = over ? xCut(text) : text.length;
  useReportFold(over, onFold);
  if (!text) return null;
  return (
    <div className="pv-fold" data-over={over || undefined}>
      <div className="pv-text" dir="auto">{over && !open ? <><Rich text={text.slice(0, cut).trimEnd()} />…</> : <Rich text={text} overFrom={cut} />}</div>
      {over && (still
        ? <span className="pv-showmore" aria-hidden="true">Show more</span>
        : <button type="button" className="pv-showmore" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Show less" : "Show more"}</button>)}
    </div>
  );
}

export function XPost({ parts, profiles, slug, postedMs, atMs, tz, foldOnly, hideReplies, xLayout = "grid", onFold }: PreviewProps) {
  const me = profiles.x;
  const name = me.name || "Your name";
  const handle = me.handle.replace(/^@/, "") || "handle";
  const posted = postedMs ?? atMs;
  const thread: Part[] = foldOnly || hideReplies ? parts.slice(0, 1) : parts, after = minutesIn(thread);
  return (
    <ol className="pv-thread">
      {thread.map((p, i) => {
        const domain = p.media.length ? null : firstDomain(p.text);
        return (
          <li key={i} className="pv-tweet">
            <div className="pv-rail">
              <Avatar slug={slug} url={me.avatar} name={name} />
              {i < thread.length - 1 && <span className="pv-line" aria-hidden="true" />}
            </div>
            <div className="pv-tweet-main">
              {i > 0 && <Later minutes={p.delay_min} />}
              <div className="pv-nameline">
                <span className="pv-name" dir="auto">{name}</span>
                {me.verified && <span className="pv-verified" role="img" aria-label="Verified"><Icon name="check" /></span>}
                <span className="pv-meta pv-handle">@{handle}</span>
                <span className="pv-meta">· {age(posted + after[i]! * 6e4, atMs, "x", tz)}</span>
              </div>
              <Body raw={p.text} still={!!foldOnly} onFold={i === 0 ? onFold : undefined} />
              <Gallery media={p.media} slug={slug} swipe={xLayout === "swipe"} />
              {domain && <LinkCard domain={domain} kind="x" />}
              {!foldOnly && (
                <div className="pv-actions" aria-hidden="true">
                  {(["reply", "repost", "heart", "views", "save", "share"] as const).map((n) => <span key={n}><Icon name={n} /></span>)}
                </div>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
