import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { factsEmpty, fillFacts, goldName, mark, unfilled } from "./memoryFiles";

const starter = (n: string) => readFileSync(`../starter/memory/${n}`, "utf8");

describe("memory files", () => {
  it("marks gaps gently", () => {
    expect(unfilled("# Title\n\n-\n1.\n- What bores them:\n[NEED: x]")).toBe(true);
    expect(mark("Real words. [NEED: a] [NEED: b]")).toBe("2 gaps to fill");
    expect(mark("Real words.")).toBe("");
  });
  it("names gold posts safely and never twice", () => {
    expect(goldName("Our launch: v2!", [], "2030-01-01")).toBe("gold/our-launch-v2.md");
    expect(goldName("../../x", ["gold/x.md"], "2030-01-01")).toBe("gold/x-2.md");
    expect(goldName("🎉", [], "2030-01-01")).toBe("gold/post-2030-01-01.md");
  });
  it("fills the starter facts without losing the rest", () => {
    const text = starter("facts.md");
    expect(factsEmpty(text)).toBe(true);
    const out = fillFacts(text, { what: "A notes app.", does: "Saves notes\n- Finds them", links: "" });
    expect(factsEmpty(out)).toBe(false);
    expect(out).toContain("## What it is\n\nA notes app.\n\n## What it does (true today)\n\n- Saves notes\n- Finds them\n");
    expect(out).toContain("## Do not claim");
    expect(out).toContain("## Links");
    const more = fillFacts(out, { what: "", does: "Syncs", links: "https://example.com" });
    expect(more).toContain("- Saves notes\n- Finds them\n- Syncs");
    expect(more).toContain("A notes app.");
  });
});
