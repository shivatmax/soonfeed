import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { fileUrl } from "@/lib/api";
import type { Media } from "@/lib/types";

/** Calls `onFold` whenever the answer changes, without depending on the callback's identity. */
export function useReportFold(hidden: boolean, onFold?: (info: { hidden: boolean }) => void) {
  const cb = useRef(onFold);
  cb.current = onFold;
  useEffect(() => { cb.current?.({ hidden }); }, [hidden]);
}

export const src = (slug: string, url: string) => (/^(https?:|data:|blob:|\/)/.test(url) ? url : fileUrl(slug, { url }));

export function Avatar({ slug, url, name, small }: { slug: string; url: string; name: string; small?: boolean }) {
  const [failed, setFailed] = useState("");
  const words = name.trim().split(/\s+/).filter(Boolean);
  const initials = [words[0], words.length > 1 ? words.at(-1) : undefined].map((w) => (w ? [...w][0] : "")).join("").toUpperCase();
  return (
    <span className={small ? "pv-avatar pv-avatar-small" : "pv-avatar"} aria-hidden="true">
      {url && failed !== url ? <img src={src(slug, url)} alt="" referrerPolicy="no-referrer" onError={() => setFailed(url)} /> : initials}
    </span>
  );
}

/* Our own simple line icons, on a 24 grid. */
const PATHS = {
  like: "M7 11v9H4v-9zM7 11l4-8c2 0 3 1 2.5 3L13 9h5c1.5 0 2.500 1.200 2 2.800l-2 6.200c-.3 1.200-1.200 2-2.500 2H7",
  comment: "M4 5h16v11H11l-5 4v-4H4z",
  repost: "M7 7h10v10M14 14l3 3 3-3M17 17H7V7M10 10L7 7 4 10",
  send: "M21 3L3 10.500l7 3 3 7zM10 13.500L21 3",
  reply: "M12 4a8 8 0 0 0-7 12l-1 4 4-1A8 8 0 1 0 12 4z",
  heart: "M12 20C5 15 3 12 3 8.500A4.500 4.500 0 0 1 12 7a4.500 4.500 0 0 1 9 1.500C21 12 19 15 12 20z",
  views: "M5 20v-7M10 20V5M15 20v-10M20 20V8",
  save: "M6 4h12v16l-6-4-6 4z",
  share: "M12 15V3M7 8l5-5 5 5M5 13v7h14v-7",
  globe: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c-5 5-5 13 0 18M12 3c5 5 5 13 0 18",
  check: "M8 12.500l3 3 5-6",
  file: "M6 3h8l4 4v14H6zM14 3v4h4",
} as const;

export const Icon = ({ name }: { name: keyof typeof PATHS }) => (
  <svg className="pv-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d={PATHS[name]} /></svg>
);

export const ratio = (m: Media) => (m.asset?.width && m.asset.height ? m.asset.width / m.asset.height : null);
export const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

function Item({ m, slug }: { m: Media; slug: string }) {
  const a = m.asset;
  const label = m.alt_text || a?.description || "";
  if (!a) return <span className="pv-missing">File not found</span>;
  if (a.kind === "video") return <video src={src(slug, a.url)} poster={m.poster ? src(slug, m.poster.url) : undefined} controls muted playsInline preload="metadata" aria-label={label || "Video"} />;
  if (a.kind === "image") return <img src={src(slug, a.url)} alt={label} />;
  return (
    <span className="pv-doc">
      <span className="pv-doc-page"><Icon name="file" /></span>
      <span className="pv-doc-name" dir="auto">{label || "Document"}<small>{a.kind === "pdf" ? "PDF" : "File"}</small></span>
    </span>
  );
}

export function Tile({ m, slug, style, more, children }: { m: Media; slug: string; style?: CSSProperties; more?: number; children?: ReactNode }) {
  return <div className="pv-tile" style={style}><Item m={m} slug={slug} />{more ? <span className="pv-plus">+{more}</span> : null}{children}</div>;
}

/** A link with no picture of its own: we never fetch one. */
export const LinkCard = ({ domain, kind }: { domain: string; kind: "linkedin" | "x" }) => (
  <div className={`pv-linkcard pv-linkcard-${kind}`}>
    <span className="pv-linkcard-art"><Icon name="globe" /></span>
    <span className="pv-linkcard-domain">{domain}</span>
  </div>
);

export const Later = ({ minutes }: { minutes: number }) => {
  if (minutes <= 0) return null;
  const [n, unit] = minutes % 1440 === 0 ? [minutes / 1440, "day"] : minutes % 60 === 0 ? [minutes / 60, "hour"] : [minutes, "minute"];
  return <div className="pv-later">Follows {n} {unit}{n === 1 ? "" : "s"} later</div>;
};
