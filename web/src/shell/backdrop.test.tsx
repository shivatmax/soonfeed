import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { expect, it, vi } from "vitest";
import { hourOf } from "@/lib/dayparts";
import { keys } from "@/lib/data";
import { skyAt } from "@/lib/sky";
import { localTime } from "@/lib/time";
import { Toasts } from "@/ui";
import { Backdrop, useSkyZone } from "./Backdrop";
import { Shell } from "./Shell";

const NOON_UTC = Date.UTC(2026, 11, 23, 12);
vi.mock("@/lib/now", () => ({ useNow: () => Date.UTC(2026, 11, 23, 12) }));

it("the sky follows the project's clock, not the computer's", () => {
  for (const tz of ["America/Los_Angeles", "Asia/Tokyo"]) {
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
    client.setQueryData(keys.posts("demo"), []);
    client.setQueryData(keys.projects, []);
    client.setQueryData(keys.project("demo"), { slug: "demo", name: "Demo", tz, color: "#7fb069" });
    const router = createMemoryRouter([{ path: "/:slug", element: <Shell />, children: [{ path: "today", element: null }] }], { initialEntries: ["/demo/today"] });
    render(<QueryClientProvider client={client}><Backdrop /><Toasts><RouterProvider router={router} /></Toasts></QueryClientProvider>);
    const sky = document.querySelector<HTMLElement>(".sky")!;
    expect(sky.style.getPropertyValue("--sky-top")).toBe(skyAt(hourOf(localTime(NOON_UTC, tz)), false)[0]);
    cleanup();
  }
});

it("a zone the browser does not know leaves the sky on the computer's clock", () => {
  const Zone = () => { useSkyZone("posixrules"); return null; };
  render(<><Backdrop /><Zone /></>);
  expect(document.querySelector<HTMLElement>(".sky")!.style.getPropertyValue("--sky-top")).toBe(skyAt(hourOf(localTime(NOON_UTC, Intl.DateTimeFormat().resolvedOptions().timeZone)), false)[0]);
});
