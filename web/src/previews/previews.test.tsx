import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Media, Part, Platform } from "@/lib/types";
import { xCount } from "@/lib/xcount";
import { approximateNotes, FeedPost, linkedInFoldLines, needsApproximateNote, type PreviewProps } from "./index";

const profiles = {
  linkedin: { name: "Alex Rivera", headline: "Building Acorn", avatar: "", url: "" },
  x: { name: "Alex Rivera", handle: "alexbuilds", avatar: "", verified: false },
};
const img = (id: number, width = 1600, height = 900): Media => ({
  asset_id: id, alt_text: `shot ${id}`, poster_asset_id: null, poster: null,
  asset: { id, kind: "image", url: `files/${id}`, width, height, duration_s: null, description: "", ai_made: false },
});
const images = (n: number) => Array.from({ length: n }, (_, i) => img(i + 1));
const body = (text: string, media: Media[] = []): Part => ({ role: "body", text, delay_min: 0, media });
const reply = (text: string, delay_min = 0): Part => ({ role: "reply", text, delay_min, media: [] });
const show = (platform: Platform, parts: Part[], more: Partial<PreviewProps> = {}) =>
  render(<FeedPost platform={platform} parts={parts} profiles={profiles} slug="demo" postedMs={null} atMs={Date.UTC(2026, 11, 22, 12)} {...more} />).container;
const layoutOf = (c: HTMLElement) => c.querySelector("[data-layout]")?.getAttribute("data-layout");
const links = (c: HTMLElement) => [...c.querySelectorAll(".pv-link")].map((e) => e.textContent);
const both: Platform[] = ["linkedin", "x"];

describe.each(both)("%s text", (platform) => {
  it("is labelled and escapes HTML", () => {
    const c = show(platform, [body('<img src=x onerror="alert(1)"><script>x</script>')]);
    screen.getByRole("article", { name: platform === "x" ? "X post preview" : "LinkedIn post preview" });
    expect(c.querySelector("script, img[src=x]")).toBeNull();
    expect(c.textContent).toContain("<script>x</script>");
  });
  it("colours links, hashtags and mentions without their punctuation, and never links out", () => {
    const c = show(platform, [body("👩‍💻 See https://example.com/a. Try #acorn, #हिंदी! Thanks @alex. Mail a@example.com (example.com/b)")]);
    expect(links(c)).toEqual(["https://example.com/a", "#acorn", "#हिंदी", "@alex", "example.com/b"]);
    expect(c.querySelector("a")).toBeNull();
  });
  it("invents no numbers and keeps fake actions out of reach", () => {
    const c = show(platform, [body("Hello"), reply("More")]);
    expect(c.textContent).not.toMatch(/\d|follower|promoted|views/i);
    expect(screen.queryAllByRole("button")).toEqual([]);
    for (const a of c.querySelectorAll(".pv-actions")) expect(a.getAttribute("aria-hidden")).toBe("true");
  });
  it("shows initials, and again after a broken avatar", () => {
    const withAvatar = { linkedin: { ...profiles.linkedin, avatar: "files/9" }, x: { ...profiles.x, avatar: "files/9" } };
    const c = show(platform, [body("Hi")], { profiles: withAvatar });
    const pic = c.querySelector(".pv-avatar img")!;
    expect(pic.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(pic.getAttribute("src")).toBe("/api/p/demo/files/9");
    fireEvent.error(pic);
    expect(c.querySelector(".pv-avatar")!.textContent).toBe("AR");
  });
  it("ages from the two moments", () => {
    const at = Date.UTC(2026, 11, 22, 12);
    const c = show(platform, [body("Hi"), reply("Later", 60)], { postedMs: at - 3 * 3600_000, atMs: at });
    expect([...c.querySelectorAll(".pv-meta")].map((e) => e.textContent).join(" ")).toMatch(/3h.*2h/);
    expect(c.textContent).toContain("Follows 1 hour later");
  });
  it("counts each delay from the one above", () => {
    const at = Date.UTC(2026, 11, 22, 12);
    const c = show(platform, [body("Hi"), reply("Second", 60), reply("Third", 30)], { postedMs: at - 3 * 3600_000, atMs: at });
    expect([...c.querySelectorAll(".pv-meta")].map((e) => e.textContent).join(" ")).toMatch(/3h.*2h.*1h/);
    expect([...c.querySelectorAll(".pv-later")].map((e) => e.textContent)).toEqual(["Follows 1 hour later", "Follows 30 minutes later"]);
  });
  it("hides replies when asked", () => {
    for (const more of [{ hideReplies: true }, { foldOnly: true }]) {
      const c = show(platform, [body("Hi"), reply("secret reply")], more);
      expect(c.textContent).not.toContain("secret reply");
    }
  });
  it("shows a link card only without media", () => {
    expect(show(platform, [body("Read https://www.example.com/post")]).querySelector(".pv-linkcard")?.textContent).toBe("example.com");
    expect(show(platform, [body("Read https://example.com", images(1))]).querySelector(".pv-linkcard")).toBeNull();
  });
  it("gives video controls, muted and not playing", () => {
    const video: Media = { ...img(1), asset: { ...img(1).asset!, kind: "video" }, poster: { ...img(2).asset! } };
    const v = show(platform, [body("v", [video])]).querySelector("video")!;
    expect([v.controls, v.muted, v.autoplay]).toEqual([true, true, false]);
    expect(v.getAttribute("poster")).toBe("/api/p/demo/files/2");
  });
});

describe("media layouts", () => {
  it.each([[1, "single"], [2, "two"], [3, "top-3"], [4, "top-4"], [5, "top-4"]])("LinkedIn %i", (n, name) => {
    expect(layoutOf(show("linkedin", [body("x", images(n))]))).toBe(name);
  });
  it("LinkedIn follows a tall first image, counts what is left out, clamps to 4:5", () => {
    expect(layoutOf(show("linkedin", [body("x", [img(1, 800, 1200), img(2), img(3)])]))).toBe("left-3");
    expect(show("linkedin", [body("x", images(7))]).querySelector(".pv-plus")?.textContent).toBe("+3");
    expect(show("linkedin", [body("x", [img(1, 500, 2000)])]).querySelector<HTMLElement>(".pv-tile")!.style.aspectRatio).toBe("0.8 / 1");
  });
  it.each([[1, "single"], [2, "grid-2"], [3, "grid-3"], [4, "grid-4"]])("X %i", (n, name) => {
    expect(layoutOf(show("x", [body("x", images(n))]))).toBe(name);
  });
  it("X can swipe and keeps a single image uncropped to 3:4", () => {
    expect(layoutOf(show("x", [body("x", images(3))], { xLayout: "swipe" }))).toBe("swipe");
    expect(show("x", [body("x", [img(1, 500, 2000)])]).querySelector<HTMLElement>(".pv-tile")!.style.aspectRatio).toBe("0.75 / 1");
  });
  it("draws a PDF as a document", () => {
    const pdf: Media = { ...img(1), alt_text: "Guide", asset: { ...img(1).asset!, kind: "pdf" } };
    const c = show("linkedin", [body("x", [pdf])]);
    expect(c.querySelector(".pv-doc")?.textContent).toBe("GuidePDF");
  });
});

describe("replies", () => {
  it("LinkedIn marks the first comment Author and nests replies one level", () => {
    const c = show("linkedin", [body("Hi"), { ...reply("first"), role: "first_comment" }, reply("second"), reply("third")]);
    expect(c.querySelectorAll(".pv-author")).toHaveLength(3);
    expect(c.querySelectorAll(".pv-replies > li")).toHaveLength(2);
    expect(c.querySelectorAll(".pv-replies .pv-replies")).toHaveLength(0);
  });
  it("X joins a thread with a line, none after the last", () => {
    const c = show("x", [body("one"), reply("two"), reply("three")]);
    expect(c.querySelectorAll(".pv-tweet")).toHaveLength(3);
    expect(c.querySelectorAll(".pv-line")).toHaveLength(2);
  });
});

describe("X limit", () => {
  const cases = ["a".repeat(280), "a".repeat(281), "👍".repeat(140), "👨‍👩‍👧".repeat(141), "漢".repeat(141), `${"a".repeat(256)} https://example.com/${"z".repeat(90)}`, `${"a".repeat(270)} https://example.com/long`];
  it.each(cases)("agrees with xCount (%#)", (text) => {
    const onFold = vi.fn();
    const c = show("x", [body(text)], { onFold });
    const over = xCount(text) > 280;
    expect(!!c.querySelector("[data-over]")).toBe(over);
    expect(onFold).toHaveBeenLastCalledWith({ hidden: over });
    if (!over) return expect(screen.queryByRole("button")).toBeNull();
    const shown = c.querySelector(".pv-text")!.textContent!.replace(/…$/, "");
    expect(xCount(shown)).toBeLessThanOrEqual(280);
    expect(text.startsWith(shown)).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    expect(c.querySelector(".pv-text")!.textContent).toBe(text);
    const marked = [...c.querySelectorAll(".pv-over")].map((e) => e.textContent).join("");
    expect(shown.length + marked.length).toBeGreaterThanOrEqual(text.length - 1);
  });
  it("never cuts inside a link or an emoji", () => {
    const c = show("x", [body(`${"a".repeat(270)} https://example.com/long`)]);
    expect(c.querySelector(".pv-text")!.textContent).toBe(`${"a".repeat(270)}…`);
  });
});

describe("LinkedIn fold", () => {
  it("has the two published rules", () => {
    expect([linkedInFoldLines("current", false), linkedInFoldLines("new", false), linkedInFoldLines("new", true)]).toEqual([3, 7, 3]);
  });
  it("expands and collapses when the real lines overflow", () => {
    const high = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(200);
    const low = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(60);
    const onFold = vi.fn();
    const c = show("linkedin", [body("long")], { onFold, foldRule: "new" });
    expect(onFold).toHaveBeenLastCalledWith({ hidden: true });
    expect(c.querySelector<HTMLElement>(".pv-clamp")!.style.webkitLineClamp || c.querySelector(".pv-clamp")!.getAttribute("style")).toContain("7");
    fireEvent.click(screen.getByRole("button", { name: "…more" }));
    expect(c.querySelector(".pv-clamp")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "show less" }));
    expect(c.querySelector(".pv-clamp")).not.toBeNull();
    high.mockRestore(); low.mockRestore();
  });
  it("shows no button when everything fits", () => {
    show("linkedin", [body("short")]);
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("approximate notes", () => {
  it("says only what is guessed", () => {
    expect(needsApproximateNote("x", [body("short", images(1))])).toBe(false);
    expect(approximateNotes("x", [body("a".repeat(300), images(2))])).toHaveLength(2);
    expect(approximateNotes("linkedin", [body("hi", images(3))])).toHaveLength(2);
  });
});
