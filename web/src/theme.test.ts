import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { hourColour, PARTS, partOf, skyAt } from "./lib/sky";

const css = readFileSync("src/styles/tokens.css", "utf8");
const [light = "", dark = ""] = css.split(':root[data-theme="dark"]');
const read = (block: string) => Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6});/gi)].map((m) => [m[1], m[2]!]));
const lum = (h: string) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as [number, number, number]; return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p) as [number, number]; return (x + 0.05) / (y + 0.05); };
/** What a see-through tint looks like on a colour. */
const over = (rgba: string, bg: string) => { const a = parseInt(rgba.slice(7, 9), 16) / 255; return "#" + [1, 3, 5].map((i) => Math.round(parseInt(rgba.slice(i, i + 2), 16) * a + parseInt(bg.slice(i, i + 2), 16) * (1 - a)).toString(16).padStart(2, "0")).join(""); };
const L = read(light), themes = { light: L, dark: { ...L, ...read(dark) } };
const HOURS = Array.from({ length: 24 * 12 }, (_, i) => i / 12); // the app rounds to five minutes, so this is every sky there is

const fixed: [string, string][] = [["on-sun", "sun"], ["on-sun", "sun-hover"], ["on-plan", "plan"], ["bad", "bad-bg"], ["paper", "night"], ["night", "moon"], ...PARTS.map((p): [string, string] => [`on-part-${p.id}`, `part-${p.id}`])];
/** On the page, on cards and on quiet beds, whatever the hour. */
const text = ["ink", "ink-2", "bad", "warn"], shapes = ["edge", "focus"];

for (const [name, t] of Object.entries(themes)) {
  const isDark = name === "dark", tint = (isDark ? dark : light).match(/--tint:\s*(#[0-9a-f]{8})/i)![1]!;
  describe(name, () => {
    it.each(fixed)("%s on %s is readable (4.5:1)", (a, b) => expect(ratio(t[a]!, t[b]!)).toBeGreaterThanOrEqual(4.5));
    const worst = (pairs: (s: ReturnType<typeof skyAt>) => [string, string][]) => HOURS.map((h) => ({ h, low: Math.min(...pairs(skyAt(h, isDark)).map(([a, b]) => ratio(a, b))) })).sort((a, b) => a.low - b.low)[0]!;
    it.each(text)("%s is readable on the ground, cards and beds at every hour", (k) => expect(worst((s) => [s.ground, s.surface, s.sunken].map((bg) => [t[k]!, bg]))).toMatchObject({ low: expect.toSatisfy((n: number) => n >= 4.5) }));
    it("ink is readable on a tint", () => expect(worst((s) => [s.ground, s.surface].map((bg) => [t.ink!, over(tint, bg)])).low).toBeGreaterThanOrEqual(4.5));
    it("the ink button's words are readable", () => expect(worst((s) => [[s.surface, t.ink!]]).low).toBeGreaterThanOrEqual(4.5));
    it("words on the sky are readable on every ring", () => expect(worst((s) => s.rings.map((r) => [s.on, r]))).toMatchObject({ low: expect.toSatisfy((n: number) => n >= 4.5) }));
    it("a chosen tab in the sky is readable", () => expect(worst((s) => [[s.onInverse, s.on]]).low).toBeGreaterThanOrEqual(4.5));
    it("paper is readable on the bar and rail", () => expect(worst((s) => [[t.paper!, s.front]])).toMatchObject({ low: expect.toSatisfy((n: number) => n >= 4.5) }));
    it.each(shapes)("%s shows on the ground and cards (3:1)", (k) => expect(worst((s) => [s.ground, s.surface].map((bg) => [t[k]!, bg]))).toMatchObject({ low: expect.toSatisfy((n: number) => n >= 3) }));
  });
}

it("every hour belongs to one part of the day", () => {
  expect([0, 4.99, 5, 10.9, 11, 15, 18, 21.9, 22, 23.9].map((h) => partOf(h).id)).toEqual(["night", "night", "morning", "morning", "midday", "late", "evening", "evening", "night", "night"]);
  for (const p of PARTS) expect(partOf(Number(p.at.slice(0, 2)) + Number(p.at.slice(3)) / 60).id).toBe(p.id);
});
it("midnight joins up", () => { for (const d of [true, false]) expect(skyAt(24, d)).toEqual(skyAt(0, d)); expect(hourColour(24)).toBe(hourColour(0)); });
