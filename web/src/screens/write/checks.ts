/** "Before you approve": what is ready and what is not, as short ticks. */
import { SITE } from "@/lib/states";
import type { Post } from "@/lib/types";
import type { DPart } from "./ops";
import { countFor, limitFor, partName } from "./PartCard";

export interface Tick { mark: "yes" | "no" | "warn"; text: string }

export function ticks(post: Post, parts: DPart[]): Tick[] {
  const x = post.platform, words = parts.some((p) => p.role === "body" && p.text.trim()) || !!parts[0]?.media.length;
  const over = parts.findIndex((p) => countFor(x, p.text) > limitFor(x, p.role));
  const pictures = parts.flatMap((p) => p.media.filter((m) => m.asset?.kind === "image"));
  const bare = pictures.filter((m) => !m.alt_text.trim()).length;
  const fix = post.checks.findings.filter((f) => f.severity === "hard").length;
  return [
    !words ? { mark: "no", text: "Write something first" } : over >= 0 ? { mark: "no", text: `${partName(parts, over, x)} is over the limit` } : { mark: "yes", text: `Fits on ${SITE[x]}` },
    ...(pictures.length ? [bare ? { mark: "no", text: bare === 1 ? "A picture needs alt text" : `${bare} pictures need alt text` } as const : { mark: "yes", text: "Pictures are described" } as const] : []),
    post.local_date && post.local_time ? { mark: "yes", text: "Has a day and a time" } : { mark: "warn", text: "No day and time yet" },
    ...(fix ? [{ mark: "no", text: fix === 1 ? "The checks found 1 thing to fix" : `The checks found ${fix} things to fix` } as const] : []),
  ];
}
