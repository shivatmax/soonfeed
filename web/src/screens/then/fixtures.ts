/** Test posts. */
import type { Part, Platform, Post, Role, State, Status } from "@/lib/types";

export const part = (role: Role, delay_min = 0, assetId?: number): Part => ({
  role, delay_min, text: role,
  media: assetId ? [{ asset_id: assetId, alt_text: "A picture", poster_asset_id: null, asset: { id: assetId, kind: "image", url: `files/${assetId}`, width: 10, height: 10, duration_s: null, description: "", ai_made: false }, poster: null }] : [],
});

export function post(id: number, platform: Platform, o: { status?: Status; state?: State; at?: string; published?: string; raw?: string; parts?: Part[] } = {}): Post {
  return {
    id, platform, status: o.status ?? "approved", state: o.state ?? "planned", needs: [], title: `Post ${id}`, label: "", idea_id: null, option_group: null, sequence_id: null, why: {},
    local_date: null, local_time: null, tz: "UTC", scheduled_at: o.at ?? null, approved_at: null, handed_over_at: null, published_at: o.published ?? null, published_at_raw: o.raw ?? "", url: "",
    note: "", hooks: [], version: 1, created: "", updated: "", parts: o.parts ?? [part("body")], approved_content: null, changed_since_approved: false, checks: { ok: true, findings: [] },
  };
}
