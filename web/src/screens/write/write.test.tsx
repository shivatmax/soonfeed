import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { readFileSync } from "node:fs";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PartInput, Post, PostChanges } from "@/lib/types";
import { Toasts } from "@/ui";
import { ticks } from "./checks";
import Write, { approveBlock } from "./index";
import { draftOf } from "./ops";

const makePost = (more: Partial<Post> = {}): Post => ({
  id: 7, platform: "x", status: "draft", state: "draft", needs: [], title: "Hello", label: "", idea_id: null, option_group: null, sequence_id: null, why: {},
  local_date: null, local_time: null, tz: "Asia/Kolkata", scheduled_at: null, approved_at: null, handed_over_at: null, published_at: null, published_at_raw: "", url: "",
  note: "", hooks: [], version: 1, created: "", updated: "", parts: [{ id: 1, role: "body", text: "Hello", delay_min: 0, media: [] }],
  approved_content: null, changed_since_approved: false, checks: { ok: true, findings: [] }, ...more,
});

/** A tiny server: one post, versions, and saves that can be held back. */
let jobs: Record<string, unknown>[], logged: { version: number; url: string; published_at: string | null }[];
let server: Post, patches: PartInput[][], sent: { changes: PostChanges; editor?: string }[], hold: (() => void)[], holding = false, down = false;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  server = makePost(); jobs = []; logged = []; patches = []; sent = []; hold = []; holding = false; down = false;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    if (init.method === "PATCH") {
      const { version, changes, editor } = JSON.parse(init.body as string) as { version: number; changes: PostChanges; editor?: string };
      if (down) return json({ detail: "No." }, 500);
      if (holding) await new Promise<void>((r) => hold.push(r));
      if (version !== server.version) return json({ detail: "Changed elsewhere" }, 409);
      if (server.status === "published" && (changes.parts || changes.hooks)) return json({ detail: "It is already posted." }, 409);
      if (changes.parts) patches.push(changes.parts);
      sent.push({ changes, editor });
      server = { ...server, ...(changes as Partial<Post>), parts: changes.parts ? changes.parts.map((p, i) => ({ ...p, id: i, media: [] })) : server.parts, version: version + 1 };
      return json(server);
    }
    if (url.endsWith("/published")) {
      const b = JSON.parse(init.body as string) as (typeof logged)[0];
      logged.push(b);
      server = { ...server, url: b.url, published_at: b.published_at ?? server.published_at, version: b.version + 1 };
      return json(server);
    }
    if (url.endsWith("/engine")) return json({ config: {}, ready: true, reason: "" });
    if (url.endsWith("/jobs")) {
      if (init.method === "POST") { const j = JSON.parse(init.body as string) as { kind: string; input: object }; jobs = [{ id: 1, status: "running", progress: "Rewriting", result: {}, error: "", ...j }]; return json(jobs[0]); }
      return json(jobs);
    }
    if (url.endsWith("/posts")) return json([server]);
    if (url.endsWith("/p/demo")) return json({ slug: "demo", name: "Demo", tz: "UTC", profiles: { linkedin: { name: "A", headline: "", avatar: "", url: "" }, x: { name: "A", handle: "a", avatar: "", verified: false } } });
    return json([]);
  }));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const wait = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));
let qc: QueryClient;
async function open() {
  qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 } } });
  const router = createMemoryRouter([{ path: "/:slug/write/:id", element: <Write /> }, { path: "*", element: <p>away</p> }], { initialEntries: ["/demo/write/7"] });
  render(<QueryClientProvider client={qc}><Toasts><RouterProvider router={router} /></Toasts></QueryClientProvider>);
  await wait(10); await wait(10);
  return router;
}
const boxes = () => screen.getAllByRole("textbox").filter((e) => e.closest(".write-grow")) as HTMLTextAreaElement[];
const type = (i: number, text: string) => { const el = boxes()[i]!; el.focus(); fireEvent.change(el, { target: { value: text, selectionStart: text.length, selectionEnd: text.length } }); };
const key = (k: string, more: object = {}) => fireEvent.keyDown(document.activeElement!, { key: k, ...more });
const status = () => document.querySelector(".write-saved")!.textContent;

describe("improve", () => {
  it("saves the words first, asks the engine, then shows the new version", async () => {
    await open();
    type(0, "Words typed just now");
    fireEvent.change(screen.getByLabelText("What should be better?"), { target: { value: "Shorter" } });
    fireEvent.click(screen.getByRole("button", { name: "Improve" }));
    await wait(20); await wait(20);
    expect(patches.at(-1)![0]!.text).toBe("Words typed just now");
    expect(jobs[0]).toMatchObject({ kind: "improve", input: { post_id: 7, wish: "Shorter" } });
    expect(screen.getByText("Rewriting")).toBeTruthy();
    server = { ...server, version: server.version + 1, parts: [{ id: 9, role: "body", text: "Better", delay_min: 0, media: [] }] };
    jobs = [{ ...jobs[0], status: "done", result: { post_id: 7, passed: true, notes: [] } }];
    await wait(2000); await wait(50);
    expect(boxes()[0]!.value).toBe("Better");
  });
});

describe("gold", () => {
  it("keeps a published post from its menu", async () => {
    server = makePost({ status: "published", state: "posted", published_at: "2026-01-01T00:00:00Z", url: "https://x.com/a/status/1" });
    await open();
    fireEvent.click(screen.getByRole("button", { name: "More for this post" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Keep as gold" }));
    await wait(20);
    expect(vi.mocked(fetch).mock.calls.some(([u, i]) => String(u).endsWith("/posts/7/gold") && i?.method === "POST")).toBe(true);
  });
});

describe("autosave", () => {
  it("sends one save for a burst of typing", async () => {
    await open();
    for (const t of ["Hello w", "Hello wo", "Hello world"]) { type(0, t); await wait(300); }
    expect(patches).toHaveLength(0);
    expect(status()).toBe("Saving");
    await wait(900);
    expect(patches.map((p) => p[0]!.text)).toEqual(["Hello world"]);
    expect(status()).toBe("Saved");
    expect(localStorage.length).toBe(0);
  });
  it("names this open tab in every save, the same way each time", async () => {
    await open();
    for (const t of ["one", "two"]) { type(0, t); await wait(900); }
    expect(sent).toHaveLength(2);
    expect(sent[0]!.editor).toMatch(/^[\w-]{16,64}$/);
    expect(sent[1]!.editor).toBe(sent[0]!.editor);
  });
  it("saves on leaving without waiting", async () => {
    const router = await open();
    type(0, "Bye");
    await act(() => router.navigate("/elsewhere"));
    await wait(10);
    expect(patches[0]![0]!.text).toBe("Bye");
  });
  it("keeps newer words and the caret while a slow save is out", async () => {
    await open();
    holding = true;
    type(0, "first");
    await wait(900);
    type(0, "first and second");
    boxes()[0]!.setSelectionRange(3, 3);
    await wait(2000);
    holding = false;
    await act(async () => hold.forEach((r) => r()));
    expect(boxes()[0]!.value).toBe("first and second");
    expect(boxes()[0]!.selectionStart).toBe(3);
    await wait(1500);
    expect(patches.map((p) => p[0]!.text)).toEqual(["first", "first and second"]);
    expect(server.parts[0]!.text).toBe("first and second");
    expect(status()).toBe("Saved");
  });
  it("shows the error, keeps the words and tries again", async () => {
    await open();
    down = true;
    type(0, "kept");
    await wait(900);
    expect(screen.getByRole("alert").textContent).toContain("No.");
    down = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await wait(10);
    expect(server.parts[0]!.text).toBe("kept");
  });
});

describe("changed somewhere else", () => {
  const other = () => { server = { ...server, version: 5, parts: [{ role: "body", text: "their words", delay_min: 0, media: [] }] }; };
  it("on 409 keeps my words until I choose, then saves mine", async () => {
    await open();
    other();
    type(0, "my words");
    await wait(900); await wait(50);
    expect(boxes()[0]!.value).toBe("my words");
    expect(server.parts[0]!.text).toBe("their words");
    fireEvent.click(screen.getByRole("button", { name: "Keep mine" }));
    await wait(50);
    expect(server.parts[0]!.text).toBe("my words");
    expect(status()).toBe("Saved");
  });
  it("can take the other version, and undo brings mine back", async () => {
    await open();
    other();
    type(0, "my words");
    await wait(900); await wait(50);
    fireEvent.click(screen.getByRole("button", { name: "See the other version" }));
    fireEvent.click(screen.getByRole("button", { name: "Use the other version", hidden: true }));
    await wait(50);
    expect(boxes()[0]!.value).toBe("their words");
    fireEvent.click(screen.getAllByRole("button", { name: "Undo" })[0]!);
    expect(boxes()[0]!.value).toBe("my words");
  });
  it("does not overwrite a newer copy that a refetch brought in", async () => {
    await open();
    type(0, "my words");
    other();
    await act(async () => { await qc.invalidateQueries(); });
    await wait(1500);
    expect(patches).toHaveLength(0);
    expect(server.parts[0]!.text).toBe("their words");
    expect(screen.getByRole("button", { name: "Keep mine" })).toBeTruthy();
  });
  const keep = async () => { fireEvent.click(screen.getByRole("button", { name: "Keep mine" })); await wait(50); };
  it("Keep mine keeps what only the other side changed", async () => {
    server = makePost({ title: "Old title", note: "old note", hooks: ["Old opening"] });
    await open();
    type(0, "my words");
    server = { ...server, version: 5, title: "Their title", note: "their note", hooks: ["Their opening"] };
    await wait(900); await wait(50);
    await keep();
    expect(sent.map((s) => Object.keys(s.changes))).toEqual([["parts"]]);
    expect(server).toMatchObject({ title: "Their title", note: "their note", hooks: ["Their opening"], parts: [{ text: "my words" }] });
    expect((screen.getByLabelText("Private note") as HTMLTextAreaElement).value).toBe("their note");
    fireEvent.click(screen.getAllByRole("button", { name: "Undo" })[0]!);
    await wait(900);
    expect(server).toMatchObject({ note: "their note", parts: [{ text: "Hello" }] });
  });
  it("Keep mine wins a field both sides changed, and only that one", async () => {
    await open();
    fireEvent.change(screen.getByLabelText("Private note"), { target: { value: "my note" } });
    other();
    server.note = "their note"; server.hooks = ["Their opening"];
    await wait(900); await wait(50);
    await keep();
    expect(server).toMatchObject({ note: "my note", hooks: ["Their opening"], parts: [{ text: "their words" }] });
    expect(boxes()[0]!.value).toBe("their words");
    expect(status()).toBe("Saved");
  });
  it("Keep mine still knows what I changed after a reload", async () => {
    server = makePost({ title: "Old title", note: "old note" });
    await open();
    down = true;
    type(0, "my words");
    await wait(900);
    cleanup();
    down = false;
    server = { ...server, version: 5, title: "Their title", note: "their note" };
    await open();
    expect(boxes()[0]!.value).toBe("my words");
    await keep();
    expect(server).toMatchObject({ title: "Their title", note: "their note", parts: [{ text: "my words" }] });
  });
  it("no step of Undo takes a note, title or opening back from someone else", async () => {
    await open();
    fireEvent.change(screen.getByLabelText("Private note"), { target: { value: "my note" } });
    await wait(900); await wait(50);
    fireEvent.change(screen.getByLabelText("Title, only for you"), { target: { value: "My title" } });
    await wait(900); await wait(50);
    type(0, "my words");
    await wait(900); await wait(50);
    const theirs = { title: "Their title", note: "their note", hooks: ["Their opening"] };
    server = { ...server, ...theirs, version: server.version + 1 };
    await act(async () => { await qc.invalidateQueries(); });
    await wait(50);
    for (let i = 0; i < 5; i++) {
      const undo = screen.getAllByRole("button", { name: "Undo" })[0] as HTMLButtonElement;
      if (undo.disabled) break;
      const before = boxes()[0]!.value;
      fireEvent.click(undo);
      expect(boxes()[0]!.value).not.toBe(before); // a step that has nothing left to undo is not there
      await wait(900); await wait(50);
      expect(server).toMatchObject(theirs);
    }
    expect(server.parts[0]!.text).toBe("Hello");
  });
  it("a post that went out meanwhile keeps its words, and mine can be copied", async () => {
    const copied = vi.fn(async () => {});
    vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { clipboard: { writeText: copied } }));
    await open();
    type(0, "late words");
    fireEvent.change(screen.getByLabelText("Private note"), { target: { value: "my note" } });
    server = { ...server, version: 5, status: "published", published_at: "2026-12-20T10:00:00Z", url: "https://x.com/a/status/1" };
    await wait(900); await wait(50);
    fireEvent.click(screen.getByRole("button", { name: "Copy my words" }));
    await wait(10);
    expect(copied).toHaveBeenCalledWith("late words");
    fireEvent.click(screen.getByRole("button", { name: "Use the posted words" }));
    await wait(50);
    expect(sent.at(-1)!.changes).toEqual({ note: "my note" });
    expect(server.parts[0]!.text).toBe("Hello");
    expect(screen.queryByText(/changed somewhere else/)).toBeNull();
    vi.unstubAllGlobals();
  });
  it("copies the openings too, and asks about a note both sides changed", async () => {
    const copied = vi.fn(async () => {});
    vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { clipboard: { writeText: copied } }));
    server = makePost({ hooks: ["Old opening"] });
    await open();
    type(0, "late words");
    fireEvent.change(screen.getByLabelText("Opening 1"), { target: { value: "My new opening" } });
    fireEvent.change(screen.getByLabelText("Private note"), { target: { value: "my note" } });
    server = { ...server, version: 5, note: "their note", status: "published", published_at: "2026-12-20T10:00:00Z", url: "https://x.com/a/status/1" };
    await wait(900); await wait(50);
    fireEvent.click(screen.getByRole("button", { name: "Copy my words" }));
    await wait(10);
    expect(copied).toHaveBeenCalledWith("late words\n\nMy new opening");
    fireEvent.click(screen.getByRole("button", { name: "Use the posted words" }));
    await wait(900);
    expect(server.note).toBe("their note");
    expect(boxes()[0]?.value ?? "Hello").toBe("Hello");
    await keep();
    expect(server).toMatchObject({ note: "my note", hooks: ["Old opening"], parts: [{ text: "Hello" }] });
    vi.unstubAllGlobals();
  });
  it("a post that went out long ago says only that it was changed", async () => {
    server = makePost({ status: "published", published_at: "2026-01-01T10:00:00Z", url: "https://x.com/a/status/1" });
    await open();
    fireEvent.change(screen.getByLabelText("Note on how it did"), { target: { value: "my note" } });
    server = { ...server, version: 5, note: "their note" };
    await wait(900); await wait(50);
    expect(screen.queryByText(/while you were writing/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "See the other version" }));
    expect(within(document.querySelector("dialog")!).getByText("their note")).toBeTruthy();
  });
  it("a note or a dropped opening is not called other words than were posted", async () => {
    server = makePost({ hooks: ["Old opening"] });
    await open();
    fireEvent.change(screen.getByLabelText("Private note"), { target: { value: "my note" } });
    fireEvent.change(screen.getByLabelText("Opening 1"), { target: { value: "" } });
    server = { ...server, version: 5, status: "published", published_at: "2026-12-20T10:00:00Z", url: "https://x.com/a/status/1", parts: [{ ...server.parts[0]!, text: "Their final words" }] };
    await wait(900); await wait(50);
    expect(screen.queryByText(/while you were writing/)).toBeNull();
    await keep();
    expect(server).toMatchObject({ note: "my note", hooks: ["Old opening"], parts: [{ text: "Their final words" }] });
  });
  it("Undo while choosing stops where the other version began", async () => {
    server = makePost({ note: "old note" });
    await open();
    fireEvent.change(screen.getByLabelText("Private note"), { target: { value: "my note" } });
    await wait(900); await wait(50);
    type(0, "my words");
    server = { ...server, version: 9, note: "their note" };
    await wait(900); await wait(50);
    for (let i = 0; i < 3; i++) fireEvent.click(screen.getAllByRole("button", { name: "Undo" })[0]!);
    expect((screen.getByLabelText("Private note") as HTMLTextAreaElement).value).toBe("my note");
    await keep();
    expect(server.note).toBe("their note");
  });
  it("shows a changed title, note and openings of the other version", async () => {
    server = makePost({ title: "Old title", note: "old note" });
    await open();
    type(0, "my words");
    server = { ...server, version: 5, note: "their note", hooks: ["Their opening"] };
    await wait(900); await wait(50);
    fireEvent.click(screen.getByRole("button", { name: "See the other version" }));
    const sheet = within(document.querySelector("dialog")!);
    expect(sheet.getByText("their note")).toBeTruthy();
    expect(sheet.getByText("Their opening")).toBeTruthy();
    expect(sheet.queryByText("Old title")).toBeNull();
  });
  it("Undo after taking the other version, or after a change from elsewhere, leaves its note alone", async () => {
    await open();
    type(0, "my words");
    server = { ...server, version: 5, note: "their note" };
    await wait(900); await wait(50);
    fireEvent.click(screen.getByRole("button", { name: "See the other version" }));
    fireEvent.click(screen.getByRole("button", { name: "Use the other version", hidden: true }));
    fireEvent.click(screen.getAllByRole("button", { name: "Undo" })[0]!);
    await wait(900);
    expect(server).toMatchObject({ note: "their note", parts: [{ text: "my words" }] });
    server = { ...server, version: 20, note: "their second note" };
    await act(async () => { await qc.invalidateQueries(); });
    await wait(50);
    fireEvent.click(screen.getAllByRole("button", { name: "Undo" })[0]!);
    await wait(900);
    expect(server).toMatchObject({ note: "their second note", parts: [{ text: "Hello" }] });
  });
  it("asks again after edits and reloads until I choose", async () => {
    await open();
    down = true;
    type(0, "my words");
    await wait(900);
    cleanup();
    other(); down = false;
    for (const words of ["my words!", "my words!!"]) {
      await open();
      expect(screen.getByRole("button", { name: "Keep mine" })).toBeTruthy();
      type(0, words);
      await wait(1500);
      cleanup();
      expect(server.parts[0]!.text).toBe("their words");
    }
    await open();
    expect(boxes()[0]!.value).toBe("my words!!");
    fireEvent.click(screen.getByRole("button", { name: "Keep mine" }));
    await wait(50);
    expect(server.parts[0]!.text).toBe("my words!!");
    cleanup();
    await open();
    expect(screen.queryByRole("button", { name: "Keep mine" })).toBeNull();
  });
});

describe("Cmd+Z", () => {
  const undo = (el: Element) => { (el as HTMLElement).focus(); return fireEvent.keyDown(el, { key: "z", metaKey: true }); };
  it("leaves fields outside the draft to the browser", async () => {
    await open();
    type(0, "Second thoughts");
    await wait(900);
    for (const label of ["What should be better?", "Day", "Time"]) {
      expect(undo(screen.getByLabelText(label)), label).toBe(true);
      expect(boxes()[0]!.value).toBe("Second thoughts");
    }
  });
  it("undoes the post from its own fields and from buttons", async () => {
    await open();
    fireEvent.change(screen.getByLabelText("Title, only for you"), { target: { value: "Named" } });
    expect(undo(screen.getByLabelText("Title, only for you"))).toBe(false);
    expect((screen.getByLabelText("Title, only for you") as HTMLInputElement).value).toBe("");
    type(0, "Second thoughts");
    expect(undo(screen.getByRole("radio", { name: "Phone" }))).toBe(false);
    expect(boxes()[0]!.value).toBe("Hello");
  });
});

describe("a posted post", () => {
  it("gives its link room for a finger without moving anything", () => {
    const rule = /\.write-banner a \{([^}]*)\}/.exec(readFileSync("src/screens/write/write.css", "utf8"))?.[1] ?? "";
    expect(rule).toContain("min-height: var(--ctl)");
    expect(rule).toContain("margin-block: -10px"); // 44 less a 24px line, so the banner stays as tall as before
  });
  it("says when it really went out, and takes a correction", async () => {
    vi.setSystemTime(new Date("2026-12-23T06:00:00Z"));
    server = makePost({ status: "published", state: "posted", local_date: "2026-12-03", local_time: "09:00", scheduled_at: "2026-12-03T03:30:00Z", published_at: "2026-12-20T08:00:00Z", url: "https://x.com/alex/status/1" });
    await open();
    const card = screen.getByRole("region", { name: "Went out" });
    expect(card.textContent).toContain("13:30");
    expect(card.textContent).toContain("20 Dec");
    expect(document.querySelector(".write-lead")!.textContent).toContain("20 Dec, 13:30");
    fireEvent.click(within(card).getByRole("button", { name: "Correct the time or link" }));
    fireEvent.change(screen.getByLabelText("Day it went out"), { target: { value: "2026-12-21" } });
    fireEvent.change(screen.getByLabelText("Link of the X post"), { target: { value: "https://x.com/alex/status/2" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes", hidden: true }));
    await wait(50);
    expect(logged).toEqual([{ version: 1, url: "https://x.com/alex/status/2", published_at: "2026-12-21T08:00:00.000Z" }]);
    expect(screen.getByRole("region", { name: "Went out" }).textContent).toContain("21 Dec");
    expect(screen.queryByLabelText("Day it went out")).toBeNull();
  });
});

describe("thread editing", () => {
  it("adds with Cmd+Enter, merges with Backspace, and undo and redo cover both", async () => {
    await open();
    boxes()[0]!.focus();
    key("Enter", { metaKey: true });
    expect(boxes()).toHaveLength(2);
    expect(document.activeElement).toBe(boxes()[1]);
    type(1, "World");
    boxes()[1]!.setSelectionRange(0, 0);
    key("Backspace");
    expect(boxes().map((b) => b.value)).toEqual(["Hello\n\nWorld"]);
    key("z", { metaKey: true });
    expect(boxes().map((b) => b.value)).toEqual(["Hello", "World"]);
    key("z", { metaKey: true });
    expect(boxes().map((b) => b.value)).toEqual(["Hello", ""]);
    key("z", { metaKey: true, shiftKey: true });
    expect(boxes().map((b) => b.value)).toEqual(["Hello", "World"]);
    await wait(900);
    expect(patches.at(-1)!.map((p) => [p.role, p.text])).toEqual([["body", "Hello"], ["reply", "World"]]);
  });
  it("offers to split a long paste", async () => {
    await open();
    const long = "This is one sentence of the post. ".repeat(20).trim();
    fireEvent.paste(boxes()[0]!, { clipboardData: { files: [], getData: () => long } });
    type(0, long);
    fireEvent.click(screen.getByRole("button", { name: /Split into 3 posts/ }));
    expect(boxes().map((b) => b.value).join(" ")).toBe(long);
  });
});

describe("approve", () => {
  const block = (post: Post, s: "saved" | "saving" = "saved") => approveBlock(post, { draft: draftOf(post), status: s });
  const img = { asset_id: 1, alt_text: "", poster_asset_id: null, poster: null, asset: { id: 1, kind: "image" as const, url: "files/1", width: 1, height: 1, duration_s: null, description: "", ai_made: false } };
  it("says why not", () => {
    const body = (text: string, media = [] as Post["parts"][0]["media"]) => makePost({ parts: [{ role: "body", text, delay_min: 0, media }] });
    expect(block(body("ok"))).toBeNull();
    expect(block(body(""))).toBe("Write something first.");
    expect(block(body("a".repeat(281)))).toBe("Post 1 is over the limit.");
    expect(block(body("ok", [img]))).toBe("Add alt text to the picture in post 1.");
    expect(block(makePost({ state: "missed" }))).toContain("time has passed");
    const hard = makePost({ checks: { ok: false, findings: [{ rule: "r", severity: "hard", message: "Fill the gap", quote: "", part: null }] } });
    expect(block(hard)).toBe("Fill the gap");
    expect(block(hard, "saving")).toBeNull();
  });
  it("disables the button with the reason beside it", async () => {
    server = makePost({ parts: [{ role: "body", text: "", delay_min: 0, media: [] }] });
    await open();
    const b = screen.getByRole("button", { name: "Approve" }) as HTMLButtonElement;
    expect(b.disabled).toBe(true);
    expect(document.getElementById("write-blocked")!.textContent).toBe("Write something first.");
  });
});

describe("before you approve", () => {
  it("ticks what is ready and marks what is not", () => {
    const run = (more: Partial<Post>) => { const p = makePost(more); return ticks(p, draftOf(p).parts).map((t) => `${t.mark} ${t.text}`); };
    expect(run({ local_date: "2026-12-24", local_time: "09:30" })).toEqual(["yes Fits on X", "yes Has a day and a time"]);
    expect(run({ checks: { ok: false, findings: [{ rule: "placeholder", severity: "hard", message: "Fill in the gap", quote: "[NEED]", part: null }] } })).toContain("no The checks found 1 thing to fix");
    expect(run({ parts: [{ role: "body", text: "a".repeat(281), delay_min: 0, media: [] }] })).toEqual(["no Post 1 is over the limit", "warn No day and time yet"]);
  });
});

describe("how it looks", () => {
  it("puts the post in a phone at the time it goes out, or on a computer", async () => {
    server = makePost({ local_date: "2030-01-02", local_time: "09:30", scheduled_at: "2030-01-02T09:30:00Z" });
    await open();
    expect(screen.getByRole("group", { name: "X on a phone" }).textContent).toContain("09:30");
    fireEvent.click(screen.getByLabelText("Desktop"));
    expect(screen.getByRole("group", { name: "X on a computer" }).textContent).toContain("Hello");
    expect(screen.queryByRole("group", { name: "X on a phone" })).toBeNull();
    fireEvent.click(screen.getByLabelText("Phone"));
  });
});

describe("under the title", () => {
  it("says the state and also what is needed, but never the same thing twice", async () => {
    server = makePost({ state: "missed", needs: ["Its time passed. Pick a new time or skip it"], local_date: "2020-01-02", local_time: "09:30", scheduled_at: "2020-01-02T09:30:00Z" });
    await open();
    const head = document.querySelector(".write-lead")!;
    expect(head.textContent).toContain("Missed");
    expect(screen.getByRole("list", { name: "Needs you" }).textContent).toContain("Its time passed");
    cleanup();
    server = makePost({ state: "needs", needs: ["Approve it before its time"] });
    await open();
    expect(document.querySelector(".write-lead")!.textContent!.match(/Needs you/g)).toBeNull();
  });
});

describe("bold", () => {
  it("bolds the selected words, keeps them selected, and Undo brings the plain ones back", async () => {
    await open();
    boxes()[0]!.setSelectionRange(0, 5);
    fireEvent.click(screen.getByRole("button", { name: "Actions for Post 1" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Bold" }));
    await wait(10);
    expect(boxes()[0]!.value).toBe("𝗛𝗲𝗹𝗹𝗼");
    expect([boxes()[0]!.selectionStart, boxes()[0]!.selectionEnd]).toEqual([0, 10]);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(boxes()[0]!.value).toBe("Hello");
    await wait(1000);
  });
});
