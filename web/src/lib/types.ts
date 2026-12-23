/** The shapes the server sends. Keep in step with soonfeed/posts.py and soonfeed/library.py. */
export type Platform = "linkedin" | "x";
export type Status = "idea" | "draft" | "approved" | "handed_over" | "published" | "skipped";
export type State = "idea" | "draft" | "needs" | "approved" | "planned" | "handed_over" | "posted" | "missed" | "skipped";
export type Role = "body" | "reply" | "first_comment";

export interface AssetRef { id: number; kind: "image" | "video" | "pdf" | "file"; url: string; width: number | null; height: number | null; duration_s: number | null; description: string; ai_made: boolean }
export interface Asset extends AssetRef { alt_text: string; tags: string[]; prompt: string; source: string; created: string; used_in: number[] }
export interface Media { asset_id: number; alt_text: string; poster_asset_id: number | null; asset: AssetRef | null; poster: AssetRef | null }
export interface Part { id?: number; role: Role; text: string; delay_min: number; media: Media[] }
/** What the server accepts for a part; extra fields on media are ignored there. */
export type PartInput = Pick<Part, "role" | "text" | "delay_min"> & { media: Pick<Media, "asset_id" | "alt_text" | "poster_asset_id">[] };
export interface Finding { rule: string; severity: "hard" | "soft"; message: string; quote: string; part: number | null; post?: number }
export interface Reference { kind?: string; platform?: string; who: string; hook?: string; numbers?: string; url?: string; why?: string }
export interface Why { angle?: string; reasons?: string[]; tests?: string; refs?: Reference[]; recommended?: boolean }

export interface Post {
  id: number; platform: Platform; status: Status; state: State; needs: string[]; title: string; label: string;
  idea_id: number | null; option_group: string | null; sequence_id: number | null; why: Why;
  local_date: string | null; local_time: string | null; tz: string; scheduled_at: string | null;
  approved_at: string | null; handed_over_at: string | null; published_at: string | null; published_at_raw: string; url: string;
  note: string; hooks: string[]; version: number; created: string; updated: string;
  parts: Part[]; approved_content: { parts: PartInput[] } | null; changed_since_approved: boolean;
  checks: { ok: boolean; findings: Finding[] };
}
export interface Revision { id: number; at: string; label: string; verdict: string; notes: string[]; content: { parts: Part[] } }
export interface Sequence { id: number; name: string; notes: string; created: string; updated: string }
export interface LinkedInProfile { name: string; headline: string; avatar: string; url: string }
export interface XProfile { name: string; handle: string; avatar: string; verified: boolean }
export interface Project { slug: string; folder: string; name: string; about: string; tz: string; color: string; never_say: string[]; topics: string[]; profiles: { linkedin: LinkedInProfile; x: XProfile } }
export interface ProjectRow extends Partial<Omit<Project, "slug" | "name" | "folder">> { slug: string; name: string; folder: string; error: string }
export interface MemoryFile { name: string; text: string }

export type PostChanges = Partial<{ parts: PartInput[]; local_date: string | null; local_time: string | null; tz: string; title: string; note: string; hooks: string[]; sequence_id: number | null; status: "idea" | "draft" | "skipped" }>;
