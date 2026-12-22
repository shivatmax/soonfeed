/** Sample posts for the calendar tests. */
import { wallToMs } from "@/lib/time";
import type { Post } from "@/lib/types";

export function post(over: Partial<Post> = {}): Post {
  const p: Post = {
    id: 1, platform: "linkedin", status: "draft", state: "draft", needs: [], title: "Acorn notes", label: "", idea_id: null, option_group: null, sequence_id: null, why: {},
    local_date: "2027-01-05", local_time: "21:30", tz: "Asia/Kolkata", scheduled_at: null, approved_at: null, handed_over_at: null, published_at: null, published_at_raw: "", url: "",
    note: "", hooks: [], version: 1, created: "", updated: "", parts: [{ role: "body", text: "Acorn notes", delay_min: 0, media: [] }], approved_content: null, changed_since_approved: false,
    checks: { ok: true, findings: [] }, ...over,
  };
  const ms = p.local_date && p.local_time ? wallToMs(p.local_date, p.local_time, p.tz) : null;
  return { ...p, scheduled_at: over.scheduled_at ?? (ms === null ? null : new Date(ms).toISOString()) };
}
export const withPicture = (id: number): Post["parts"] => [{ role: "body", text: "x", delay_min: 0, media: [{ asset_id: id, alt_text: "", poster_asset_id: null, asset: null, poster: null }] }];
export const NOW = Date.parse("2027-01-04T06:00:00Z");
