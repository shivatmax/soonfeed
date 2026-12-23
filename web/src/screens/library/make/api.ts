/** What the Make screen sends and gets back. Keep in step with soonfeed/routes/media.py and the pipelines. */
export interface PictureStatus {
  settings: { provider: "" | "openai" | "gemini"; model: string; base_url: string; key_env: string; keychain: boolean; price_usd: number; cap_usd: number };
  has_key: boolean; spent_usd: number; estimate_usd: number; ready: boolean; reason: string;
}
export interface Options { browser: boolean; ffmpeg: boolean; say: boolean; audio: string[]; picture: PictureStatus }
export interface Preview { html: string; width: number; height: number; pages: number }

export const SIZES = [{ value: "1x1", label: "1:1" }, { value: "4x5", label: "4:5" }, { value: "16x9", label: "16:9" }, { value: "9x16", label: "9:16" }] as const;
export const THEMES = [{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }, { value: "color", label: "Colour" }] as const;
export type Size = (typeof SIZES)[number]["value"];
export type Theme = (typeof THEMES)[number]["value"];

export const TEMPLATES = [
  { value: "quote", label: "Quote" }, { value: "number", label: "Number" }, { value: "checklist", label: "Checklist" },
  { value: "screenshot", label: "Screenshot" }, { value: "before_after", label: "Before and after" }, { value: "carousel", label: "Carousel" },
] as const;
export type Template = (typeof TEMPLATES)[number]["value"];

export const FRAMES = [{ value: "browser", label: "Browser" }, { value: "phone", label: "Phone" }, { value: "plain", label: "Plain" }] as const;
/** A part of a picture: left, top, width, height, each a part of 1. */
export type Part = [number, number, number, number];
export interface CardForm { template: Template; text: Record<string, string>; pics: Record<string, number | null>; items: string; pages: { heading: string; body: string }[]; frame?: (typeof FRAMES)[number]["value"]; focus?: Part | null; detail?: Part | null }
export const emptyCard = (): CardForm => ({ template: "quote", text: {}, pics: {}, items: "", pages: [{ heading: "", body: "" }] });

/** [name, label, longest, long text] for each template's words. */
export const FIELDS: Record<Template, readonly (readonly [string, string, number, boolean?])[]> = {
  quote: [["quote", "Quote", 320, true], ["who", "Who said it", 60], ["role", "Their role", 80]],
  number: [["number", "Number", 12], ["label", "What it counts", 120], ["source", "Source", 160]],
  checklist: [["title", "Title", 110]],
  screenshot: [["title", "Title", 110], ["caption", "Line under the picture", 160]],
  before_after: [["title", "Title", 110], ["before_label", "First label", 30], ["after_label", "Second label", 30]],
  carousel: [["title", "Cover title", 110], ["subtitle", "Cover line", 160], ["end", "Last page", 110], ["end_button", "Button on the last page", 48]],
};
export const PICTURES: Partial<Record<Template, readonly (readonly [string, string])[]>> = {
  screenshot: [["image_id", "Picture"]], before_after: [["before_id", "Before"], ["after_id", "After"]],
};

export function cardRequest(f: CardForm, theme: Theme, sizes: Size[]) {
  const fields: Record<string, unknown> = Object.fromEntries(FIELDS[f.template].map(([k]) => [k, f.text[k] ?? ""]));
  for (const [k] of PICTURES[f.template] ?? []) fields[k] = f.pics[k] ?? null;
  if (f.template === "screenshot") {
    if (f.frame) fields.frame = f.frame;
    if (f.focus) fields.focus = f.focus;
    if (f.detail) fields.detail = f.detail;
  }
  if (f.template === "checklist") fields.items = f.items.split("\n").map((s) => s.trim()).filter(Boolean);
  if (f.template === "carousel") fields.pages = f.pages.filter((p) => p.heading.trim() || p.body.trim());
  return { template: f.template, fields, theme, sizes };
}

export const KINDS = [
  { value: "title", label: "Title" }, { value: "text", label: "Text" }, { value: "image", label: "Picture" }, { value: "clip", label: "Clip" },
  { value: "captioned_clip", label: "Captioned clip" }, { value: "before_after", label: "Before and after" }, { value: "end", label: "End" },
] as const;
export type Kind = (typeof KINDS)[number]["value"];
export interface Zoom { at: number; box: [number, number, number, number]; click: boolean }
export interface Scene { key: number; kind: Kind; text: string; sub: string; caption: string; asset_id: number | null; after_asset_id: number | null; seconds: string; focus: Zoom[] }
let nextKey = 0;
export const scene = (kind: Kind, more: Partial<Scene> = {}): Scene => ({ key: ++nextKey, kind, text: "", sub: "", caption: "", asset_id: null, after_asset_id: null, seconds: "", focus: [], ...more });

export const SCENE_FIELDS: Record<Kind, readonly ("text" | "sub" | "caption" | "asset_id" | "after_asset_id")[]> = {
  title: ["text", "sub"], text: ["text", "sub"], image: ["asset_id", "text", "caption"], clip: ["asset_id", "text", "caption"],
  captioned_clip: ["asset_id", "caption", "text"], before_after: ["asset_id", "after_asset_id", "text", "caption"], end: ["text", "sub"],
};

/** Only the fields its kind has, and only the filled ones: the server refuses anything else. */
export function sceneRequest(s: Scene) {
  const out: Record<string, unknown> = { kind: s.kind };
  for (const k of SCENE_FIELDS[s.kind]) if (s[k] !== null && s[k] !== "") out[k] = s[k];
  if (s.kind.includes("clip") && s.focus.length) out.focus = s.focus;
  if (s.seconds.trim()) out.seconds = Number(s.seconds);
  return out;
}

/** A plan from the writing engine, back into the form. */
export function scenesFrom(spec: { scenes: Partial<Omit<Scene, "seconds" | "focus"> & { seconds: number }>[] }): Scene[] {
  return spec.scenes.map((s) => scene(s.kind ?? "text", { text: s.text ?? "", sub: s.sub ?? "", caption: s.caption ?? "", asset_id: s.asset_id ?? null, after_asset_id: s.after_asset_id ?? null }));
}
