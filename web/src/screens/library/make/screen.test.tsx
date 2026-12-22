import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Toasts } from "@/ui";
import Make from "./Make";

const picture = { settings: { provider: "", model: "", base_url: "", key_env: "", keychain: false, price_usd: 0, cap_usd: 0 }, has_key: false, spent_usd: 0, estimate_usd: 0, ready: false, reason: "No picture service is set up." };
let sent: { url: string; body: unknown }[];
beforeEach(() => {
  sent = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    const json = (b: unknown) => new Response(JSON.stringify(b));
    if (init.method === "POST") sent.push({ url, body: JSON.parse(init.body as string) });
    if (url.endsWith("/make/options")) return json({ browser: true, ffmpeg: true, say: true, audio: [], picture });
    if (url.endsWith("/make/preview")) return json({ html: "<p>card</p>", width: 1080, height: 1080, pages: 1 });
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
});
