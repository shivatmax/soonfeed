import { describe, expect, it } from "vitest";
import { xCount } from "@/lib/xcount";
import { hasBold, smartSplit, toggleBold } from "./ops";

const all = (text: string) => toggleBold(text, 0, text.length).text;

describe("bold letters", () => {
  it("makes Latin letters and digits bold, and plain again", () => {
    const got = toggleBold("Acorn 2 is out", 0, 7);
    expect(got.text).toBe("𝗔𝗰𝗼𝗿𝗻 𝟮 is out");
    expect(got.text.slice(got.start, got.end)).toBe("𝗔𝗰𝗼𝗿𝗻 𝟮");
    expect(toggleBold(got.text, got.start, got.end)).toEqual({ text: "Acorn 2 is out", start: 0, end: 7 });
    expect(got.text.normalize("NFKC")).toBe("Acorn 2 is out");
  });
  it("leaves links, tags, mentions, gaps and characters with no bold form", () => {
    const text = "See example.com/a1, https://example.com #acorn @alex a@example.com [NEED: the number] é नमस्ते!";
    expect(all(text)).toBe("𝗦𝗲𝗲 example.com/a1, https://example.com #acorn @alex a@example.com [NEED: the number] é नमस्ते!");
  });
  it("does not reach inside a link from a selection within it", () => {
    const text = "go to example.com";
    expect(toggleBold(text, 9, 12).text).toBe(text);
  });
  it("finishes a half bold selection before undoing it, and counts twice on X", () => {
    expect(all("𝗔b")).toBe("𝗔𝗯");
    expect(hasBold("𝗔𝗯")).toBe(true);
    expect(hasBold("Ab")).toBe(false);
    expect(xCount(all("Ab"))).toBe(4);
  });
});

describe("a line with only ---", () => {
  it("is always a cut, however short the text", () => {
    const got = smartSplit("One\n---\nTwo\n\n  ---  \nThree");
    expect(got.map((c) => c.text)).toEqual(["One", "Two", "Three"]);
    expect(got.map((c) => c.joint + c.text).join("")).toBe("One\n---\nTwo\n\n  ---  \nThree");
  });
  it("makes no empty posts from doubled or outer lines", () => {
    expect(smartSplit("---\nOne\n---\n---\nTwo\n---").map((c) => c.text)).toEqual(["One", "Two"]);
  });
  it("still cuts each piece by length, and leaves --- inside a line alone", () => {
    const long = "A sentence about Acorn. ".repeat(20).trim();
    const got = smartSplit(`${long}\n---\nLast`);
    expect(got.length).toBeGreaterThan(2);
    expect(got.every((c) => xCount(c.text) <= 280)).toBe(true);
    expect(got.at(-1)!.text).toBe("Last");
    expect(smartSplit("a --- b")).toHaveLength(1);
  });
});
