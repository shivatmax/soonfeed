import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Toasts } from "@/ui";
import { cardRequest, emptyCard } from "./api";
import Make from "./Make";

const shot = { id: 3, kind: "image", url: "files/3", description: "the list", alt_text: "", ai_made: false };
let videos: object[];
let preview: { card: { fields: Record<string, unknown> } } | undefined;
beforeEach(() => {
  videos = []; preview = undefined;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    const json = (b: unknown) => new Response(JSON.stringify(b));
    if (url.endsWith("/make/preview")) { preview = JSON.parse(init.body as string); return json({ html: "<p>card</p>", width: 1080, height: 1080, pages: 1 }); }
    if (url.includes("/assets?")) return json(url.includes("kind=video") ? videos : [shot]);
    const job = { id: 1, kind: "card", status: "done", progress: "", result: { assets: [], notes: ["4:5: small text may be hard to read."] }, error: "", input: {} };
    if (url.includes("/jobs")) return json(init.method === "POST" ? job : url.includes("card") ? [job] : []);
    if (url.endsWith("/make/options")) return json({ browser: true, ffmpeg: true, say: true, audio: [], picture: {} });
    return json([]);
  }));
});
afterEach(() => vi.unstubAllGlobals());

const open = () => render(
  <QueryClientProvider client={new QueryClient()}><Toasts>
    <RouterProvider router={createMemoryRouter([{ path: "/:slug", element: <Make /> }], { initialEntries: ["/acorn"] })} />
  </Toasts></QueryClientProvider>);

describe("screenshot cards", () => {
  it("sends the frame and the parts only for a screenshot", () => {
    const form = { ...emptyCard(), frame: "phone" as const, focus: [0, 0, 0.5, 0.5] as [number, number, number, number] };
    expect(cardRequest(form, "light", ["1x1"]).fields.focus).toBeUndefined();
    expect(cardRequest({ ...form, template: "screenshot" }, "light", ["1x1"]).fields).toMatchObject({ frame: "phone", focus: [0, 0, 0.5, 0.5] });
  });
  it("draws a crop box by keyboard and clears it", async () => {
    open();
    fireEvent.click(screen.getByRole("radio", { name: "Screenshot card" }));
    await screen.findByRole("option", { name: "3. the list" });
    fireEvent.change(screen.getByRole("combobox", { name: "Picture" }), { target: { value: "3" } });
    const stage = screen.getByRole("group", { name: /^Crop to\./ });
    fireEvent.keyDown(stage, { key: "ArrowRight" });
    fireEvent.keyDown(stage, { key: "ArrowRight" });
    fireEvent.keyDown(stage, { key: "ArrowDown", shiftKey: true });
    await waitFor(() => expect(preview?.card.fields.focus).toEqual([0.27, 0.25, 0.5, 0.52]), { timeout: 3000 });
    fireEvent.click(screen.getByRole("button", { name: "Clear crop to" }));
    await waitFor(() => expect(preview?.card.fields.focus).toBeUndefined(), { timeout: 3000 });
  });
  it("shows what was hard to read after making", async () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: "Make card" }));
    expect(await screen.findByRole("list", { name: "Worth a look" })).toBeTruthy();
  });
  it("says how to film your app when there are no videos", async () => {
    open();
    fireEvent.click(screen.getByRole("radio", { name: "Video" }));
    fireEvent.change(screen.getByLabelText("Scene 1 kind"), { target: { value: "clip" } });
    expect(await screen.findByText("soonfeed record")).toBeTruthy();
  });
});
