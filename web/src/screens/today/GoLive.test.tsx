import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Post } from "@/lib/types";
import { Toasts } from "@/ui";
import { KitSteps } from "./GoLive";
import type { Kit } from "./logic";

const post = { id: 7, platform: "linkedin", status: "approved", version: 1 } as Post;
const files = [{ asset_id: 3, url: "files/3", kind: "video", filename: "Acorn-is-out.mp4" }];

describe("the kit for a post with a video", () => {
  const writeText = vi.fn(async () => {});
  let kit: Kit, sent: { url: string; body: unknown }[], refuse: boolean;
  const box = (name: string) => screen.getByRole("checkbox", { name: `Done: ${name}` }) as HTMLInputElement;
  beforeEach(() => {
    sessionStorage.clear();
    sent = []; refuse = false; writeText.mockClear();
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    kit = { post_id: 7, version: 1, mode: "scheduler", why: "", blocked: "", scheduled_at: null, tz: "UTC", steps: [
      { id: "start", title: "Copy words and open LinkedIn", detail: "d", action: "start", value: { text: "hello", url: "https://example.com/compose" }, when: "now" },
      { id: "files-0", title: "Copy the video", detail: "d", action: "files", value: { part: 0, reveal: true, files }, when: "now" },
      { id: "paste-0", title: "Paste it in the composer", detail: "Press Command V.", action: "note", value: null, when: "now" }] };
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method !== "POST") return new Response(JSON.stringify(kit), { status: 200 });
      sent.push({ url, body: JSON.parse(String(init.body)) });
      return refuse ? new Response(JSON.stringify({ detail: "The files could not be copied. Use Save file instead." }), { status: 422 })
        : new Response(JSON.stringify({ files: ["Acorn-is-out.mp4"] }), { status: 200 });
    }));
  });
  afterEach(() => vi.unstubAllGlobals());
  const show = () => render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Toasts>
      <MemoryRouter initialEntries={["/acorn"]}><Routes><Route path="/:slug" element={<KitSteps post={post} />} /></Routes></MemoryRouter>
    </Toasts></QueryClientProvider>,
  );

  it("copies the words and opens the composer in one press", async () => {
    show();
    const link = await screen.findByRole("link", { name: "Copy words and open LinkedIn" });
    expect(link.getAttribute("href")).toBe("https://example.com/compose");
    expect(link.getAttribute("target")).toBe("_blank");
    fireEvent.click(link);
    expect(writeText).toHaveBeenCalledWith("hello");
    await waitFor(() => expect(box("Copy words and open LinkedIn").checked).toBe(true));
  });

  it("copies the files, shows them in Finder, and always offers Save file", async () => {
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Copy the video" }));
    await screen.findByRole("button", { name: "Copied" });
    expect(sent[0]).toEqual({ url: "/api/p/acorn/handover/copy", body: { post_id: 7, part: 0 } });
    expect(box("Copy the video").checked).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Show in Finder" }));
    await waitFor(() => expect(sent[1]!.url).toBe("/api/p/acorn/handover/reveal"));
    const save = screen.getByRole("link", { name: "Save file" });
    expect(save.getAttribute("href")).toBe("/api/p/acorn/files/3");
    expect(save.getAttribute("download")).toBe("Acorn-is-out.mp4");
    expect(screen.getByText("Post from your phone")).toBeTruthy();
  });

  it("says why when the copy fails, and leaves the step open", async () => {
    refuse = true;
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Copy the video" }));
    await screen.findByText("The files could not be copied. Use Save file instead.");
    expect(box("Copy the video").checked).toBe(false);
  });

  it("offers the words to select when the browser will not copy them", async () => {
    writeText.mockRejectedValueOnce(new Error("no"));
    show();
    fireEvent.click(await screen.findByRole("link", { name: "Copy words and open LinkedIn" }));
    expect((await screen.findByRole("textbox") as HTMLTextAreaElement).value).toBe("hello");
  });
});
