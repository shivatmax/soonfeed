import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keys } from "@/lib/data";
import type { Post } from "@/lib/types";
import { Toasts } from "@/ui";
import { PasteLink } from "./PasteLink";

const NOW = "2030-03-05T08:00:20Z", URL_ = "https://x.com/alex/status/1";
let sent: object[];
beforeEach(() => {
  vi.useFakeTimers({ now: new Date(NOW) });
  sent = [];
  vi.stubGlobal("fetch", vi.fn(async (_: string, init: RequestInit) => { sent.push(JSON.parse(init.body as string)); return new Response(JSON.stringify({})); }));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const show = async (over: Partial<Post>) => {
  const post = { id: 1, version: 3, platform: "x", status: "approved", state: "missed", tz: "Asia/Kolkata", scheduled_at: "2030-02-13T03:30:00Z", published_at: null, published_at_raw: "", url: "", ...over } as Post;
  const qc = new QueryClient();
  qc.setQueryData(keys.posts("acorn"), [post]);
  render(<QueryClientProvider client={qc}><Toasts><MemoryRouter initialEntries={["/acorn"]}><Routes><Route path="/:slug" element={<PasteLink post={post} />} /></Routes></MemoryRouter></Toasts></QueryClientProvider>);
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
};
const day = () => screen.getByLabelText("Day it went out") as HTMLInputElement, time = () => screen.getByLabelText("Time (Kolkata)") as HTMLInputElement;
const save = async () => { fireEvent.change(screen.getByLabelText("Link of the X post"), { target: { value: URL_ } }); fireEvent.click(screen.getByRole("button", { name: "Save link" })); await act(async () => { await vi.advanceTimersByTimeAsync(10); }); };

describe("when it went out", () => {
  it("is now for a post you posted late yourself", async () => {
    await show({});
    expect([day().value, time().value]).toEqual(["2030-03-05", "13:30"]);
    await save();
    expect(sent).toEqual([{ version: 3, url: URL_, published_at: null }]);
  });
  it("is the planned time when the platform had it and that time has passed", async () => {
    await show({ status: "handed_over", state: "needs" });
    expect([day().value, time().value]).toEqual(["2030-02-13", "09:00"]);
  });
  it("is now while the planned time is still ahead", async () => {
    await show({ status: "handed_over", state: "handed_over", scheduled_at: "2030-03-09T03:30:00Z" });
    expect(day().value).toBe("2030-03-05");
  });
  it("can be changed, but never to the future", async () => {
    await show({});
    expect(day().max).toBe("2030-03-05");
    fireEvent.change(time(), { target: { value: "14:00" } });
    expect(screen.getByRole("alert").textContent).toBe("That time hasn't come yet.");
    await save();
    expect(sent).toEqual([]);
    fireEvent.change(day(), { target: { value: "2030-03-04" } });
    expect(screen.queryByRole("alert")).toBeNull();
    await save();
    expect(sent).toEqual([{ version: 3, url: URL_, published_at: "2030-03-04T08:30:00.000Z" }]);
  });
  it("can be given to a posted post that has neither a date nor a link", async () => {
    await show({ status: "published", state: "posted", scheduled_at: null, published_at_raw: "5mo" });
    expect([day().value, time().value]).toEqual(["", ""]);
    const button = screen.getByRole("button", { name: "Save changes" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.change(day(), { target: { value: "2029-10-01" } });
    expect(button.disabled).toBe(true);
    fireEvent.change(time(), { target: { value: "09:00" } });
    fireEvent.click(button);
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(sent).toEqual([{ version: 3, url: "", published_at: "2029-10-01T03:30:00.000Z" }]);
  });
});
