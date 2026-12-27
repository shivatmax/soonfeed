import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Post } from "@/lib/types";
import { Toasts } from "@/ui";
import { KitSteps } from "./GoLive";
import { NumbersList } from "./Numbers";
import { headline, type Kit, mediansLine, needsYou, next48 } from "./logic";

const NOW = Date.parse("2030-03-05T08:00:00Z"), H = 3_600_000;
let n = 0;
const post = (over: Partial<Post> & { in?: number }): Post => {
  const { in: hours, ...rest } = over;
  return { id: ++n, platform: "x", status: "approved", state: "planned", needs: [], title: "Demo", option_group: null, version: 1, scheduled_at: hours === undefined ? null : new Date(NOW + hours * H).toISOString(), ...rest } as Post;
};

describe("headline", () => {
  it("says to post what is due soon, before anything else", () => {
    const due = post({ in: 0.25 });
    const got = headline([post({ state: "needs", status: "draft", in: 3, needs: ["Approve it before its time"] }), due], NOW, "UTC");
    expect(got).toMatchObject({ text: "Post “Demo” on X at 08:15.", act: "kit" });
    expect(got.post).toBe(due);
  });
  it("then what needs approving, then missed, then options", () => {
    const soon = post({ state: "needs", status: "draft", in: 3, needs: ["Approve it before its time"] });
    const missed = post({ state: "missed", in: -30, title: "Old" });
    expect(headline([missed, post({ in: 5 }), soon], NOW, "UTC").text).toBe("Approve “Demo” before 11:00.");
    expect(headline([missed], NOW, "UTC")).toMatchObject({ text: "“Old” missed its time.", act: "time" });
    expect(headline([post({ state: "idea", status: "idea", option_group: "g", title: "Teaser" })], NOW, "UTC")).toMatchObject({ text: "Pick an option for “Teaser”.", act: "pick" });
  });
  it("puts the earlier of a planned post and an unapproved one first", () => {
    const draft = post({ state: "needs", status: "draft", in: 47, needs: ["Approve it before its time"] }), planned = post({ in: 10 });
    expect(headline([draft, planned], NOW, "UTC").post).toBe(planned);
  });
  it("asks for the link of a handed over post that should be out", () => {
    expect(headline([post({ state: "needs", status: "handed_over", in: -2, needs: ["Check it went live on X, then paste the link"] })], NOW, "UTC")).toMatchObject({ act: "link" });
  });
  it("says nothing is due and when the next one is", () => {
    expect(headline([post({ state: "handed_over", status: "handed_over", in: 49 })], NOW, "UTC")).toMatchObject({ text: "Nothing due. Next post Thursday 09:00.", act: "none" });
    expect(headline([], NOW, "UTC").text).toBe("Nothing due. Nothing is planned yet.");
  });
});

it("lists one row per option group and only coming posts in 48 hours", () => {
  const ideas = [1, 2, 3].map(() => post({ state: "idea", status: "idea", option_group: "g" }));
  expect(needsYou(ideas)).toHaveLength(1);
  const dated = { ...post({ state: "idea", status: "idea", option_group: "d", in: 3 }), local_date: "2030-03-05" };
  expect(needsYou([dated])).toEqual([]); // an option for a day asks for nothing
  expect(headline([dated], NOW, "UTC").act).toBe("none");
  expect(next48([dated], NOW)).toEqual([]);
  const held = { ...dated, needs: ["You handed an earlier version to LinkedIn: take it out of its scheduler"], handed_over_at: new Date(NOW).toISOString() };
  expect(needsYou([held], NOW).map((n) => n.reason)).toEqual(held.needs);
  expect(headline([held], NOW, "UTC")).toMatchObject({ act: "open", text: expect.stringMatching(/^Take .* out of X's scheduler\.$/) });
  const soon = post({ in: 2 });
  expect(next48([post({ in: 50 }), post({ in: -1 }), soon, post({ in: 3, status: "published", state: "posted" })], NOW)).toEqual([soon]);
});

it("gives medians with their n", () => {
  expect(mediansLine({ linkedin: { impressions: 1104, n: 14 }, x: { impressions: 310, n: 1 } })).toBe("The middle post got: LinkedIn 1,104 impressions, from 14 posts; X 310 impressions, from 1 post.");
  expect(mediansLine({ linkedin: { impressions: null, n: 0 }, x: { impressions: null, n: 0 } })).toBe("No impressions logged yet.");
});

describe("kit ticks", () => {
  let kit: Kit;
  const writeText = vi.fn(async () => {});
  beforeEach(() => {
    sessionStorage.clear();
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    kit = { post_id: 1, version: 1, mode: "scheduler", why: "", blocked: "", scheduled_at: null, tz: "UTC", steps: [
      { id: "copy-0", title: "Copy the words", detail: "d", action: "copy", value: "hello", when: "now" },
      { id: "open", title: "Open X", detail: "d", action: "open", value: "https://x.com/intent/tweet?text=hello", when: "now" }] };
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(kit), { status: 200, headers: { "Content-Type": "application/json" } })));
  });
  afterEach(() => vi.unstubAllGlobals());
  const show = (version = 1) => render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Toasts>
      <MemoryRouter initialEntries={["/acorn"]}><Routes><Route path="/:slug" element={<KitSteps post={post({ version })} />} /></Routes></MemoryRouter>
    </Toasts></QueryClientProvider>,
  );
  const box = (name: string) => screen.getByRole("checkbox", { name: `Done: ${name}` }) as HTMLInputElement;

  it("ticks a copy, keeps it after closing, and unticks when the words change", async () => {
    n = 0;
    let view = show();
    fireEvent.click(await screen.findByRole("button", { name: "Copy" }));
    await waitFor(() => expect(box("Copy the words").checked).toBe(true));
    expect(writeText).toHaveBeenCalledWith("hello");
    expect(box("Open X").checked).toBe(false);
    view.unmount(); n = 0;
    view = show();
    expect((await screen.findByRole("checkbox", { name: "Done: Copy the words" }) as HTMLInputElement).checked).toBe(true);
    view.unmount(); n = 0;
    kit.steps[0]!.value = "hello again";
    show(2);
    expect((await screen.findByRole("checkbox", { name: "Done: Copy the words" }) as HTMLInputElement).checked).toBe(false);
  });

  it("says to restart when the server does not know the kit yet", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ detail: "Not found" }), { status: 404 })));
    show();
    expect((await screen.findByRole("alert")).textContent).toContain("Restart Soonfeed");
  });
});

describe("numbers to add", () => {
  const list = (...ids: number[]) => (
    <QueryClientProvider client={new QueryClient()}><Toasts><MemoryRouter initialEntries={["/acorn"]}><Routes>
      <Route path="/:slug" element={<NumbersList due={ids.map((id) => ({ post: { ...post({}), id, title: `Post ${id}` }, due: { post_id: id, checkpoint: "24h" as const, due_at: "" } }))} />} />
    </Routes></MemoryRouter></Toasts></QueryClientProvider>
  );
  it("lets you reach every post, and keeps what you typed when newer posts become due", () => {
    const view = render(list(1, 2, 3, 4));
    expect(screen.queryByText("Post 4")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show all 4" }));
    expect(screen.getByText("Post 4")).toBeTruthy();
    view.unmount();

    const typing = render(list(1));
    const row = screen.getByText("Post 1").closest("details")!;
    row.open = true; fireEvent(row, new Event("toggle"));
    fireEvent.change(screen.getByLabelText("Impressions"), { target: { value: "120" } });
    typing.rerender(list(7, 6, 5, 1));
    expect(screen.getByText("Post 1").closest("li")!.querySelector("input")!.value).toBe("120");
  });
});
