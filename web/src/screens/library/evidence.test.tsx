import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Toasts } from "@/ui";
import Evidence from "./Evidence";

const source = (id: number, score: number | null) => ({ id, kind: "article", site: "example.com", url: `https://example.com/${id}`, title: `Source ${id}`, author: "", excerpt: "", published_at: null, score, comments: null, reposts: null, views: null, topic: "", why: "", saved: 0, seen_at: "2026-12-01" });
afterEach(() => vi.unstubAllGlobals());

describe("Evidence", () => {
  it("says in words whether a source has numbers, and adds a link", async () => {
    const sent: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
      if (init.method === "POST") { sent.push([url, JSON.parse(init.body as string)]); return new Response("{}"); }
      return new Response(JSON.stringify([source(1, 0), source(2, null)]));
    }));
    render(
      <QueryClientProvider client={new QueryClient()}><Toasts>
        <RouterProvider router={createMemoryRouter([{ path: "/:slug", element: <Evidence /> }], { initialEntries: ["/acorn"] })} />
      </Toasts></QueryClientProvider>);
    expect(await screen.findByText("Has numbers")).toBeTruthy(); // zero is a number
    expect(screen.getByText("No numbers")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add a link" }));
    fireEvent.change(screen.getByLabelText(/Web address/), { target: { value: " https://example.com/new " } });
    fireEvent.submit(screen.getByLabelText(/Web address/).closest("form")!);
    await waitFor(() => expect(sent).toEqual([["/api/p/acorn/sources/link", { url: "https://example.com/new" }]]));
  });
});
