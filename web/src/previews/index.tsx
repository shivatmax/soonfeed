/** Feed-accurate LinkedIn and X posts. Neutral ground: nothing in here uses the app's colours or fonts.

    Exports:
    - FeedPost(props: PreviewProps): one <article> labelled "LinkedIn post preview" or "X post preview".
      Optional props beyond the basics: foldRule "current" (3 lines, default) | "new" (7 text only, 3 with media or a link);
      xLayout "grid" (default) | "swipe" for 2 to 4 images; onFold({hidden}): whether the first post has text behind
      "…more" (measured, LinkedIn) or "Show more" (over 280 weighted, X). It does not change when the reader expands.
    - DeviceFrame: the phone or browser window to put posts in, so the two sizes look as different as they are.
    - approximateNotes(platform, parts): string[] of what the preview can only guess; print beside the card.
    - needsApproximateNote(platform, parts): boolean, the same question.
    - linkedInFoldLines(rule, hasMedia): number of lines before the fold.
*/
import type { Part, Platform, Project } from "@/lib/types";
import { LinkedInPost } from "./LinkedIn";
import { XPost } from "./X";
import "./preview.css";

export { DeviceFrame } from "./Frame";
export { linkedInFoldLines } from "./LinkedIn";
export { approximateNotes, needsApproximateNote } from "./notes";

export interface PreviewProps {
  platform: Platform;
  parts: Part[];
  profiles: Project["profiles"];
  /** Project folder name, for file addresses. */
  slug: string;
  /** When it was (or will be) posted and the moment being shown; ages come from the difference. Equal or null = "now". */
  postedMs: number | null;
  atMs: number;
  /** The zone dates are written in; without it, this computer's. */
  tz?: string;
  device?: "desktop" | "phone";
  theme?: "light" | "dark";
  /** Only what shows before the fold, without comments: for hook comparison and small cards. */
  foldOnly?: boolean;
  /** Hide first comment and replies (they have their own time in the future feed). */
  hideReplies?: boolean;
  foldRule?: "current" | "new";
  xLayout?: "grid" | "swipe";
  onFold?: (info: { hidden: boolean }) => void;
}

export function FeedPost(props: PreviewProps) {
  const { platform, device = "desktop", theme = "light" } = props;
  return (
    <article className={`pv-card pv-${platform === "x" ? "x" : "li"} pv-${device}`} data-theme={theme} data-preview={platform}
      aria-label={`${platform === "x" ? "X" : "LinkedIn"} post preview`}>
      {platform === "x" ? <XPost {...props} /> : <LinkedInPost {...props} />}
    </article>
  );
}
