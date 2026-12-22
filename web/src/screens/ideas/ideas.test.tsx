import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { Toasts } from "@/ui";
import EngineSettings from "./EngineSettings";
import Ideas from "./index";
import { splitWhy } from "./api";

const idea = { id: 1, title: "Two keys", body: "", status: "new", source_id: null, created: "", source: null };
const source = { id: 7, kind: "hn", site: "example.org", url: "https://example.org/a", title: "Notes outlive apps", author: "", excerpt: "", published_at: null, score: 12, comments: 2, topic: "", saved: false, dismissed: false, rank: 1, why: "Matches “notes”", talk: "" };
const engine = (ready: boolean) => ({ config: { engine: ready ? "claude" : "", model: "", base_url: "", key_env: "", keychain: false }, ready, reason: ready ? "" : "No writing engine is chosen yet.", key_found: false, file: "" });

function server(ready: boolean, jobs: object[] = []) {
  const calls: [string, string, unknown][] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    const path = url.replace("/api/p/acorn", ""), body = init.body ? JSON.parse(init.body as string) : undefined;
    calls.push([init.method ?? "GET", path, body]);
    const data = path === "" ? { topics: ["notes"] } : path === "/ideas" ? (init.method === "POST" ? { ...idea, id: 2, title: body.title } : [idea])
      : path.startsWith("/sources") ? [source] : path === "/engine" ? engine(ready) : path === "/engine/detect" ? [] : path === "/jobs" ? (init.method === "POST" ? { id: 1 } : jobs) : [];
    return new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
  }));
  return calls;
}
const show = (el: React.ReactNode) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Toasts><MemoryRouter initialEntries={["/acorn/ideas"]}><Routes><Route path="/:slug/ideas" element={el} /></Routes></MemoryRouter></Toasts></QueryClientProvider>,
);
afterEach(() => vi.unstubAllGlobals());

it("without an engine, explains calmly and offers the by-hand way", async () => {
  server(false);
  show(<Ideas />);
  expect(await screen.findByText(/you write the posts|write the posts yourself/i)).toBeTruthy();
  expect(await screen.findByRole("button", { name: "Write Two keys yourself" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Write 3 options" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Suggest ideas" })).toBeNull();
});

it("adds an idea and starts a write job for the chosen platforms", async () => {
  const calls = server(true), user = userEvent.setup();
  show(<Ideas />);
  await user.type(screen.getByLabelText("New idea"), "Offline search{Enter}");
  await waitFor(() => expect(calls).toContainEqual(["POST", "/ideas", { title: "Offline search", body: "", source_id: null }]));
  await user.click(await screen.findByRole("button", { name: "Write 3 options" }));
  await user.click(screen.getByRole("checkbox", { name: "LinkedIn", hidden: true }));
  await user.click(screen.getByRole("button", { name: "Write", hidden: true }));
  await waitFor(() => expect(calls).toContainEqual(["POST", "/jobs", { kind: "write", input: { idea_id: 1, platforms: ["x"], count: 3 } }]));
});

it("shows progress with a cancel, then links to the new options", async () => {
  const calls = server(true, [{ id: 4, kind: "write", status: "running", input: {}, progress: "Checking option A", result: {}, error: "" }]), user = userEvent.setup();
  show(<Ideas />);
  await screen.findByText("Checking option A");
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(calls.some(([m, p]) => m === "POST" && p === "/jobs/4/cancel")).toBe(true));
});

it("links each written option to the editor", async () => {
  server(true, [{ id: 4, kind: "write", status: "done", input: {}, progress: "", error: "", result: { posts: [{ id: 31, platform: "x", label: "A", angle: "loss", passed: true, recommended: true }] } }]);
  show(<Ideas />);
  expect((await screen.findByRole("link", { name: /Option A: loss/ })).getAttribute("href")).toBe("/acorn/write/31");
});

it("source links open safely", async () => {
  server(true);
  show(<Ideas />);
  const a = await screen.findByRole("link", { name: "Notes outlive apps" });
  expect([a.getAttribute("target"), a.getAttribute("rel")]).toEqual(["_blank", "noopener noreferrer"]);
});

it("engine settings send the variable's name, never a key field", async () => {
  const calls = server(false), user = userEvent.setup();
  show(<EngineSettings />);
  await user.click(await screen.findByRole("radio", { name: /Another service/ }));
  await user.click(screen.getByRole("button", { name: "OpenAI" }));
  await user.type(screen.getByLabelText("Model"), "m1");
  expect(document.querySelector("input[type=password]")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(calls).toContainEqual(["PUT", "/engine", { engine: "openai-compatible", model: "m1", base_url: "https://api.openai.com/v1", key_env: "OPENAI_API_KEY", keychain: false }]));
});

it("shows the test result after saving a new choice, and the test while it runs", async () => {
  let config = engine(false).config, finish = () => {};
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    const path = url.replace("/api/p/acorn", "");
    if (init.method === "PUT") config = JSON.parse(init.body as string);
    if (path === "/engine/test") await new Promise<void>((r) => { finish = r; });
    const data = path === "/engine/detect" ? [] : path === "/engine/test" ? { ok: false, message: "claude is not signed in" } : { ...engine(true), config };
    return new Response(JSON.stringify(data), { status: 200 });
  }));
  const user = userEvent.setup();
  show(<EngineSettings />);
  await user.click(await screen.findByRole("radio", { name: /Claude Code/ }));
  await user.click(screen.getByRole("button", { name: "Save and test" }));
  expect(await screen.findByRole("button", { name: /Testing/ })).toBeTruthy();
  await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/p/acorn/engine/test", expect.anything()));
  finish();
  expect(await screen.findByText(/claude is not signed in/)).toBeTruthy();
  await user.click(screen.getByRole("radio", { name: /Codex/ }));
  expect(screen.queryByText(/claude is not signed in/)).toBeNull();
});

it("shows a test result only beside the settings that were tested", async () => {
  let config = { ...engine(true).config, engine: "openai-compatible", model: "first", base_url: "https://example.com/v1" }, finish = () => {};
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    const path = url.replace("/api/p/acorn", "");
    if (init.method === "PUT") { config = JSON.parse(init.body as string); config.model = config.model.trim(); }
    if (path === "/engine/test") await new Promise<void>((r) => { finish = r; });
    return new Response(JSON.stringify(path === "/engine/detect" ? [] : path === "/engine/test" ? { ok: true, message: "Said hello." } : { ...engine(true), config }), { status: 200 });
  }));
  const user = userEvent.setup(), model = () => screen.getByLabelText("Model"), says = () => screen.queryByText(/Said hello/);
  const test = async () => {
    const n = vi.mocked(fetch).mock.calls.filter(([u]) => String(u).endsWith("/engine/test")).length;
    await user.click(screen.getByRole("button", { name: "Save and test" }));
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.filter(([u]) => String(u).endsWith("/engine/test"))).toHaveLength(n + 1));
  };
  const answer = async () => { finish(); await screen.findByRole("button", { name: "Save and test" }); };
  show(<EngineSettings />);
  await screen.findByLabelText("Model");
  await test();
  await user.type(model(), "-other");
  await answer();
  expect(says()).toBeNull();
  await user.clear(model());
  await user.type(model(), "first ");
  await test();
  await answer();
  expect(says()).toBeTruthy();
  await user.type(model(), "x");
  expect(says()).toBeNull();
});

it("shows why an idea matters apart from its notes", () => {
  expect(splitWhy("A short demo\n\nWhy now: people asked this week")).toEqual({ notes: "A short demo", why: "people asked this week" });
  expect(splitWhy("Why now: a release")).toEqual({ notes: "", why: "a release" });
  expect(splitWhy("Just notes")).toEqual({ notes: "Just notes", why: "" });
});
