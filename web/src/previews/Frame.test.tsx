import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FeedPost } from "./index";
import { DeviceFrame, fit } from "./Frame";

const profiles = {
  linkedin: { name: "Alex Rivera", headline: "Building Acorn", avatar: "", url: "" },
  x: { name: "Alex Rivera", handle: "alexbuilds", avatar: "", verified: false },
};
const show = (platform: "linkedin" | "x", device: "phone" | "desktop") => render(
  <DeviceFrame platform={platform} device={device} theme="light" profiles={profiles} slug="demo" clock="09:30">
    <FeedPost platform={platform} parts={[{ role: "body", text: "Hello", delay_min: 0, media: [] }]} profiles={profiles} slug="demo" postedMs={null} atMs={0} device={device} />
  </DeviceFrame>).container;

afterEach(() => vi.unstubAllGlobals());

describe.each(["linkedin", "x"] as const)("%s frames", (platform) => {
  const site = platform === "x" ? "X" : "LinkedIn";
  it("a phone and a computer are different places around the same post", () => {
    const phone = show(platform, "phone"), desk = show(platform, "desktop");
    screen.getByRole("group", { name: `${site} on a phone` });
    screen.getByRole("group", { name: `${site} on a computer` });
    expect(phone.querySelector(".pf-status")!.textContent).toBe("09:30");
    expect(phone.querySelector(".pf-tabs")).toBeTruthy();
    expect(phone.querySelector(".pf-address")).toBeNull();
    expect(desk.querySelector(".pf-address")!.textContent).toBe(platform === "x" ? "x.com/home" : "linkedin.com/feed");
    expect(desk.querySelector(".pf-tabs, .pf-status")).toBeNull();
    for (const c of [phone, desk]) expect(c.querySelectorAll("article")).toHaveLength(1);
  });
  it("the page around the post is a drawing: nothing to press, nothing read out, no invented people or numbers", () => {
    for (const device of ["phone", "desktop"] as const) {
      const c = show(platform, device);
      for (const e of c.querySelectorAll(".pf-status, .pf-top, .pf-tabs, .pf-browser, .pf-left, .pf-right")) expect(e.closest("[aria-hidden=true]")).toBeTruthy();
      expect(c.querySelector("a, button")).toBeNull();
      expect(c.textContent!.replace("09:30", "")).not.toMatch(/\d|follower|trending|promoted/i);
    }
  });
});

it("shows the top again when another post is the newest, and otherwise keeps your place", () => {
  const frame = (newest: number, word: string) => <DeviceFrame platform="x" device="phone" profiles={profiles} slug="demo" newest={newest}><p>{word}</p></DeviceFrame>;
  const { container, rerender } = render(frame(1, "a")), view = container.querySelector(".pf-view")!;
  view.scrollTop = 300;
  rerender(frame(1, "b"));
  expect(view.scrollTop).toBe(300);
  rerender(frame(2, "b"));
  expect(view.scrollTop).toBe(0);
});

describe("a computer in a small space", () => {
  it("drops the sides before it shrinks, and never grows", () => {
    for (const p of ["linkedin", "x"] as const) {
      expect(fit(p, 1240)).toEqual({ sides: 2, zoom: 1 });
      expect(fit(p, 820)).toEqual({ sides: 1, zoom: 1 });
      expect(fit(p, 340).sides).toBe(0);
      expect(fit(p, 340).zoom).toBeLessThan(0.65);
      let last = 0;
      for (let w = 200; w < 1500; w += 20) { const f = fit(p, w); expect(f.zoom).toBeLessThanOrEqual(1); expect(f.sides).toBeGreaterThanOrEqual(last); last = f.sides; }
    }
  });
  it("follows the space it has", () => {
    let tell: () => void = () => {};
    vi.stubGlobal("ResizeObserver", class { constructor(f: () => void) { tell = f; } observe() {} disconnect() {} });
    const wide = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1240);
    const c = show("linkedin", "desktop");
    expect(c.querySelector(".pf-right")).toBeTruthy();
    wide.mockReturnValue(340);
    act(() => tell());
    expect(c.querySelector(".pf-right, .pf-left")).toBeNull();
    wide.mockRestore();
  });
});
