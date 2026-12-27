import { expect, it } from "vitest";
import type { AssetRef, Post } from "@/lib/types";
import { post } from "@/screens/calendar/fixtures";
import { chipPicture } from "./PostChip";

const asset = (id: number, kind: AssetRef["kind"]): AssetRef => ({ id, kind, url: `files/${id}`, width: 4, height: 5, duration_s: null, description: "", ai_made: false });
const having = (own: AssetRef, poster: AssetRef | null = null): Post => post({ parts: [{ role: "body", text: "x", delay_min: 0, media: [{ asset_id: own.id, alt_text: "", poster_asset_id: poster?.id ?? null, asset: own, poster }] }] });

it("a card shows a video by its cover and says it is one", () => {
  expect(chipPicture(having(asset(1, "video"), asset(2, "image")))).toMatchObject({ asset: { id: 2 }, video: true });
  expect(chipPicture(having(asset(3, "image")))).toMatchObject({ asset: { id: 3 }, video: false });
  expect(chipPicture(having(asset(1, "video")))).toBeNull();
});
