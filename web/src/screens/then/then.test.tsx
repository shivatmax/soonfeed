import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keys } from "@/lib/data";
import { Toasts } from "@/ui";
import { post } from "./fixtures";
import Then from "./index";
import { setDrafts, setLiveAt, setView } from "./live";

const MIN = 60_000, HOUR = 60 * MIN;
const base = Math.floor(Date.now() / (5 * MIN)) * 5 * MIN;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 16) + "Z";
const posts = [post(1, "linkedin", { at: iso(base - 2 * HOUR) }), post(2, "x", { at: iso(base + 2 * HOUR) }), post(3, "x", { status: "draft", state: "draft", at: iso(base + 3 * HOUR) })];

const moved = vi.fn();
function open() {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false, refetchInterval: false } } });
  client.setQueryData(keys.posts("demo"), posts);
  client.setQueryData(keys.project("demo"), { slug: "demo", name: "Demo", tz: "UTC", profiles: { linkedin: { name: "Alex" }, x: { name: "Alex", handle: "alex" } } });
  const router = createMemoryRouter([{ path: "/:slug/then", element: <Then /> }, { path: "/:slug/today", element: null }], { initialEntries: [`/demo/then?at=${iso(base)}`] });
  router.subscribe((s) => { if (s.location.search !== `?at=${iso(base)}`) moved(s.location.search); });
  render(<QueryClientProvider client={client}><Toasts><RouterProvider router={router} /></Toasts></QueryClientProvider>);
  // plain selectors: role queries walk the whole feed and time out on a busy machine
  const slider = () => document.querySelector("[role=slider]")!;
  return { router, slider, now: () => Number(slider().getAttribute("aria-valuenow")) * MIN };
}

describe("Then", { timeout: 30_000 }, () => {
  beforeEach(() => { vi.useFakeTimers(); moved.mockClear(); });
  afterEach(() => { vi.useRealTimers(); setDrafts(false); setLiveAt(null); setView({ device: null, look: null }); localStorage.removeItem("soonfeed.theme"); });
  const press = async (el: Element | Window, key: string, shiftKey = false) => { await act(async () => { fireEvent.keyDown(el, { key, shiftKey }); }); };

  it("saves the coming days as a page, drafts only when ticked", async () => {
    open();
    await act(async () => { fireEvent.click(screen.getByText("Options")); });
    await act(async () => { fireEvent.click(screen.getByText("Save as a page to share")); });
    const link = () => screen.getByText("Save the page").getAttribute("href");
    expect(link()).toBe("/api/p/demo/share.html?days=14&drafts=false");
    await act(async () => { fireEvent.click(screen.getByLabelText("Also drafts you have not approved")); });
    expect(link()).toBe("/api/p/demo/share.html?days=14&drafts=true");
    await act(async () => { fireEvent.click(screen.getByLabelText("Close")); vi.advanceTimersByTime(20); });
    expect(document.activeElement?.textContent).toBe("Options");
  });
  it("shows two phones side by side, or one computer with a choice of site", async () => {
    open();
    const places = () => [...document.querySelectorAll("[role=group]")].map((e) => e.getAttribute("aria-label")).filter((l) => / on a /.test(l!));
    expect(places()).toEqual(["LinkedIn on a phone", "X on a phone"]);
    await act(async () => { fireEvent.click(screen.getByLabelText("Desktop")); });
    expect(places()).toEqual(["LinkedIn on a computer"]);
    await act(async () => { fireEvent.click(screen.getByLabelText(/^X \d/)); });
    expect(places()).toEqual(["X on a computer"]);
    await act(async () => { fireEvent.click(screen.getByLabelText("Phone")); });
    expect(places()).toHaveLength(2);
  });
  it("wears the app's look until another one is picked", async () => {
    localStorage.setItem("soonfeed.theme", "dark");
    open();
    const looks = () => [...new Set([...document.querySelectorAll(".pf, .pv-card")].map((e) => e.getAttribute("data-theme")))];
    expect(looks()).toEqual(["dark"]);
    await act(async () => { setView({ look: "light" }); });
    expect(looks()).toEqual(["light"]);
  });
  it("moves by keys and by posts, and the feeds follow", async () => {
    const t = open();
    expect(screen.queryByLabelText("Open in Write: Post 2")).toBeNull();
    await press(t.slider(), "ArrowRight");
    expect(t.now()).toBe(base + 15 * MIN);
    await press(t.slider(), "PageDown");
    expect(t.now()).toBe(base + 2 * HOUR);
    expect(screen.getByLabelText("Open in Write: Post 2")).toBeTruthy();
    await press(window, "[");
    expect(t.now()).toBe(base - 2 * HOUR);
    await press(t.slider(), "ArrowRight", true);
    expect(t.now()).toBe(base + 22 * HOUR);
    await press(window, "Escape");
    expect(t.router.state.location.pathname).toBe("/demo/today");
  });
  it("writes the address a few times, not on every step, and ends on the last moment", async () => {
    const t = open();
    for (let i = 0; i < 20; i++) await press(t.slider(), "ArrowRight");
    expect(t.now()).toBe(base + 300 * MIN);
    expect(moved).toHaveBeenCalledTimes(1);
    await act(async () => { vi.advanceTimersByTime(1000); });
    expect(moved).toHaveBeenCalledTimes(2);
    expect(new URLSearchParams(t.router.state.location.search).get("at")).toBe(iso(base + 300 * MIN));
    expect(t.now()).toBe(base + 300 * MIN);
  });
  it("lets another address change win over a waiting write", async () => {
    const t = open();
    await press(t.slider(), "ArrowRight");
    await press(t.slider(), "ArrowRight");
    await act(async () => { await t.router.navigate(`/demo/then?at=${iso(base - HOUR)}`, { replace: true }); });
    await act(async () => { vi.advanceTimersByTime(1000); });
    expect(t.now()).toBe(base - HOUR);
    expect(new URLSearchParams(t.router.state.location.search).get("at")).toBe(iso(base - HOUR));
  });
  it("shows drafts only when asked, marked outside the post", async () => {
    const t = open();
    await press(t.slider(), "End");
    expect(screen.queryByLabelText("Open in Write: Post 3")).toBeNull();
    await act(async () => { fireEvent.click(screen.getByLabelText("Include drafts")); });
    expect(screen.getByLabelText("Open in Write: Post 3")).toBeTruthy();
    expect(screen.getByText("Draft", { selector: "b" })).toBeTruthy();
  });
  it("plays from post to post and stops on any input", async () => {
    const t = open();
    await act(async () => { setDrafts(true); });
    await act(async () => { fireEvent.click(screen.getByLabelText("Play through posts")); });
    expect(t.now()).toBe(base + 2 * HOUR);
    await act(async () => { vi.advanceTimersByTime(1700); });
    expect(t.now()).toBe(base + 3 * HOUR);
    await press(window, "a");
    expect(screen.getByLabelText("Play through posts")).toBeTruthy();
  });
});
