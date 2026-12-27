import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { addDays } from "@/lib/time";
import { Toasts } from "@/ui";
import Campaigns from "./index";

const post = (id: number, date: string) => ({
  id, platform: "x", status: "draft", state: "draft", needs: [], title: `Post ${id}`, sequence_id: 1, local_date: date, local_time: "09:00", tz: "UTC",
  scheduled_at: `${date}T09:00:00Z`, published_at: null, note: "", version: 1, parts: [{ role: "body", text: "Hello", delay_min: 0, media: [] }],
});
const calls: [string, string, unknown][] = [];
function serve() {
  calls.length = 0;
  const all = [post(1, "2099-01-01"), post(2, "2099-01-03"), post(3, "2099-01-04")];
  vi.stubGlobal("fetch", async (url: string, init: { method?: string; body?: string } = {}) => {
    const path = url.replace("/api/p/acorn", ""), method = init.method ?? "GET";
    calls.push([method, path, init.body && JSON.parse(init.body)]);
    const body = path === "" ? { slug: "acorn", tz: "UTC", profiles: { linkedin: { name: "Alex", headline: "", avatar: "" }, x: { name: "Alex", handle: "alex", avatar: "" } } }
      : path === "/posts" ? all : path === "/sequences" ? [{ id: 1, name: "Spring", notes: "" }] : path === "/sequences/1/shift" ? [all[1], all[2]] : null;
    return new Response(JSON.stringify(body ?? { detail: "Not found" }), { status: body ? 200 : 404 });
  });
}
function show(at: string) {
  const router = createMemoryRouter([{ path: "/:slug/campaigns", element: <Campaigns /> }, { path: "/:slug/campaigns/:id", element: <Campaigns /> }], { initialEntries: [at] });
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Toasts><RouterProvider router={router} /></Toasts></QueryClientProvider>);
}

describe("campaign screen", () => {
  it("says templates are missing and still offers a blank campaign", async () => {
    serve(); show("/acorn/campaigns");
    fireEvent.click(await screen.findByRole("button", { name: /New campaign/ }));
    expect(await screen.findByText(/Templates aren't available yet/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Create campaign", hidden: true })).toBeTruthy();
  });
  it("says how many will move before changing a gap, then undoes with the opposite shift", async () => {
    serve(); show("/acorn/campaigns/1");
    fireEvent.click(await screen.findByRole("button", { name: /Gap before Post 2/ }));
    fireEvent.change(screen.getByRole("spinbutton", { hidden: true }), { target: { value: "5" } });
    expect(screen.getByText("2 posts will move 3 days later.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Move 2 posts", hidden: true }));
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(calls.filter((c) => c[1] === "/sequences/1/shift").map((c) => c[2])).toEqual([{ days: 3, from_post_id: 2 }, { days: -3, from_post_id: 2, only: [2, 3] }]));
  });
});

/** Keeps what the screen changes, with the server's rule that a new time takes back "handed over". */
function keeping() {
  calls.length = 0;
  let gone = false;
  let all = [1, 2].map((id) => ({ ...post(id, `2099-01-0${id * 2}`), status: "handed_over", state: "handed_over", approved_at: "a", handed_over_at: "h" }));
  const change = (id: number, more: object) => { all = all.map((p) => { if (p.id !== id) return p; const q = { ...p, ...more, version: p.version + 1 }; return { ...q, scheduled_at: `${q.local_date}T${q.local_time}:00Z` }; }); return all.find((p) => p.id === id)!; };
  vi.stubGlobal("fetch", async (url: string, init: { method?: string; body?: string } = {}) => {
    const path = url.replace("/api/p/acorn", ""), method = init.method ?? "GET", sent = init.body ? JSON.parse(init.body) : {};
    calls.push([method, path, sent]);
    const id = Number(/^\/posts\/(\d+)/.exec(path)?.[1]), json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
    if (method === "DELETE") { gone = true; return new Response(null, { status: 204 }); }
    if (path === "/sequences/1/restore") { gone = false; return json({ id: 1, name: "Spring", notes: "" }); }
    if (path === "/sequences/1/shift") return json(all.map((p) => change(p.id, { local_date: addDays(p.local_date, sent.days), status: "approved" })));
    if (path.endsWith("/hand-over")) return json(change(id, { status: "handed_over" }));
    if (method === "PATCH") return json(change(id, { ...sent.changes, status: "approved" }));
    return json(path === "" ? { slug: "acorn", tz: "UTC", profiles: { linkedin: { name: "Alex", headline: "", avatar: "" }, x: { name: "Alex", handle: "alex", avatar: "" } } }
      : path === "/posts" ? all.map((p) => ({ ...p, sequence_id: gone ? null : 1 })) : path === "/sequences" ? (gone ? [] : [{ id: 1, name: "Spring", notes: "" }]) : []);
  });
  return () => all.map((p) => [p.local_date, p.status]);
}

describe("Undo in a campaign", () => {
  const start = [["2099-01-02", "handed_over"], ["2099-01-04", "handed_over"]];
  it("of a shift hands the posts over again", async () => {
    const now = keeping(); show("/acorn/campaigns/1");
    fireEvent.click(await screen.findByRole("button", { name: "Campaign actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Move every post…" }));
    fireEvent.click(screen.getByRole("button", { name: "Move 2 posts", hidden: true }));
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(now()).toEqual(start));
  });
  it("of a swap hands both over again", async () => {
    const now = keeping(); show("/acorn/campaigns/1");
    fireEvent.click(await screen.findByRole("button", { name: "Move later: Post 1" }));
    const undo = await screen.findByRole("button", { name: "Undo" });
    expect(now()).toEqual([["2099-01-04", "approved"], ["2099-01-02", "approved"]]);
    fireEvent.click(undo);
    await waitFor(() => expect(now()).toEqual(start));
  });
  it("of deleting it brings the campaign back", async () => {
    keeping(); show("/acorn/campaigns/1");
    fireEvent.click(await screen.findByRole("button", { name: "Campaign actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete campaign" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete campaign", hidden: true }));
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    expect(await screen.findByRole("button", { name: "Move later: Post 1" })).toBeTruthy();
    expect(calls).toContainEqual(["POST", "/sequences/1/restore", {}]);
  });
});
