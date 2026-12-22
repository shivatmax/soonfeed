import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keys, useProject } from "@/lib/data";
import type { Project } from "@/lib/types";
import { Toasts } from "@/ui";
import { FirstRun } from "./FirstRun";
import { ProfileCard } from "./Profile";
import { ProjectForm } from "./ProjectForm";

let project: Project, release: () => void, fail: boolean, qc: QueryClient;
beforeEach(() => {
  fail = false;
  project = { slug: "acorn", folder: "", name: "Acorn", about: "Notes", tz: "UTC", color: "#112233", never_say: [], topics: [], profiles: { linkedin: { name: "Alex", headline: "Maker", avatar: "", url: "" }, x: { name: "Alex", handle: "alex", avatar: "", verified: false } } };
  vi.stubGlobal("fetch", vi.fn(async (_: string, init: RequestInit = {}) => {
    if (init.method !== "PATCH") return new Response(JSON.stringify(project));
    await new Promise<void>((r) => { release = r; });
    if (fail) return new Response(JSON.stringify({ detail: "No." }), { status: 500 });
    const { profiles, ...rest } = JSON.parse(init.body as string);
    project = { ...project, ...rest, profiles: { ...project.profiles, linkedin: { ...project.profiles.linkedin, ...profiles?.linkedin } } };
    return new Response(JSON.stringify(project));
  }));
});
afterEach(() => vi.unstubAllGlobals());

function Page() {
  const { data } = useProject();
  return data ? <><ProjectForm project={data} /><ProfileCard project={data} platform="linkedin" /></> : null;
}
async function open() {
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={qc}><Toasts><MemoryRouter initialEntries={["/acorn"]}><Routes><Route path="/:slug" element={<Page />} /></Routes></MemoryRouter></Toasts></QueryClientProvider>);
  await screen.findByLabelText("About, in one line");
}
const box = (label: string) => screen.getAllByLabelText(new RegExp(`^${label}`))[0] as HTMLInputElement;
const type = (label: string, value: string) => fireEvent.change(box(label), { target: { value } });
const press = async (name: string) => { release = () => {}; fireEvent.click(screen.getByRole("button", { name })); await act(async () => { await Promise.resolve(); }); };
const answer = () => act(async () => { release(); await new Promise((r) => setTimeout(r, 20)); });
const outside = (more: Partial<Project>) => act(async () => { project = { ...project, ...more }; qc.setQueryData(keys.project("acorn"), project); await new Promise((r) => setTimeout(r, 20)); });

describe("words typed while a save is out", () => {
  it("stay in the project form, and what was saved is shown as the server keeps it", async () => {
    await open();
    type("About, in one line", "A notes app"); type("Topics to follow", "notes, apps");
    await press("Save project");
    type("About, in one line", "A notes app for the Mac");
    await answer();
    await waitFor(() => expect(box("Topics to follow").value).toBe("notes\napps"));
    expect(box("About, in one line").value).toBe("A notes app for the Mac");
    expect(screen.getAllByText("Not saved yet")).toHaveLength(1);
    await press("Save project");
    await answer();
    await waitFor(() => expect(screen.queryByText("Not saved yet")).toBeNull());
    expect(project.about).toBe("A notes app for the Mac");
  });
  it("stay when they go back to the old words", async () => {
    await open();
    type("About, in one line", "A notes app");
    await press("Save project");
    type("About, in one line", "Notes");
    await answer();
    expect(await screen.findByText("Not saved yet")).toBeTruthy();
    expect(box("About, in one line").value).toBe("Notes");
  });
  it("stay in a profile card", async () => {
    await open();
    type("Headline", "Makes Acorn");
    await press("Save LinkedIn profile");
    type("Headline", "Makes Acorn, a notes app");
    await answer();
    expect(await screen.findByText("Not saved yet")).toBeTruthy();
    expect(project.profiles.linkedin.headline).toBe("Makes Acorn");
    expect(box("Headline").value).toBe("Makes Acorn, a notes app");
  });
});

describe("a change from somewhere else", () => {
  it("fills only the fields nobody touched here", async () => {
    await open();
    type("About, in one line", "mine");
    await outside({ about: "theirs", topics: ["birds"] });
    await waitFor(() => expect(box("Topics to follow").value).toBe("birds"));
    expect(box("About, in one line").value).toBe("mine");
  });
  it("does not take words whose save failed", async () => {
    await open();
    type("About, in one line", "mine");
    fail = true;
    await press("Save project");
    await answer();
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("No."));
    await outside({ about: "theirs", topics: ["birds"] });
    await waitFor(() => expect(box("Topics to follow").value).toBe("birds"));
    expect(box("About, in one line").value).toBe("mine");
  });
});

it("the setup steps start from the sentence given with the project", () => {
  render(<QueryClientProvider client={new QueryClient()}><Toasts><MemoryRouter initialEntries={["/acorn"]}><Routes><Route path="/:slug" element={<FirstRun project={project} done={() => {}} />} /></Routes></MemoryRouter></Toasts></QueryClientProvider>);
  for (let i = 0; i < 2; i++) fireEvent.click(screen.getByRole("button", { name: "Skip this step" }));
  expect(box("What is it?").value).toBe("Notes");
});
