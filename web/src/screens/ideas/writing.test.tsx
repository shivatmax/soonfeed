import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { Checklist } from "../write/Side";
import { Toasts } from "@/ui";
import Ideas from "./index";
import { YourVoice } from "./Voice";

const idea = { id: 1, title: "Two keys", body: "", status: "new", source_id: null, created: "", source: null };
const questions = [{ key: "happened", question: "What happened?" }, { key: "detail", question: "A number?" }];

function server(ready: boolean, rule: object | null = null) {
  const calls: [string, string, unknown][] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    const path = url.replace("/api/p/acorn", ""), method = init.method ?? "GET";
    calls.push([method, path, init.body ? JSON.parse(init.body as string) : undefined]);
    if (path === "/voice/suggestion" && method === "POST") return new Response(null, { status: 204 });
    const data = path === "" ? { topics: [] } : path === "/ideas" ? [idea] : path === "/engine" ? { ready, reason: "" }
      : path.startsWith("/questions") ? questions : path === "/voice/suggestion" ? rule : path === "/jobs" && method === "POST" ? { id: 1 } : [];
    return new Response(JSON.stringify(data), { status: 200 });
  }));
  return calls;
}
const show = (el: React.ReactNode) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Toasts><MemoryRouter initialEntries={["/acorn/ideas"]}><Routes><Route path="/:slug/ideas" element={el} /></Routes></MemoryRouter></Toasts></QueryClientProvider>,
);
afterEach(() => vi.unstubAllGlobals());

it("asks one question at a time, and saves the answers before writing starts", async () => {
  const calls = server(true), user = userEvent.setup();
  show(<Ideas />);
  await user.click(await screen.findByRole("button", { name: "Write 3 options" }));
  await screen.findByText(/Question 1 of 2/);
  fireEvent.click(screen.getByRole("button", { name: "Skip", hidden: true }));
  fireEvent.change(screen.getByLabelText("A number?"), { target: { value: "4 days" } });
  fireEvent.click(screen.getByRole("button", { name: "Write", hidden: true }));
  await waitFor(() => expect(calls.some(([m, p]) => m === "POST" && p === "/jobs")).toBe(true));
  const posts = calls.filter(([m]) => m === "POST");
  expect(posts.map(([, p]) => p)).toEqual(["/stories", "/jobs"]);
  expect(posts[0]![2]).toEqual({ idea_id: 1, answers: [{ question: "A number?", answer: "4 days" }] });
});

it("without an engine the questions are still there, and closing keeps what was typed", async () => {
  const calls = server(false), user = userEvent.setup();
  show(<Ideas />);
  await user.click(await screen.findByRole("button", { name: "Write Two keys yourself" }));
  await user.click(screen.getByRole("menuitem", { name: "Answer a few questions" }));
  fireEvent.change(await screen.findByLabelText("What happened?"), { target: { value: "Sync shipped" } });
  expect(screen.queryByRole("button", { name: "Ask better questions", hidden: true })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Close", hidden: true }));
  await waitFor(() => expect(calls).toContainEqual(["POST", "/stories", { idea_id: 1, answers: [{ question: "What happened?", answer: "Sync shipped" }] }]));
});

/** A server whose saving of answers waits until told how it ends. */
function slowServer(extra: (path: string, method: string) => unknown = () => undefined) {
  const calls: [string, string, any][] = [], ends: ((ok: boolean) => void)[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    const path = url.replace("/api/p/acorn", ""), method = init.method ?? "GET";
    calls.push([method, path, init.body ? JSON.parse(init.body as string) : undefined]);
    if (path === "/stories") return new Promise<Response>((r) => ends.push((ok) => r(new Response(JSON.stringify(ok ? {} : { detail: "The disk is full" }), { status: ok ? 200 : 500 }))));
    const data = extra(path, method) ?? (path === "" ? { topics: [] } : path === "/ideas" ? [idea] : path === "/engine" ? { ready: true, reason: "" }
      : path.startsWith("/questions") ? questions : path === "/voice/suggestion" ? null : path === "/jobs" && method === "POST" ? { id: 1 } : []);
    return new Response(JSON.stringify(data), { status: 200 });
  }));
  return { calls, ends, posted: (what: string) => calls.filter(([m, p]) => m === "POST" && p === what) };
}
const hidden = (name: string) => screen.getByRole("button", { name, hidden: true });
const closeSheet = () => document.querySelector<HTMLButtonElement>("dialog header button")!;
const openWrite = async () => { fireEvent.click(await screen.findByRole("button", { name: "Write 3 options" })); return (await screen.findByLabelText("What happened?")) as HTMLTextAreaElement; };

it("answers that could not be saved are still there when the questions open again", async () => {
  const s = slowServer();
  show(<Ideas />);
  fireEvent.change(await openWrite(), { target: { value: "Sync shipped" } });
  fireEvent.click(closeSheet());
  await waitFor(() => expect(s.ends).toHaveLength(1));
  s.ends[0]!(false);
  await screen.findByText(/not saved yet/);
  expect((await openWrite()).value).toBe("Sync shipped");
  fireEvent.click(closeSheet());
  await waitFor(() => expect(s.ends).toHaveLength(2));
  s.ends[1]!(true);
  await screen.findByText("Your answers are saved");
  expect((await openWrite()).value).toBe("");
});

it("closing while the answers are being saved saves them once and starts nothing", async () => {
  const s = slowServer();
  show(<Ideas />);
  fireEvent.change(await openWrite(), { target: { value: "Sync shipped" } });
  fireEvent.click(hidden("Write"));
  fireEvent.click(hidden("Close"));
  await waitFor(() => expect(s.ends).toHaveLength(1));
  s.ends[0]!(true);
  await screen.findByText("Your answers are saved");
  await new Promise((r) => setTimeout(r, 30));
  expect(s.posted("/stories")).toHaveLength(1);
  expect(s.posted("/jobs")).toHaveLength(0);
});

it("better questions never take away an answer being typed", async () => {
  let status = "running";
  slowServer((path, method) => path === "/jobs" ? (method === "POST" ? { id: 5 } : [{ id: 5, kind: "questions", status, progress: "", error: "", input: { idea_id: 1 }, result: { questions: [{ key: "a", question: "Who asked for it?" }] } }]) : undefined);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={qc}><Toasts><MemoryRouter initialEntries={["/acorn/ideas"]}><Routes><Route path="/:slug/ideas" element={<Ideas />} /></Routes></MemoryRouter></Toasts></QueryClientProvider>);
  fireEvent.change(await openWrite(), { target: { value: "Half an ans" } });
  await screen.findByText("Waiting to start");
  status = "done";
  await qc.invalidateQueries();
  await screen.findByText(/Question 1 of 2/);
  await waitFor(() => expect(screen.queryByText("Waiting to start")).toBeNull());
  expect((screen.getByLabelText("What happened?") as HTMLTextAreaElement).value).toBe("Half an ans");
  fireEvent.click(hidden("Next"));
  expect(screen.getByLabelText("Who asked for it?")).toBeTruthy();
});

it("a question asked twice does not hold up the next one, and a long list is saved whole", async () => {
  const s = slowServer();
  const many = Array.from({ length: 10 }, (_, i) => ({ key: `${i}`, question: `Q${i}?` }));
  const real = globalThis.fetch;
  vi.stubGlobal("fetch", vi.fn((url: string, init: RequestInit) => (url.includes("/questions") ? Promise.resolve(new Response(JSON.stringify([many[0], ...many]))) : real(url, init))));
  show(<Ideas />);
  fireEvent.click(await screen.findByRole("button", { name: "Write 3 options" }));
  for (const [i, q] of many.entries()) {
    fireEvent.change(await screen.findByLabelText(q.question), { target: { value: `A${i}` } });
    if (i < 9) fireEvent.click(hidden("Next"));
  }
  fireEvent.click(closeSheet());
  await waitFor(() => expect(s.ends).toHaveLength(1));
  fireEvent.click(await screen.findByRole("button", { name: "Write 3 options" })); // open again while it saves, and correct one
  for (let i = 0; i < 8; i++) fireEvent.click(await screen.findByRole("button", { name: "Next", hidden: true }));
  fireEvent.change(screen.getByLabelText("Q8?"), { target: { value: "Corrected" } });
  s.ends[0]!(true);
  await waitFor(() => expect(s.ends).toHaveLength(2));
  expect(s.posted("/stories")[1]![2].answers[0].answer).toBe("Corrected");
  s.ends[1]!(true);
  await screen.findByText("Your answers are saved");
  expect(s.posted("/stories").map(([, , b]) => b.answers.length)).toEqual([8, 2]); // the server takes 8 at a time
});

it("offers one rule from your edits and sends your answer", async () => {
  const calls = server(true, { key: "word:just", rule: "Do not use the word \"just\".", posts: [{ id: 3, title: "Search" }] });
  show(<YourVoice />);
  expect((await screen.findByRole("link", { name: "Search" })).getAttribute("href")).toBe("/acorn/write/3");
  fireEvent.click(screen.getByRole("button", { name: "No thanks" }));
  await waitFor(() => expect(calls).toContainEqual(["POST", "/voice/suggestion", { key: "word:just", accept: false }]));
});

it("saves pasted past posts with their site", async () => {
  const calls = server(false), user = userEvent.setup();
  show(<YourVoice />);
  await user.click(screen.getByText("Paste past posts"));
  await user.click(screen.getByRole("radio", { name: "X" }));
  await user.type(screen.getByLabelText("Words of past post 1"), "An old post");
  await user.click(screen.getByRole("button", { name: "Save posts" }));
  await waitFor(() => expect(calls).toContainEqual(["POST", "/gold", { posts: [{ platform: "x", text: "An old post" }] }]));
});

it("the checks link to the earlier post and to Make", () => {
  const base = { severity: "soft" as const, quote: "", part: null };
  show(<Checklist title="Checks" list={[]} marked={0} onFinding={() => {}} onMarked={() => {}}
    whole={[{ ...base, rule: "said-before", message: "You already said much of this", post: 9 }, { ...base, rule: "nothing-to-show", message: "What can you show?" }]} />);
  expect(screen.getByRole("link", { name: /already said/ }).getAttribute("href")).toBe("/acorn/write/9");
  expect(screen.getByRole("link", { name: /What can you show/ }).getAttribute("href")).toBe("/acorn/library/make");
});
