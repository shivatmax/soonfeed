import { useLayoutEffect, useRef, useState } from "react";
import { minutesIn } from "@/lib/parts";
import { age } from "@/lib/time";
import type { Media, Part } from "@/lib/types";
import type { PreviewProps } from "./index";
import { firstDomain, Rich } from "./rich";
import { Avatar, clamp, Icon, Later, LinkCard, ratio, Tile, useReportFold } from "./shared";

export const linkedInFoldLines = (rule: "current" | "new", hasMedia: boolean) => (rule === "new" && !hasMedia ? 7 : 3);

/** Which grid LinkedIn uses; it follows the first picture's shape (approximate). */
function layout(media: Media[]): string {
  const n = media.length;
  if (n === 1) return "single";
  if (n === 2) return "two";
  const wide = (ratio(media[0]!) ?? 1) > 1.05;
  return `${wide ? "top" : "left"}-${Math.min(n, 4)}`;
}

function Gallery({ media, slug }: { media: Media[]; slug: string }) {
  if (!media.length) return null;
  const kind = layout(media);
  const shown = media.slice(0, 4);
  const one = kind === "single" ? media[0]! : null;
  const r = one && one.asset?.kind !== "pdf" && one.asset?.kind !== "file" ? ratio(one) : null;
  return (
    <div className={`pv-grid pv-li-${kind}`} data-layout={kind}>
      {shown.map((m, i) => <Tile key={i} m={m} slug={slug} style={r ? { aspectRatio: clamp(r, 0.8, 3) } : undefined} more={i === 3 ? media.length - 4 : 0} />)}
    </div>
  );
}

function Body({ text, lines, still, onFold }: { text: string; lines: number; still: boolean; onFold: PreviewProps["onFold"] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [hidden, setHidden] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || open) return;
    const measure = () => setHidden(el.scrollHeight > el.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [text, lines, open]);
  useReportFold(hidden, onFold);
  return (
    <div className="pv-fold" dir="auto">
      <div ref={ref} className={open ? "pv-text" : "pv-text pv-clamp"} style={open ? undefined : { WebkitLineClamp: lines }}><Rich text={text} /></div>
      {hidden && (still
        ? <span className="pv-more" aria-hidden="true"><bdi dir="ltr">…more</bdi></span>
        : <button type="button" className={open ? "pv-less" : "pv-more"} aria-expanded={open} onClick={() => setOpen(!open)}><bdi dir="ltr">{open ? "show less" : "…more"}</bdi></button>)}
    </div>
  );
}

export function LinkedInPost({ parts, profiles, slug, postedMs, atMs, foldOnly, hideReplies, foldRule = "current", onFold }: PreviewProps) {
  const me = profiles.linkedin;
  const name = me.name || "Your name";
  const posted = postedMs ?? atMs;
  const body = parts.find((p) => p.role === "body");
  const media = body?.media ?? [];
  const text = (body?.text ?? "").trimEnd();
  const domain = media.length ? null : firstDomain(text);
  const others = foldOnly || hideReplies ? [] : parts.filter((p) => p.role !== "body");
  const first = others.find((p) => p.role === "first_comment");
  const replies = others.filter((p) => p !== first);
  const after = minutesIn(parts), minutes = (p: Part) => after[parts.indexOf(p)]!;
  const comment = (p: Part) => (
    <>
      <Later minutes={p.delay_min} />
      <div className="pv-comment">
        <Avatar slug={slug} url={me.avatar} name={name} small />
        <div className="pv-comment-main">
          <div className="pv-bubble">
            <div className="pv-comment-head">
              <span className="pv-name" dir="auto">{name}</span><span className="pv-author">Author</span>
              <span className="pv-meta">{age(posted + minutes(p) * 6e4, atMs, "linkedin")}</span>
            </div>
            {me.headline && <div className="pv-headline" dir="auto">{me.headline}</div>}
            <div className="pv-text" dir="auto"><Rich text={p.text.trimEnd()} /></div>
            <Gallery media={p.media} slug={slug} />
          </div>
          <div className="pv-comment-actions" aria-hidden="true"><span>Like</span><span>Reply</span></div>
        </div>
      </div>
    </>
  );
  return (
    <>
      <header className="pv-head">
        <Avatar slug={slug} url={me.avatar} name={name} />
        <div className="pv-who">
          <div className="pv-nameline"><span className="pv-name" dir="auto">{name}</span><span className="pv-meta">• You</span></div>
          {me.headline && <div className="pv-headline" dir="auto">{me.headline}</div>}
          <div className="pv-meta">{age(posted, atMs, "linkedin")} • <Icon name="globe" /></div>
        </div>
      </header>
      {text && <Body text={text} lines={linkedInFoldLines(foldRule, media.length > 0 || !!domain)} still={!!foldOnly} onFold={onFold} />}
      <Gallery media={media} slug={slug} />
      {domain && <LinkCard domain={domain} kind="linkedin" />}
      {!foldOnly && (
        <div className="pv-actions" aria-hidden="true">
          {(["like", "comment", "repost", "send"] as const).map((n) => <span key={n}><Icon name={n} /><span>{n[0]!.toUpperCase() + n.slice(1)}</span></span>)}
        </div>
      )}
      {others.length > 0 && (
        <ul className="pv-comments">
          {first
            ? <li>{comment(first)}{replies.length > 0 && <ul className="pv-replies">{replies.map((p, i) => <li key={i}>{comment(p)}</li>)}</ul>}</li>
            : replies.map((p, i) => <li key={i}>{comment(p)}</li>)}
        </ul>
      )}
    </>
  );
}
