import { describe, expect, it } from "vitest";
import { xCount } from "@/lib/xcount";
import { wordDiff } from "./diff";
import { type DPart, mergeUp, move, rawTitle, removeAt, insertAt, smartSplit, splitAt } from "./ops";

const media = (id: number) => ({ asset_id: id, alt_text: `alt ${id}`, poster_asset_id: null, asset: null, poster: null });
const part = (k: string, text: string, more: Partial<DPart> = {}): DPart => ({ k, role: "reply", text, delay_min: 0, media: [], ...more });
const thread = () => [part("a", "One.\n\nTwo.", { role: "body", media: [media(1)] }), part("b", "Three", { delay_min: 60, media: [media(2)] }), part("c", "Four 👩‍👩‍👧")];
const content = (p: DPart[]) => p.map(({ role, text, delay_min, media: m }) => ({ role, text, delay_min, m: m.map((x) => x.asset_id) }));

describe("split, merge, reorder", () => {
  it("split then merge gives back the same words and files", () => {
    for (const pos of [6, 4, 2]) {
      const split = splitAt(thread(), 0, pos);
      expect(split).toHaveLength(4);
      expect(split[0]!.media.map((m) => m.asset_id)).toEqual([1]);
      expect(content(mergeUp(split, 1).parts)).toEqual(content(thread()));
    }
  });
  it("merge keeps both files and the earlier delay", () => {
    const m = mergeUp(thread(), 2);
    expect(content(m.parts)[1]).toEqual({ role: "reply", text: "Three\n\nFour 👩‍👩‍👧", delay_min: 60, m: [2] });
    expect(m.at).toBe("Three\n\n".length);
  });
  it("reorder keeps text and media, and the first is the body", () => {
    const moved = move(thread(), 1, 0);
    expect(content(moved)).toEqual([{ role: "body", text: "Three", delay_min: 0, m: [2] }, { role: "reply", text: "One.\n\nTwo.", delay_min: 0, m: [1] }, { role: "reply", text: "Four 👩‍👩‍👧", delay_min: 0, m: [] }]);
    const t = thread();
    expect(content(insertAt(removeAt(t, 2), 2, t[2]!))).toEqual(content(t));
  });
  it("tells a typed title from a borrowed first line", () => {
    expect(rawTitle({ title: "Hi there", parts: [part("a", "\nHi there \nmore")] })).toBe("");
    expect(rawTitle({ title: "Mine", parts: [part("a", "Hi")] })).toBe("Mine");
  });
});

describe("smart split", () => {
  const url = "https://example.com/a/very/long/path.with.dots/that-goes-on?q=one. two";
  it("cuts at sentence or paragraph ends, under the limit, losing nothing", () => {
    const text = Array.from({ length: 30 }, (_, i) => `Sentence number ${i} says a thing.`).join(" ");
    const chunks = smartSplit(text);
    expect(chunks.length).toBeGreaterThan(2);
    for (const c of chunks) { expect(xCount(c.text)).toBeLessThanOrEqual(280); expect(c.text).toMatch(/\.$/); }
    expect(chunks.map((c) => c.joint + c.text).join("")).toBe(text);
  });
  it("never cuts a link or an emoji", () => {
    for (let pad = 230; pad < 290; pad++) {
      const text = `${"a ".repeat(pad / 2)}${url.split(" ")[0]} and ${"👩‍👩‍👧".repeat(10)} end.`;
      const chunks = smartSplit(text);
      expect(chunks.map((c) => c.joint + c.text).join("")).toBe(text);
      expect(chunks.filter((c) => c.text.includes(url.split(" ")[0]!))).toHaveLength(1);
      for (const c of chunks) { expect(xCount(c.text)).toBeLessThanOrEqual(280); expect(c.text).not.toMatch(/^‍|‍$|\p{Surrogate}/u); }
    }
    const solid = "👩‍👩‍👧".repeat(200), c = smartSplit(solid);
    expect(c.map((x) => x.text).join("")).toBe(solid);
    for (const x of c) expect(x.text.length % "👩‍👩‍👧".length).toBe(0);
  });
});

describe("word diff", () => {
  it("marks only the words that changed", () => {
    const bits = wordDiff("A quick brown fox.", "A slow brown fox!");
    expect(bits.filter((b) => b.op === "out").map((b) => b.text)).toEqual(["quick", "."]);
    expect(bits.filter((b) => b.op === "in").map((b) => b.text)).toEqual(["slow", "!"]);
    expect(bits.filter((b) => b.op !== "out").map((b) => b.text).join("")).toBe("A slow brown fox!");
    expect(bits.filter((b) => b.op !== "in").map((b) => b.text).join("")).toBe("A quick brown fox.");
  });
  it("handles nothing on one side", () => {
    expect(wordDiff("", "new")).toEqual([{ op: "in", text: "new" }]);
    expect(wordDiff("same", "same")).toEqual([{ op: "same", text: "same" }]);
  });
});
