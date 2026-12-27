import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { localDate } from "@/lib/time";
import type { AssetRef, Post } from "@/lib/types";
import { Toasts } from "@/ui";
import { post as sample } from "../calendar/fixtures";
import Drafts from "./index";
import { makeDesk } from "./useDesk";

afterEach(() => vi.unstubAllGlobals());

const loose = { local_date: null, local_time: null, tz: "UTC" };
const post = (id: number, title: string, more: Partial<Post> = {}) => sample({ id, title, tz: "UTC", local_date: "2099-01-05", local_time: "09:00", parts: [{ role: "body", text: `${title}. More words.`, delay_min: 0, media: [] }], ...more });
const option = { status: "idea", state: "idea" } as const;
const clip = (id: number): Post["parts"] => {
  const asset = (n: number, kind: AssetRef["kind"]): AssetRef => ({ id: n, kind, url: `files/${n}`, width: 1080, height: 1350, duration_s: 9, description: "", ai_made: false });
  return [{ role: "body", text: "Clip", delay_min: 0, media: [{ asset_id: id, alt_text: "", poster_asset_id: id + 1, asset: asset(id, "video"), poster: asset(id + 1, "image") }] }];
};

/** A small server with the rules this screen leans on. */
function serve(start: Post[]) {
  let all = start;
  const calls: [string, string, any][] = []; // eslint-disable-line @typescript-eslint/no-explicit-any
  const answer = { refuse: {} as Record<string, [number, string]>, asides: [] as number[] };
  const change = (id: number, more: Partial<Post>) => {
    all = all.map((p) => { if (p.id !== id) return p; const q = { ...p, ...more, version: p.version + 1 }; return { ...q, state: q.status === "approved" ? "planned" : q.status as Post["state"], scheduled_at: q.local_date ? `${q.local_date}T${q.local_time}:00Z` : null }; });
    return all.find((p) => p.id === id)!;
  };
  vi.stubGlobal("fetch", async (url: string, init: { method?: string; body?: string } = {}) => {
    const path = url.replace("/api/p/acorn", ""), method = init.method ?? "GET", sent = init.body ? JSON.parse(init.body) : undefined;
    const say = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (method !== "GET") calls.push([method, path, sent]);
    const no = answer.refuse[path];
    if (no) return say({ detail: no[1] }, no[0]);
    if (path === "") return say({ slug: "acorn", tz: "UTC", name: "Acorn" });
    if (path === "/posts" && method === "GET") return say(all);
    if (path === "/posts/changes") return say(sent.posts.map((c: { id: number; changes: Partial<Post> }) => change(c.id, c.changes)));
    if (path === "/posts/choose") return say([
      ...sent.chosen.map((c: { id: number; local_time?: string }) => change(c.id, { status: "draft", local_date: sent.local_date, local_time: c.local_time ?? sent.local_time, tz: "UTC" })),
      ...sent.replace.map((c: { id: number }) => change(c.id, { status: "idea" })), ...answer.asides.map((id) => change(id, { status: "skipped" }))]);
    const id = Number(/^\/posts\/(\d+)/.exec(path)?.[1]);
    if (path.endsWith("/approve")) return say(change(id, { status: "approved" }));
    if (path.endsWith("/unapprove")) return say(change(id, { status: "draft" }));
    if (method === "PATCH") return say(change(id, sent.changes));
    return say({ detail: "Not found" }, 404);
  });
  return { calls, answer, now: (id: number) => { const p = all.find((x) => x.id === id)!; return [p.status, p.local_date, p.local_time]; } };
}
function show(at = "/acorn/drafts") {
  const router = createMemoryRouter([{ path: "/:slug/drafts", element: <Drafts /> }, { path: "/:slug/write/:id", element: <p>Write</p> }], { initialEntries: [at] });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><Toasts><RouterProvider router={router} /></Toasts></QueryClientProvider>);
  return Object.assign(router, { client });
}
const button = (name: string | RegExp) => screen.findByRole("button", { name, hidden: true });
const press = async (name: string | RegExp) => fireEvent.click(await button(name));

it("swaps an option in with one press, each site at its own time, and Undo puts everything back", async () => {
  const s = serve([post(1, "Folders", { idea_id: 1 }), post(2, "Folders", { idea_id: 1, platform: "x", local_time: "10:30" }), post(3, "Search", { ...option, idea_id: 2, local_time: "07:00" }), post(4, "Search", { ...option, idea_id: 2, platform: "x", local_time: "07:00" })]);
  show();
  await press("Use this instead: Search");
  const undo = await button("Undo");
  expect(s.calls[0]).toEqual(["POST", "/posts/choose", { chosen: [{ id: 3, version: 1, local_time: "09:00" }, { id: 4, version: 1, local_time: "10:30" }], local_date: "2099-01-05", local_time: "09:00", replace: [{ id: 1, version: 1 }, { id: 2, version: 1 }] }]);
  expect([1, 2, 3, 4].map(s.now)).toEqual([["idea", "2099-01-05", "09:00"], ["idea", "2099-01-05", "10:30"], ["draft", "2099-01-05", "09:00"], ["draft", "2099-01-05", "10:30"]]);
  expect(await button("Use this instead: Folders")).toBeTruthy();
  fireEvent.click(undo);
  await screen.findByText("Back as it was");
  expect([1, 2, 3, 4].map(s.now)).toEqual([["draft", "2099-01-05", "09:00"], ["draft", "2099-01-05", "10:30"], ["idea", "2099-01-05", "07:00"], ["idea", "2099-01-05", "07:00"]]);
});

it("a site the option is not for keeps its post, and other wordings that stepped aside are named", async () => {
  const s = serve([post(1, "Folders", { idea_id: 1 }), post(2, "Folders", { idea_id: 1, platform: "x" }), post(3, "Search", option)]);
  show();
  await press("Use this instead: Search");
  expect(await screen.findByText(/^Swapped\. “Search” is on .*, 09:00\. X keeps its post$/)).toBeTruthy();
  expect([s.now(1)[0], s.now(2)[0], s.now(3)[0]]).toEqual(["idea", "draft", "draft"]);
  cleanup();
  const again = serve([post(5, "A", { ...option, ...loose, option_group: "g", label: "A" }), post(6, "B", { ...option, ...loose, option_group: "g", label: "B" })]);
  again.answer.asides = [6];
  show();
  await press("Choose a day: A");
  await press("Use this day");
  expect(await screen.findByText(/The other wordings are set aside$/)).toBeTruthy();
  expect(s.calls).toHaveLength(1);
});

it("asks before it swaps an approved post", async () => {
  const s = serve([post(1, "Folders", { status: "approved", state: "planned" }), post(2, "Search", option)]);
  show();
  await press("Use this instead: Search");
  expect(await screen.findByText(/The post on this day is approved. Swapping takes its approval away/)).toBeTruthy();
  expect(s.calls).toEqual([]);
  await press("Swap them");
  await button("Undo");
  expect([s.now(1)[0], s.now(2)[0]]).toEqual(["idea", "draft"]);
  await waitFor(() => expect(screen.queryByText(/Swapping takes/)).toBeNull());
});

it("asks which post to replace when a site has two that day, and leaves a handed over one alone", async () => {
  const s = serve([post(1, "Folders"), post(2, "Keys", { status: "handed_over", state: "handed_over" }), post(3, "Search", option)]);
  show();
  await press("Use this instead: Search");
  expect((await button("“Keys”") as HTMLButtonElement).disabled).toBe(true);
  await press("“Folders”");
  await button("Undo");
  expect(s.calls[0]![2].replace).toEqual([{ id: 1, version: 1 }]);
});

it("a story on both sites replaces what each site had, and nothing is taken from a site it is not for", async () => {
  let s = serve([post(1, "Folders"), post(2, "Keys", { platform: "x" }), post(3, "Search", { ...option, idea_id: 2 }), post(4, "Search", { ...option, idea_id: 2, platform: "x" })]);
  show();
  await press("Use this instead: Search");
  await button("Undo");
  expect([1, 2, 3, 4].map((id) => s.now(id)[0])).toEqual(["idea", "idea", "draft", "draft"]);
  cleanup();
  s = serve([post(1, "Folders"), post(3, "Search", { ...option, platform: "x" })]);
  show();
  await press("Use this: Search");
  await button("Undo");
  expect([s.now(1)[0], s.now(3)[0]]).toEqual(["draft", "draft"]);
});

it("a post that is out or handed over keeps its place, on its own site only", async () => {
  const day = localDate(Date.now(), "UTC"), at = `${day}T00:00:00Z`;
  serve([post(1, "Folders", { local_date: day, status: "published", state: "posted", published_at: at }), post(2, "Search", { ...option, local_date: day, local_time: "23:59" })]);
  show();
  expect(await screen.findByText("LinkedIn already has its post for this day.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /^Use this/ })).toBeNull();
  cleanup();
  serve([post(1, "Folders", { idea_id: 1, status: "handed_over", state: "handed_over" }), post(2, "Folders", { idea_id: 1, platform: "x" }), post(3, "Search", option), post(4, "Keys", { ...option, platform: "x" })]);
  show();
  expect(await button("Use this instead: Keys")).toBeTruthy();
  expect(screen.getByText(/The LinkedIn post for this day is already handed over/)).toBeTruthy();
});

it("an option's own day is taken too when it is typed in", async () => {
  const s = serve([post(1, "Folders"), post(2, "Search", option)]);
  show();
  await press("More for Search");
  fireEvent.click(screen.getByRole("menuitem", { name: "Choose another day" }));
  fireEvent.change(screen.getByLabelText("Day"), { target: { value: "2099-01-05" } });
  await press("Use this day");
  expect(await button("Put it in place of “Folders”")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Save it as an option for that day", hidden: true })).toBeNull();
  expect(s.calls).toEqual([]);
});

it("a day with options and no post says to choose one, at the option's own time", async () => {
  const s = serve([post(3, "Search", { ...option, local_time: "07:00" })]);
  show();
  expect(await screen.findByRole("heading", { name: "Choose one for this day" })).toBeTruthy();
  await press("Use this: Search");
  await button("Undo");
  expect(s.calls[0]![2]).toMatchObject({ local_date: "2099-01-05", local_time: "07:00", replace: [] });
});

it("a day that is taken gives three ways: in its place, both, or as an option", async () => {
  const start = () => [post(1, "Folders"), post(2, "Search", { ...option, ...loose })];
  const open = async () => { const s = serve(start()); show(); await press("Choose a day: Search"); await press(/^Mon,? 5 Jan, ?09:00 ?Folders/); return s; };
  let s = await open();
  await press("Put it in place of “Folders”");
  await button("Undo");
  expect([s.now(1), s.now(2)]).toEqual([["idea", "2099-01-05", "09:00"], ["draft", "2099-01-05", "09:00"]]);
  cleanup();
  s = await open();
  await press("Keep both");
  await button("Undo");
  expect([s.now(1)[0], s.now(2).slice(0, 2)]).toEqual(["draft", ["draft", "2099-01-05"]]);
  cleanup();
  s = await open();
  await press("Save it as an option for that day");
  fireEvent.click(await button("Undo"));
  await screen.findByText("Back as it was");
  expect(s.calls.map((c) => c[2].posts[0].changes.status)).toEqual(["idea", undefined]);
  expect(s.now(2)).toEqual(["idea", null, null]);
});

it("a free day takes the draft at the chosen time, and a refusal stays in the sheet", async () => {
  const s = serve([post(2, "Search", { ...option, ...loose })]);
  s.answer.refuse["/posts/choose"] = [400, "that time has already passed"];
  show();
  await press("Choose a day: Search");
  fireEvent.change(screen.getByLabelText("Day"), { target: { value: "2099-02-01" } });
  fireEvent.change(screen.getByLabelText("Time"), { target: { value: "18:15" } });
  await press("Use this day");
  expect((await screen.findByRole("alert", { hidden: true })).textContent).toContain("already passed");
  s.answer.refuse = {};
  await press("Use this day");
  await button("Undo");
  expect(s.now(2)).toEqual(["draft", "2099-02-01", "18:15"]);
});

it("approves every draft of a story and says which one could not be, with the way to fix it", async () => {
  const s = serve([post(1, "Folders", { idea_id: 1 }), post(2, "Folders", { idea_id: 1, platform: "x" })]);
  s.answer.refuse["/posts/2/approve"] = [400, "Fix this first: too long"];
  show();
  await press("Approve: Folders");
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("X is not approved. Fix this first: too long");
  expect(within(alert).getByRole("link", { name: "Fix it in Write" }).getAttribute("href")).toBe("/acorn/write/2");
  expect([s.now(1)[0], s.now(2)[0]]).toEqual(["approved", "draft"]);
  s.answer.refuse = {};
  await press("Approve: Folders");
  await press("Take back: Folders");
  await waitFor(() => expect([s.now(1)[0], s.now(2)[0]]).toEqual(["draft", "draft"]));
});

it("moves the whole story at once, or not at all", async () => {
  const s = serve([post(1, "Folders", { idea_id: 1 }), post(2, "Folders", { idea_id: 1, platform: "x", local_time: "10:30" })]);
  show();
  await press("Move: Folders");
  fireEvent.change(screen.getByLabelText("Day"), { target: { value: "2099-01-07" } });
  s.answer.refuse["/posts/changes"] = [400, "No"];
  await press("Move");
  expect((await screen.findByRole("alert", { hidden: true })).textContent).toBe("No");
  expect(s.now(1)).toEqual(["draft", "2099-01-05", "09:00"]);
  s.answer.refuse = {};
  await press("Move");
  await button("Undo");
  expect([s.now(1), s.now(2)]).toEqual([["draft", "2099-01-07", "09:00"], ["draft", "2099-01-07", "10:30"]]);
});

it("takes a post off its day, or back to all drafts", async () => {
  const s = serve([post(1, "Folders")]);
  show();
  await press("More for Folders");
  fireEvent.click(screen.getByRole("menuitem", { name: "Take it off this day" }));
  expect(await screen.findByRole("heading", { name: "Choose one for this day" })).toBeTruthy();
  expect(s.now(1)).toEqual(["idea", "2099-01-05", "09:00"]);
  await press("More for Folders");
  fireEvent.click(screen.getByRole("menuitem", { name: "Back to drafts" }));
  expect(await screen.findByRole("heading", { name: "More drafts (1)" })).toBeTruthy();
  expect(s.now(1)).toEqual(["idea", null, null]);
});

it("filters the drafts, and the address keeps the filter", async () => {
  serve([post(1, "Clip", { ...loose, parts: clip(5) }), post(2, "Search", { ...loose, platform: "x" })]);
  const router = show();
  const names = () => screen.queryAllByRole("button", { name: /^Choose a day/ }).map((b) => b.getAttribute("aria-label"));
  await screen.findByRole("heading", { name: "More drafts (2)" });
  expect(names()).toEqual(["Choose a day: Search", "Choose a day: Clip"]);
  fireEvent.click(screen.getByRole("radio", { name: "Video" }));
  expect(names()).toEqual(["Choose a day: Clip"]);
  expect(router.state.location.search).toBe("?kind=video");
  fireEvent.click(screen.getByRole("radio", { name: "X" }));
  expect(names()).toEqual([]);
  fireEvent.click(screen.getByRole("button", { name: "Show all of them" }));
  expect(names()).toHaveLength(2);
});

it("plays a video on its card, and starting one stops the others", async () => {
  const pause = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {}), play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  serve([post(1, "Folders", { parts: clip(5) }), post(2, "Clip", { ...loose, parts: clip(7) })]);
  show();
  await press("Play the video: Clip");
  const [big, small] = [...document.querySelectorAll("video")] as [HTMLVideoElement, HTMLVideoElement];
  expect([big.preload, big.controls, big.muted, big.getAttribute("poster")]).toEqual(["none", true, false, "/api/p/acorn/files/6"]);
  expect(small.controls).toBe(true);
  expect(play.mock.contexts).toEqual([small]); // within the press itself, or a browser may refuse the sound
  act(() => { fireEvent.play(small); });
  expect(pause.mock.contexts).toEqual([big]);
  pause.mockRestore();
  play.mockRestore();
});

it("sets a draft aside and brings it back without a day", async () => {
  const s = serve([post(1, "Folders", { status: "skipped", state: "skipped" }), post(2, "Search", loose)]);
  show();
  await press("Bring back: Folders");
  await waitFor(() => expect(s.now(1)).toEqual(["idea", null, null]));
  await press("More for Search");
  fireEvent.click(screen.getByRole("menuitem", { name: "Set aside" }));
  await waitFor(() => expect(s.now(2)[0]).toBe("skipped"));
});

it("shows the gap, one filled button, and says how to begin when there is nothing", async () => {
  serve([post(1, "Folders", { parts: [{ role: "body", text: "Out on [NEED: date]", delay_min: 0, media: [] }] }), post(2, "Search", { local_date: "2099-01-06" })]);
  show();
  expect(await screen.findByText("Fill in [NEED: date]")).toBeTruthy();
  expect(document.querySelectorAll(".btn.main")).toHaveLength(1);
  cleanup();
  serve([]);
  show();
  expect(await screen.findByRole("heading", { name: "No drafts yet" })).toBeTruthy();
});

it("a load that failed says so and can be tried again", async () => {
  const s = serve([post(1, "Folders")]);
  s.answer.refuse["/posts"] = [500, "The disk is full"];
  show();
  expect((await screen.findByRole("alert")).textContent).toContain("The disk is full");
  s.answer.refuse = {};
  await press("Try again");
  expect(await button("Approve: Folders")).toBeTruthy();
});

it("a long note stays short until it is asked for", async () => {
  const tall = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(500);
  serve([post(1, "Folders", { note: "Check the date.\n\nThen the picture." }), post(2, "Search", { ...loose, ...option, note: "Film it first." })]);
  show();
  await press("Show all of the note on Folders");
  expect(await button("Show less of the note on Folders")).toBeTruthy();
  expect(await button("Show all of the note on Search")).toBeTruthy();
  tall.mockRestore();
});

it("a time that was typed counts, also on the option's own day", async () => {
  const s = serve([post(1, "Folders"), post(2, "Search", option)]);
  show();
  await press("More for Search");
  fireEvent.click(screen.getByRole("menuitem", { name: "Choose another day" }));
  fireEvent.change(screen.getByLabelText("Day"), { target: { value: "2099-01-05" } });
  fireEvent.change(screen.getByLabelText("Time"), { target: { value: "15:00" } });
  await press("Use this day");
  await press("Keep both");
  await button("Undo");
  expect(s.now(2)).toEqual(["draft", "2099-01-05", "15:00"]);
});

it("names every post a swap takes off the day, and which one is approved", async () => {
  const s = serve([post(1, "Folders"), post(2, "Release", { platform: "x", status: "approved", state: "planned" }), post(3, "Search", { ...option, idea_id: 2 }), post(4, "Search", { ...option, idea_id: 2, platform: "x" })]);
  show();
  await press("Use this instead: Search");
  expect(await screen.findByText("“Release” is approved. Swapping takes its approval away. “Folders” and “Release” stay as options for the day.")).toBeTruthy();
  expect(s.calls).toEqual([]);
  cleanup();
  serve([post(1, "Folders"), post(2, "Release", { platform: "x", status: "approved", state: "planned" }), post(3, "Search", { ...option, ...loose, idea_id: 2 }), post(4, "Search", { ...option, ...loose, idea_id: 2, platform: "x" })]);
  show();
  await press("Choose a day: Search");
  fireEvent.change(screen.getByLabelText("Day"), { target: { value: "2099-01-05" } });
  await press("Use this day");
  expect(await button("Put it in place of “Folders” and “Release”")).toBeTruthy();
  expect(screen.getByText("“Release” is approved. Swapping takes its approval away. They stay as options.")).toBeTruthy();
});

it("a day whose post is out is not a free day", async () => {
  const day = localDate(Date.now(), "UTC");
  const s = serve([post(1, "Folders", { local_date: day, status: "published", state: "posted", published_at: `${day}T00:00:00Z` }), post(2, "Search", { ...option, ...loose })]);
  show();
  expect(await screen.findByText("Posted on LinkedIn: “Folders”")).toBeTruthy();
  await press("Choose a day: Search");
  fireEvent.change(screen.getByLabelText("Day"), { target: { value: day } });
  fireEvent.change(screen.getByLabelText("Time"), { target: { value: "23:59" } });
  await press("Use this day");
  expect((await screen.findAllByText("LinkedIn already has its post for this day.")).length).toBeGreaterThan(0);
  expect(s.calls).toEqual([]);
});

it("a change made elsewhere while a question is open is not written over", async () => {
  const s = serve([post(1, "Folders")]);
  const desk = makeDesk({ updateAll: async () => { throw new Error("must not be sent"); } } as never, () => {}, () => [post(1, "Folders", { version: 2 })], () => "UTC");
  const story = { key: "k", posts: [post(1, "Folders")], place: "plan" as const, day: "2099-01-05", title: "Folders" };
  await expect(desk.move(story, "2099-01-07", { 1: "09:00" })).rejects.toThrow("changed in the meantime");
  await expect(desk.off(story, true)).rejects.toThrow("changed in the meantime");
  expect(s.calls).toEqual([]);
});

it("moves only what was changed: a site whose time went by, or that has the post already, is left alone", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2099-01-05T15:10:00Z") });
  document.dispatchEvent(new Event("visibilitychange")); // the app's one clock reads the time again
  try {
    const s = serve([post(1, "Folders", { idea_id: 1, status: "handed_over", state: "handed_over" }), post(2, "Folders", { idea_id: 1, platform: "x", local_time: "18:00" })]);
    show();
    await press("Move: Folders");
    fireEvent.change(screen.getByLabelText("Time on X"), { target: { value: "14:00" } });
    expect(screen.getByText("14:00 has already passed")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Time on X"), { target: { value: "19:00" } });
    await press("Move");
    expect((await screen.findByText(/^Moved to/)).textContent).toBe("Moved to Mon 5 Jan, LinkedIn 09:00, X 19:00");
    expect(s.calls.map((c) => c[2].posts.map((p: { id: number }) => p.id))).toEqual([[2]]);
  } finally { vi.useRealTimers(); document.dispatchEvent(new Event("visibilitychange")); }
});

it("the time it names for a taken day is the time the post gets", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2099-01-05T15:10:00Z") });
  document.dispatchEvent(new Event("visibilitychange")); // the app's one clock reads the time again
  try {
    const s = serve([post(1, "Folders", { local_time: "18:00" }), post(2, "Search", { ...option, ...loose })]);
    show();
    await press("Choose a day: Search");
    await press(/^Mon,? 5 Jan, ?18:00 ?Folders/);
    expect(await screen.findByText((_, el) => el?.tagName === "SPAN" && el.textContent === "This one is planned for 15:30.")).toBeTruthy();
    await press("Keep both");
    await button("Undo");
    expect(s.now(2)).toEqual(["draft", "2099-01-05", "15:30"]);
  } finally { vi.useRealTimers(); document.dispatchEvent(new Event("visibilitychange")); }
});

it("Undo says so when it takes back a yes that was given after the change", async () => {
  const s = serve([post(1, "Search", option)]);
  show();
  await press("Use this: Search");
  const undo = await button("Undo");
  await press("Approve: Search");
  await waitFor(() => expect(s.now(1)[0]).toBe("approved"));
  await button("Take back: Search");
  fireEvent.click(undo);
  expect(await screen.findByText("Back as it was. Approve it again when you are ready.")).toBeTruthy();
});

it("an older Undo does not reach over a newer change", async () => {
  const s = serve([post(1, "Folders"), post(2, "Search", option), post(3, "Keys", option)]);
  show();
  await press("Use this instead: Search");
  const older = await button("Undo");
  await press("Use this instead: Keys");
  await waitFor(() => expect(s.now(3)[0]).toBe("draft"));
  fireEvent.click(older);
  expect(await screen.findByText(/^Something changed after that, so it can't be undone/)).toBeTruthy();
  expect([1, 2, 3].map((id) => s.now(id)[0])).toEqual(["idea", "idea", "draft"]);
});

it("Undo of a move keeps a yes given after it, and says nothing about approving again", async () => {
  const before = [post(1, "Search")], moved = [{ ...before[0]!, local_date: "2099-01-07", version: 2 }];
  let all: Post[] = before;
  const say = vi.fn(), updateAll = vi.fn(async (): Promise<Post[]> => (all = moved));
  const desk = makeDesk({ updateAll } as never, say, () => all, () => "UTC");
  await desk.move({ key: "1", title: "Search", posts: before, day: "2099-01-05" } as never, "2099-01-07", { 1: "09:00" });
  all = [{ ...moved[0]!, status: "approved", version: 3 }];
  updateAll.mockImplementation(async () => (all = [{ ...before[0]!, status: "approved", version: 4 }])); // a new day alone keeps the yes
  await say.mock.calls[0]![1].run();
  expect(say).toHaveBeenLastCalledWith("Back as it was");
});

it("Undo pressed after leaving Drafts does not write over a change made since", async () => {
  const s = serve([post(1, "Search", { ...option, ...loose }), post(2, "Folders")]), router = show();
  await press("Choose a day: Search");
  await press(/^(Put|Use|Add).*/);
  const undo = await button("Undo");
  await act(() => router.navigate("/acorn/write/1"));
  const newer = await (await fetch("/api/p/acorn/posts/1", { method: "PATCH", body: JSON.stringify({ changes: { local_date: "2099-03-01" } }) })).json() as Post;
  act(() => { router.client.setQueryData<Post[]>(["p", "acorn", "posts"], (all) => all?.map((p) => (p.id === 1 ? newer : p))); });
  fireEvent.click(undo);
  expect(await screen.findByText(/^Something changed after that, so it can't be undone/)).toBeTruthy();
  expect(s.now(1)[1]).toBe("2099-03-01");
});

it("an older Undo does not put a second post on a day that has a new one", async () => {
  const a = post(1, "Folders"), b = post(2, "Search", { ...option, ...loose });
  let all = [a, b];
  const say = vi.fn(), off = { ...a, status: "idea", state: "idea", version: 2 } as Post, updateAll = vi.fn(async () => { all = [off, b]; return [off]; });
  const desk = makeDesk({ updateAll } as never, say, () => all, () => "UTC");
  await desk.off({ key: "1", title: "Folders", posts: [a], day: "2099-01-05" } as never, true);
  all = [off, post(2, "Search", { version: 2 })];
  await expect(say.mock.calls[0]![1].run()).rejects.toThrow(/^Another post has that day now/);
  expect(updateAll).toHaveBeenCalledTimes(1);
  // two that shared the day before the change may share it again
  all = [a, post(2, "Search")];
  updateAll.mockImplementation(async () => { all = [off, post(2, "Search")]; return [off]; });
  await desk.off({ key: "1", title: "Folders", posts: [a], day: "2099-01-05" } as never, true);
  updateAll.mockImplementation(async () => [{ ...a, version: 3 }]);
  await say.mock.calls.at(-1)![1].run();
  expect(say).toHaveBeenLastCalledWith("Back as it was");
});
