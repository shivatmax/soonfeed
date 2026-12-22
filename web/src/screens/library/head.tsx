/** The Library's words and main action in the sky. Each tab brings its own button. */
import type { ReactNode } from "react";
import { SkyHead } from "@/shell/Sky";

const LEAD = {
  files: "Every picture, video and PDF your posts can use.",
  make: "Make a card, a picture or a video for your posts.",
  memory: "Plain text your writer reads before every draft.",
  evidence: "Saved research, with its numbers and its source.",
};
export const LibHead = ({ tab, children }: { tab: keyof typeof LEAD; children?: ReactNode }) => <SkyHead title="Library" lead={LEAD[tab]}>{children}</SkyHead>;
