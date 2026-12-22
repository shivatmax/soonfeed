import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Markdown, safeUrl } from "./markdown";

const draw = (text: string) => render(<Markdown text={text} />).container.firstElementChild!;

describe("memory reading view", () => {
  it("never runs or builds HTML from the file", () => {
    const el = draw('# <img src=x onerror=alert(1)>\n\n<script>alert(1)</script>\n\n| <b>a</b> |\n|---|\n| <iframe> |');
    expect(el.querySelector("img, script, iframe, b")).toBeNull();
    expect(el.textContent).toContain("<script>alert(1)</script>");
  });
  it.each(["javascript:alert(1)", "JAVASCRIPT:alert(1)", "data:text/html,x", "vbscript:x", "//evil.example", "/local", "file:///etc/passwd", " javascript:x"])(
    "refuses the link %s", (url) => {
      expect(safeUrl(url)).toBeNull();
      expect(draw(`[press](${url})`).querySelector("a")).toBeNull();
    });
  it("keeps web links, opened apart", () => {
    const a = [...draw("[Acorn](https://example.com/a_(b)) and http://example.com/x.").querySelectorAll("a")];
    expect(a.map((x) => x.getAttribute("href"))).toEqual(["https://example.com/a_(b)", "http://example.com/x"]);
    expect(a[0]!.getAttribute("rel")).toBe("noopener noreferrer");
  });
  it("nests lists and keeps wrapped lines", () => {
    const el = draw("- one\n  - two\n    1. three\n  - four\n- five\n  that wraps");
    expect(el.querySelectorAll(":scope > ul > li")).toHaveLength(2);
    expect(el.querySelectorAll(":scope > ul > li > ul > li")).toHaveLength(2);
    expect(el.querySelector("ul ul ol li")!.textContent).toBe("three");
    expect(el.querySelectorAll(":scope > ul > li")[1]!.textContent).toBe("five that wraps");
  });
  it("draws headings, bold, code, tables", () => {
    const el = draw("# Facts\n\nIt is **really `free`**.\n\n```\n**not bold**\n```\n\n| a | b |\n| - | - |\n| 1 |");
    expect(el.querySelector("h2")!.textContent).toBe("Facts");
    expect(el.querySelector("strong code")!.textContent).toBe("free");
    expect(el.querySelector("pre")!.textContent).toBe("**not bold**");
    expect(el.querySelectorAll("td")).toHaveLength(2);
  });
  it("copes with odd input", () => {
    for (const text of ["", "```", "-", "|", "1.", "> ", "**", "[x](", "  indented\n- a"]) expect(() => draw(text)).not.toThrow();
  });
});
