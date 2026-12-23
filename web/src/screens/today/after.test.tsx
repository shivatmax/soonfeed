import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keys } from "@/lib/data";
import type { Post } from "@/lib/types";
import { Toasts } from "@/ui";
import { Range } from "../write/Range";
import { Comments, NextSlot, Tested } from "./After";

const post = { id: 4, platform: "x", status: "published", state: "posted", title: "Acorn is out", version: 2, scheduled_at: null } as Post;
let calls: { url: string; method: string; body: unknown }[], ready: boolean, answers: Record<string, unknown>, next: { id: number; status: string }, hold: Promise<void> | null, listed: number, broken: number, running: boolean;
beforeEach(() => {
  calls = []; ready = true; answers = {}; next = { id: 9, status: "done" }; hold = null; listed = 0; broken = 0; running = false;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    const body = init.body ? JSON.parse(init.body as string) : undefined;
    calls.push({ url, method: init.method ?? "GET", body });
    if (hold && url.endsWith("/jobs") && init.method === "POST") await hold;
    const json = (x: unknown) => new Response(JSON.stringify(x));
    if (url.endsWith("/engine")) return json({ ready, reason: ready ? "" : "No writing engine is chosen yet." });
    if (/\/jobs\/\d+$/.test(url) && broken) { broken--; return new Response("{}", { status: 500 }); }
    if (/\/jobs\/\d+$/.test(url)) return json({ id: Number(url.split("/").pop()), kind: "reply", status: running ? "running" : "done", result: { reply: "Written while you were away." }, input: {}, progress: running ? "Reading your facts" : "", error: "" });
    if (url.endsWith("/jobs")) return init.method === "POST" ? json({ id: next.id, kind: "reply", status: "queued", result: {}, input: body.input, progress: "", error: "" })
      : json([{ id: listed || next.id, kind: listed ? "research" : "reply", status: next.status, result: { reply: "Thanks, it keeps plain files." }, input: { post_id: 4 }, progress: "", error: "" }]);
    for (const [end, answer] of Object.entries(answers)) if (url.endsWith(end)) return answer instanceof Response ? answer : json(answer);
    return json({});
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const show = (ui: React.ReactElement, qc = client()) => render(<QueryClientProvider client={qc}><Toasts><MemoryRouter initialEntries={["/acorn"]}><Routes><Route path="/:slug" element={ui} /></Routes></MemoryRouter></Toasts></QueryClientProvider>);
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });

describe("answer the comments", () => {
  const rows = [{ post, row: { post_id: 4, url: "https://x.com/a/status/4", done: false } }];
  it("opens the post and keeps the tick", async () => {
    show(<Comments rows={rows} />);
    expect(screen.getByText("Answer the comments on “Acorn is out”")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open on X" }).getAttribute("href")).toBe("https://x.com/a/status/4");
    fireEvent.click(screen.getByRole("checkbox", { name: "Answered: Acorn is out" }));
    await settle();
    expect(calls.find((c) => c.url.endsWith("/posts/4/comments"))).toMatchObject({ method: "POST", body: { done: true } });
  });
  it("suggests a reply to copy", async () => {
    show(<Comments rows={rows} />);
    fireEvent.click(screen.getByRole("button", { name: "Draft a reply" }));
    await settle();
    fireEvent.change(screen.getByLabelText("The comment"), { target: { value: "Where are notes kept?" } });
    fireEvent.click(screen.getByRole("button", { name: "Suggest a reply", hidden: true }));
    await settle(); await settle();
    expect(calls.find((c) => c.url.endsWith("/jobs") && c.method === "POST")!.body).toEqual({ kind: "reply", input: { post_id: 4, comment: "Where are notes kept?" } });
    expect((screen.getByLabelText(/^Suggested reply/) as HTMLTextAreaElement).value).toBe("Thanks, it keeps plain files.");
  });
  it("keeps the comment and your edits when the sheet closes, and while a new reply is written", async () => {
    show(<Comments rows={rows} />);
    const open = async () => { fireEvent.click(screen.getByRole("button", { name: "Draft a reply" })); await settle(); };
    const reply = () => (screen.getByLabelText(/^Suggested reply/) as HTMLTextAreaElement).value;
    await open();
    fireEvent.change(screen.getByLabelText("The comment"), { target: { value: "Where are notes kept?" } });
    fireEvent.click(screen.getByRole("button", { name: "Suggest a reply", hidden: true }));
    await settle(); await settle();
    fireEvent.change(screen.getByLabelText(/^Suggested reply/), { target: { value: "My own words" } });
    fireEvent.click(screen.getByRole("button", { name: "Close", hidden: true }));
    await open();
    expect((screen.getByLabelText("The comment") as HTMLTextAreaElement).value).toBe("Where are notes kept?");
    expect(reply()).toBe("My own words");
    next = { id: 10, status: "running" };
    fireEvent.click(screen.getByRole("button", { name: "Suggest a reply", hidden: true }));
    await settle(); await settle();
    expect(reply()).toBe("My own words");
  });
  it("keeps a reply after its job left the list, and one asked for while the sheet was closed", async () => {
    const qc = client();
    show(<Comments rows={rows} />, qc);
    const open = async () => { fireEvent.click(screen.getByRole("button", { name: "Draft a reply" })); await settle(); };
    const box = () => screen.queryByLabelText(/^Suggested reply/) as HTMLTextAreaElement | null;
    const ask = () => screen.getByRole("button", { name: "Suggest a reply", hidden: true }) as HTMLButtonElement;
    const shut = () => fireEvent.click(document.querySelector("dialog header button")!);
    await open();
    fireEvent.change(screen.getByLabelText("The comment"), { target: { value: "Where are notes kept?" } });
    fireEvent.click(ask());
    await settle(); await settle();
    shut();
    next = { id: 60, status: "done" }; // only newer jobs are listed now
    await act(async () => { await qc.invalidateQueries(); });
    await open();
    expect(box()?.value).toBe("Thanks, it keeps plain files.");
    expect(ask().disabled).toBe(false);
    let send = () => {};
    hold = new Promise<void>((r) => { send = r; });
    fireEvent.click(ask());
    await settle();
    shut();
    await open();
    expect(ask().disabled).toBe(true); // still being sent: no second job, no typing that the answer would replace
    expect(box()!.readOnly).toBe(true);
    listed = 200; // and by the time it is looked for, newer work of other kinds fills the list
    await act(async () => send());
    await settle(); await settle();
    expect(ask().disabled).toBe(false);
    expect(box()!.value).toBe("Written while you were away.");
  });
  it("one failed look does not give up on a reply that is being written", async () => {
    listed = 200; broken = 1;
    show(<Comments rows={rows} />);
    fireEvent.click(screen.getByRole("button", { name: "Draft a reply" }));
    await settle();
    fireEvent.change(screen.getByLabelText("The comment"), { target: { value: "Where are notes kept?" } });
    fireEvent.click(screen.getByRole("button", { name: "Suggest a reply", hidden: true }));
    await settle(); await settle();
    expect(broken).toBe(0);
    expect(screen.getByText(/Trying again/)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(((await screen.findByLabelText(/^Suggested reply/, {}, { timeout: 4000 })) as HTMLTextAreaElement).value).toBe("Written while you were away.");
  });
  it("says so when the reply was seen once and can no longer be looked for", async () => {
    listed = 200; running = true;
    show(<Comments rows={rows} />);
    fireEvent.click(screen.getByRole("button", { name: "Draft a reply" }));
    await settle();
    fireEvent.change(screen.getByLabelText("The comment"), { target: { value: "Where are notes kept?" } });
    fireEvent.click(screen.getByRole("button", { name: "Suggest a reply", hidden: true }));
    await settle(); await settle();
    expect(screen.getByText("Reading your facts")).toBeTruthy();
    broken = 1;
    expect(await screen.findByText(/Trying again/, {}, { timeout: 3000 })).toBeTruthy();
    expect(await screen.findByText("Reading your facts", {}, { timeout: 3000 })).toBeTruthy();
  });
  it("says what is needed without an engine", async () => {
    ready = false;
    show(<Comments rows={rows} />);
    fireEvent.click(screen.getByRole("button", { name: "Draft a reply" }));
    await settle();
    expect(screen.getByText(/No writing engine is chosen yet/)).toBeTruthy();
    expect(screen.queryByLabelText("The comment")).toBeNull();
  });
});

it("puts what was tested next to what happened, and admits when it cannot tell", () => {
  const got = { post_id: 4, tests: "whether a question opens better", age: "day 7", numbers: { impressions: 900, comments: 4 }, others: 5, usual: 300 };
  show(<Tested rows={[{ post, row: got }, { post: { ...post, id: 5 }, row: { ...got, post_id: 5, usual: null, others: 2 } }]} />);
  expect(screen.getAllByText("Tried: whether a question opens better")).toHaveLength(2);
  expect(screen.getAllByText("Day 7: 900 views, 4 comments.")).toHaveLength(2);
  expect(screen.getByText("Your other posts are usually 300 views at day 7 (5 posts).")).toBeTruthy();
  expect(screen.getByText("Can't tell yet how that compares: 2 other posts.")).toBeTruthy();
});

it("shows a range from past posts with its count, and nothing without one", async () => {
  answers["/range"] = { range: { low: 800, high: 2400, n: 7, age: "day 7" }, result: null };
  show(<Range post={{ ...post, status: "approved", scheduled_at: "2030-01-01T10:00:00Z" }} />);
  await settle();
  expect(screen.getByText("Posts like this one got 800 to 2,400 views (7 posts).")).toBeTruthy();
  expect(screen.getByText("Your own past numbers at day 7. Not a promise.")).toBeTruthy();
  cleanup(); answers["/range"] = { range: null, result: null };
  const { container } = show(<Range post={{ ...post, status: "approved", scheduled_at: "2030-01-01T10:00:00Z" }} />);
  await settle();
  expect(container.querySelector("section")).toBeNull();
});

it("says why a post could not be moved right where the button is", async () => {
  const missed = { ...post, status: "approved", state: "missed", local_date: "2030-01-01", local_time: "09:00", tz: "UTC" } as Post;
  answers["/next-slot"] = new Response(JSON.stringify({ detail: "No free time in the next weeks." }), { status: 409 });
  const { container } = show(<section><NextSlot post={missed} /></section>);
  fireEvent.click(screen.getByRole("button", { name: "Move to the next free time" }));
  await settle();
  expect(container.querySelector("section")!.querySelector("[role=alert]")!.textContent).toBe("No free time in the next weeks.");
});

it("still says why when its sheet was closed before the answer came", async () => {
  const missed = { ...post, status: "approved", state: "missed", local_date: "2030-01-01", local_time: "09:00", tz: "UTC" } as Post;
  answers["/next-slot"] = new Response(JSON.stringify({ detail: "No free time in the next weeks." }), { status: 409 });
  const Sheet = () => { const [open, setOpen] = useState(true); return <>{open && <NextSlot post={missed} />}<button onClick={() => setOpen(false)}>Close it</button></>; };
  show(<Sheet />);
  fireEvent.click(screen.getByRole("button", { name: "Move to the next free time" }));
  fireEvent.click(screen.getByRole("button", { name: "Close it" }));
  await settle();
  expect(screen.getAllByText("No free time in the next weeks.")).toHaveLength(1);
});

it("moves a missed post to the next free time", async () => {
  const missed = { ...post, status: "approved", state: "missed", local_date: "2030-01-01", local_time: "09:00", tz: "UTC" } as Post;
  answers["/next-slot"] = { local_date: "2030-03-05", local_time: "09:00", tz: "UTC" };
  answers["/posts/4"] = { ...missed, local_date: "2030-03-05", version: 3 };
  const qc = client();
  qc.setQueryData(keys.posts("acorn"), [missed]);
  show(<NextSlot post={missed} />, qc);
  fireEvent.click(screen.getByRole("button", { name: "Move to the next free time" }));
  await settle(); await settle();
  expect(calls.find((c) => c.method === "PATCH")!.body).toMatchObject({ version: 2, changes: { local_date: "2030-03-05", local_time: "09:00", tz: "UTC" } });
  expect(screen.getByText("Moved to Tue 5 Mar, 09:00")).toBeTruthy();
});
