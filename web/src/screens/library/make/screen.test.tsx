import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Toasts } from "@/ui";
import Make from "./Make";
import { dragged, nudge } from "./ZoomBoxes";

const picture = { settings: { provider: "", model: "", base_url: "", key_env: "", keychain: false, price_usd: 0, cap_usd: 0 }, has_key: false, spent_usd: 0, estimate_usd: 0, ready: false, reason: "No picture service is set up." };
let sent: { url: string; body: unknown }[], recorded: unknown[];
beforeEach(() => {
  recorded = [];
  sent = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    const json = (b: unknown) => new Response(JSON.stringify(b));
    if (init.method === "POST") sent.push({ url, body: JSON.parse(init.body as string) });
    if (url.endsWith("/make/options")) return json({ browser: true, ffmpeg: true, say: true, audio: [], picture });
    if (url.endsWith("/make/preview")) return json({ html: "<p>card</p>", width: 1080, height: 1080, pages: 1 });
    if (url.endsWith("/make/moments/4")) return json(recorded);
    if (url.includes("/assets")) return json([{ id: 4, kind: "video", description: "a clip", url: "files/4", duration_s: 6, tags: [], alt_text: "" }]);
    if (url.endsWith("/jobs") && init.method !== "POST" && JSON.stringify(sent).includes("focus")) return json([{ id: 1, kind: "video", status: "done", progress: "", result: { assets: [], notes: ["Scene 1: the picture stands still."] }, error: "", input: {} }]);
    if (url.endsWith("/jobs") && init.method === "POST") return json({ id: 1, kind: "video", status: "running", progress: "Drawing", result: {}, error: "", input: {} });
    return json([]);
  }));
});
afterEach(() => vi.unstubAllGlobals());

const open = () => render(
  <QueryClientProvider client={new QueryClient()}><Toasts>
    <RouterProvider router={createMemoryRouter([{ path: "/:slug", element: <Make /> }], { initialEntries: ["/acorn"] })} />
  </Toasts></QueryClientProvider>);

describe("Make", () => {
  it("shows a card form with a sandboxed preview", async () => {
    open();
    fireEvent.change(await screen.findByRole("textbox", { name: "Quote" }), { target: { value: "Notes are files" } });
    const frame = await screen.findByTitle("Card preview", {}, { timeout: 3000 });
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
  });
  it("explains the by-hand way when no service is set", async () => {
    open();
    fireEvent.click(screen.getByRole("radio", { name: "Picture" }));
    expect(await screen.findByText("No picture service is set up.")).toBeTruthy();
    expect(screen.getByText("Make it by hand")).toBeTruthy();
  });
  it("sends the video form as a description and offers cancel", async () => {
    open();
    fireEvent.click(screen.getByRole("radio", { name: "Video" }));
    fireEvent.change(screen.getAllByLabelText("Words on screen")[0]!, { target: { value: "Hello" } });
    fireEvent.click(screen.getByRole("button", { name: "Make video" }));
    expect(await screen.findByRole("button", { name: "Cancel" })).toBeTruthy();
    expect(sent.at(-1)!.body).toEqual({ kind: "video", input: { spec: { format: ["16x9"], theme: "light", scenes: [{ kind: "title", text: "Hello" }, { kind: "end" }] } } });
  });
  it("adds a zoom box to a clip, turns sounds on and shows the notes", async () => {
    open();
    fireEvent.click(screen.getByRole("radio", { name: "Video" }));
    fireEvent.change(screen.getByLabelText("Scene 1 kind"), { target: { value: "clip" } });
    await screen.findByRole("option", { name: "4. a clip" });
    fireEvent.change(screen.getByLabelText("Clip"), { target: { value: "4" } });
    fireEvent.change(screen.getByLabelText(/^Moment/), { target: { value: "2.5" } });
    fireEvent.keyDown(screen.getByRole("group", { name: /Zoom box/ }), { key: "ArrowRight" });
    fireEvent.click(screen.getByRole("button", { name: "Zoom here" }));
    expect(screen.getByRole("button", { name: "Remove the zoom at 2.5 s" })).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Quiet clicks and soft sounds between scenes"));
    fireEvent.click(screen.getByRole("button", { name: "Make video" }));
    expect(await screen.findByText("Scene 1: the picture stands still.", {}, { timeout: 4000 })).toBeTruthy();
    const spec = (sent[0]!.body as { input: { spec: Record<string, unknown> & { scenes: Record<string, unknown>[] } } }).input.spec;
    expect(spec.sounds).toBe(true);
    expect(spec.scenes[0]!.focus).toEqual([{ at: 2.5, box: [0.32, 0.3, 0.4, 0.4], click: true }]);
  });
});

describe("a recording", () => {
  it("offers the moments that were clicked", async () => {
    recorded = [{ at: 1.5, box: [0.1, 0.1, 0.2, 0.1], click: true }, { at: 3, box: [0.5, 0.1, 0.2, 0.1], click: true }];
    open();
    fireEvent.click(screen.getByRole("radio", { name: "Video" }));
    fireEvent.change(screen.getByLabelText("Scene 1 kind"), { target: { value: "clip" } });
    await screen.findByRole("option", { name: "4. a clip" });
    fireEvent.change(screen.getByLabelText("Clip"), { target: { value: "4" } });
    fireEvent.click(await screen.findByRole("button", { name: "Use the 2 recorded moments" }));
    expect(screen.getByRole("button", { name: "Remove the zoom at 1.5 s" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /recorded moments/ })).toBeNull();
  });
});

describe("zoom box", () => {
  it("stays inside the picture", () => {
    expect(nudge([0.6, 0, 0.4, 0.4], "ArrowRight", false)).toEqual([0.6, 0, 0.4, 0.4]);
    expect(nudge([0.6, 0, 0.3, 0.4], "ArrowRight", true)).toEqual([0.6, 0, 0.32, 0.4]);
    expect(nudge([0, 0, 1, 1], "Enter", false)).toBeNull();
    expect(dragged([0.5, 0.6], [0.2, 0.2], [0, 0, 0.4, 0.4])).toEqual([0.2, 0.2, 0.3, 0.4]);
    expect(dragged([0.9, 0.9], [0.9, 0.9], [0, 0, 0.4, 0.4])).toEqual([0.6, 0.6, 0.4, 0.4]);
  });
});
