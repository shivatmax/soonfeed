import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PARTS, partOf } from "./lib/dayparts";
import { moonAt, skyAt, sunAt } from "./lib/sky";

const css = readFileSync("src/styles/tokens.css", "utf8"), backdrop = readFileSync("src/shell/backdrop.css", "utf8"), calendar = readFileSync("src/screens/calendar/calendar.css", "utf8");
/** The sun or moon as painted in a theme. */
const disc = (name: string, orb: "sun" | "moon") => backdrop.match(new RegExp(`^${name === "dark" ? '\\[data-theme="dark"\\] ' : ""}\\.sky-${orb} i \\{ background: (#[0-9a-f]{6})`, "m"))![1]!;
const [light = "", dark = ""] = css.split(':root[data-theme="dark"]');
const read = (block: string) => Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6});/gi)].map((m) => [m[1], m[2]!]));
const lum = (h: string) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as [number, number, number]; return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p) as [number, number]; return (x + 0.05) / (y + 0.05); };
/** What a see-through tint looks like on a colour. */
const over = (rgba: string, bg: string) => { const a = parseInt(rgba.slice(7, 9), 16) / 255; return "#" + [1, 3, 5].map((i) => Math.round(parseInt(rgba.slice(i, i + 2), 16) * a + parseInt(bg.slice(i, i + 2), 16) * (1 - a)).toString(16).padStart(2, "0")).join(""); };
const L = read(light), themes = { light: L, dark: { ...L, ...read(dark) } };

const grounds = ["ground", "surface", "sunken"];
const text: [string, string][] = [
  ...["ink", "ink-2", "accent-ink", "good", "warn", "bad"].flatMap((k) => grounds.map((g): [string, string] => [k, g])),
  ["accent-ink", "accent-bg"], ["good", "good-bg"], ["warn", "warn-bg"], ["bad", "bad-bg"],
  ...["accent-bg", "good-bg", "warn-bg", "bad-bg"].map((g): [string, string] => ["ink", g]),
  ["on-accent", "accent"], ["on-accent", "accent-hover"], ["paper", "night"],
];
const HOURS = Array.from({ length: 24 * 12 }, (_, i) => i / 12); // the app rounds to five minutes at most
const shapes = ["edge", "focus", "accent"].flatMap((k) => ["ground", "surface"].map((g): [string, string] => [k, g]));

for (const [name, t] of Object.entries(themes)) {
  const tint = (name === "dark" ? dark : light).match(/--tint:\s*(#[0-9a-f]{8})/i)![1]!;
  describe(name, () => {
    it.each(text)("%s on %s is readable (4.5:1)", (a, b) => expect(ratio(t[a]!, t[b]!)).toBeGreaterThanOrEqual(4.5));
    it.each(grounds)("words on a tint over %s are readable", (g) => { for (const k of ["ink", "ink-2"]) expect(ratio(t[k]!, over(tint, t[g]!))).toBeGreaterThanOrEqual(4.5); });
    it.each(shapes)("%s shows on %s (3:1)", (a, b) => expect(ratio(t[a]!, t[b]!)).toBeGreaterThanOrEqual(3));
    it.each(["ink", "ink-2", "accent-ink", "good", "warn", "bad"])("%s is readable on the sky and hills at every hour", (k) => {
      const low = HOURS.flatMap((h) => skyAt(h, name === "dark").map((bg) => ({ h, bg, low: ratio(t[k]!, bg) }))).sort((a, b) => a.low - b.low)[0]!;
      expect(low).toMatchObject({ low: expect.toSatisfy((n: number) => n >= 4.5) });
    });
    it("words on the see-through menu are readable at every hour", () => {
      const glass = (name === "dark" ? dark : light).match(/--glass:\s*(#[0-9a-f]{8})/i)![1]!;
      for (const h of HOURS) for (const bg of skyAt(h, name === "dark")) expect(ratio(t["ink-2"]!, over(glass, bg))).toBeGreaterThanOrEqual(4.5);
    });
    it("words on a calendar row are readable", () => { for (const p of PARTS) for (const k of ["ink", "ink-2", "accent-ink"]) expect(ratio(t[k]!, over(t[`part-${p.id}`]! + "1c", t.surface!))).toBeGreaterThanOrEqual(4.5); });
    it.each(["sun", "moon"] as const)("words that cross the %s are readable", (orb) => { for (const k of ["ink", "ink-2"]) expect(ratio(t[k]!, disc(name, orb))).toBeGreaterThanOrEqual(4.5); });
    it("an open slot never looks like a past one", () => {
      const past = t[calendar.match(/\.cal-past\.cal-slot \{ background: var\(--([\w-]+)\)/)![1]!]!, rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
      for (const p of PARTS) { const open = rgb(over(t[`part-${p.id}`]! + "1c", t.surface!)); expect({ part: p.id, apart: rgb(past).reduce((sum, c, i) => sum + Math.abs(c - open[i]!), 0) }).toMatchObject({ apart: expect.toSatisfy((n: number) => n >= 20) }); }
    });
    it("words on a calendar leaf and the menu's icons are readable", () => {
      const mix = (k: string, share: number) => over(t[k]! + Math.round(share * 255).toString(16), t.surface!);
      for (const p of PARTS) expect(ratio(t.ink!, mix(`part-${p.id}`, 0.46))).toBeGreaterThanOrEqual(4.5);
      for (const k of [...PARTS.map((p) => `part-${p.id}`), "moss", "edge"]) for (const share of [0.26, 0.68]) expect({ k, share, r: ratio(t.ink!, mix(k, share)) }).toMatchObject({ r: expect.toSatisfy((n: number) => n >= 3) });
    });
    it("words that cross a pine are readable at every hour", () => {
      for (const h of HOURS) { const near = skyAt(h, name === "dark")[4]; for (const k of ["ink", "ink-2"]) expect(ratio(t[k]!, over((name === "dark" ? "#ffffff" : "#1f2733") + (name === "dark" ? "14" : "12"), near))).toBeGreaterThanOrEqual(4.5); }
    });
    it("has a dot colour for each part of the day", () => { for (const p of PARTS) expect(t[`part-${p.id}`]).toMatch(/^#/); });
  });
}

it("what you press is 44px for a thumb, and smaller only for a mouse", () => {
  expect([...css.matchAll(/(@media[^{]*\{[^{]*)?:?[^{}]*\{[^{}]*--ctl: (\d+)px/g)].map((m) => [m[1]?.match(/@media ([^{]*) \{/)?.[1], m[2]])).toEqual([[undefined, "44"], ["(hover: hover) and (pointer: fine)", "36"]]);
  const ui = readFileSync("src/ui/ui.css", "utf8");
  for (const c of [".btn", ".input"]) expect(ui.match(new RegExp(`^\\${c} \\{[^}]*`, "m"))![0]).toContain("min-height: var(--ctl)");
});

it("every hour belongs to one part of the day", () => {
  expect([0, 4.99, 5, 10.9, 11, 15, 18, 21.9, 22, 23.9].map((h) => partOf(h).id)).toEqual(["night", "night", "morning", "morning", "midday", "late", "evening", "evening", "night", "night"]);
  for (const p of PARTS) expect(partOf(Number(p.at.slice(0, 2)) + Number(p.at.slice(3)) / 60).id).toBe(p.id);
});

it("the sky moves without a jump, and midnight joins up", () => {
  for (const d of [true, false]) {
    expect(skyAt(24, d)).toEqual(skyAt(0, d));
    for (const h of HOURS) skyAt(h, d).forEach((c, i) => expect(Math.abs(lum(c) - lum(skyAt(h + 1 / 12, d)[i]!))).toBeLessThan(0.02));
  }
});
it("the sun is up by day and the moon by night, never both high", () => {
  expect([sunAt(12.5).seen, moonAt(12.5).seen, sunAt(0.5).seen, moonAt(0.5).seen]).toEqual([1, 0, 0, 1]);
  for (const h of HOURS) expect(Math.min(sunAt(h).seen, moonAt(h).seen)).toBeLessThan(0.01);
});
