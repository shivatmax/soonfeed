/** Post text with links, hashtags and mentions coloured. Spans only: nothing in a preview navigates. */
import twitter from "twitter-text";
import type { ReactNode } from "react";
import { xFits } from "@/lib/xcount";

type Range = [number, number];

export function entities(text: string): Range[] {
  const found: Range[] = [
    ...twitter.extractUrlsWithIndices(text), ...twitter.extractHashtagsWithIndices(text),
    ...twitter.extractMentionsWithIndices(text), ...twitter.extractCashtagsWithIndices(text),
  ].map((e) => e.indices).sort((a, b) => a[0] - b[0]);
  let end = 0;
  return found.filter(([a, b]) => (a >= end ? ((end = b), true) : false));
}

/** The domain of the first link, for the link card. */
export function firstDomain(text: string): string | null {
  const url = twitter.extractUrls(text)[0];
  if (!url) return null;
  try { return new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname.replace(/^www\./, ""); } catch { return null; }
}

/** Where X stops: fits 280 weighted, never inside an emoji, a letter with its marks, or a link. */
export function xCut(text: string): number {
  const fits = xFits(text);
  if (fits >= text.length) return text.length;
  let cut = 0;
  for (const s of new Intl.Segmenter().segment(text)) {
    if (s.index > fits) break;
    cut = s.index;
  }
  return entities(text).find(([a, b]) => a < cut && cut < b)?.[0] ?? cut;
}

/** `overFrom`: everything from there on is marked as over the limit. */
export function Rich({ text, overFrom = text.length }: { text: string; overFrom?: number }) {
  const links = entities(text);
  const points = [...new Set([0, text.length, overFrom, ...links.flat()])].filter((p) => p <= text.length).sort((a, b) => a - b);
  const out: ReactNode[] = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i]!, b = points[i + 1]!;
    let node: ReactNode = text.slice(a, b);
    if (links.some(([s, e]) => s <= a && b <= e)) node = <span className="pv-link">{node}</span>;
    if (a >= overFrom) node = <mark className="pv-over">{node}</mark>;
    out.push(<span key={a}>{node}</span>);
  }
  return <>{out}</>;
}
