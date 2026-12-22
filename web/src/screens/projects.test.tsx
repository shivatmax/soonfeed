import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider, useParams } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import Projects from "./Projects";

afterEach(() => vi.unstubAllGlobals());

const Where = () => <p>in {useParams().slug}</p>;
it.each([["どんぐり", "project"], ["Жёлудь", "жёлудь"]])("starts a project called %s", async (name, slug) => {
  const sent: { name: string }[] = [];
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
  vi.stubGlobal("fetch", async (_: string, init: RequestInit = {}) => { if (init.body) sent.push(JSON.parse(init.body as string)); return new Response(JSON.stringify(init.body ? { slug } : [])); });
  const router = createMemoryRouter([{ path: "/new", element: <Projects /> }, { path: "/:slug/settings", element: <Where /> }], { initialEntries: ["/new"] });
  render(<QueryClientProvider client={new QueryClient()}><RouterProvider router={router} /></QueryClientProvider>);
  fireEvent.change(await screen.findByLabelText("Name"), { target: { value: name } });
  fireEvent.click(screen.getByRole("button", { name: "Start project" }));
  expect(await screen.findByText(`in ${slug}`)).toBeTruthy();
  expect(sent[0]!.name).toBe(name);
});
