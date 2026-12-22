import type { Part, Platform } from "@/lib/types";
import { xCount, X_LIMIT } from "@/lib/xcount";

/** Sentences about what a preview can only guess, for screens to print beside it. */
export function approximateNotes(platform: Platform, parts: Part[]): string[] {
  const notes: string[] = [];
  const several = parts.some((p) => p.media.length > 1);
  if (platform === "linkedin") {
    if (parts.some((p) => p.role === "body" && p.text.trim())) notes.push("Where LinkedIn puts “…more” is approximate.");
    if (several) notes.push("How LinkedIn crops several images is approximate.");
  } else {
    if (parts.some((p) => xCount(p.text.trim()) > X_LIMIT)) notes.push("Where X puts “Show more” is approximate.");
    if (several) notes.push("How X lays out several images is approximate.");
  }
  return notes;
}

export const needsApproximateNote = (platform: Platform, parts: Part[]) => approximateNotes(platform, parts).length > 0;
