import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Toasts } from "@/ui";
import { blank } from "./ops";
import { PartCard, type PartHandlers } from "./PartCard";

const show = (text: string, platform: "x" | "linkedin" = "linkedin") => {
  const on = { bold: vi.fn(), thread: vi.fn() } as unknown as PartHandlers;
  render(<Toasts><ul><PartCard parts={[{ ...blank("body"), text }]} i={0} platform={platform} readOnly={false} findings={[]} on={on} onFinding={() => {}} register={() => {}} /></ul></Toasts>);
  return on;
};
const bold = () => { fireEvent.click(screen.getByRole("button", { name: "Actions for Post" })); fireEvent.click(screen.getByRole("menuitem", { name: "Bold" })); };

describe("a part", () => {
  it("makes the selected words bold from its menu", () => {
    const on = show("Acorn is out");
    (screen.getByRole("textbox") as HTMLTextAreaElement).setSelectionRange(0, 5);
    bold();
    expect(on.bold).toHaveBeenCalledWith(expect.any(String), 0, 5);
    expect(screen.queryByText(/look-alike/)).toBeNull();
  });
  it("asks for a selection first", () => {
    const on = show("Acorn is out");
    (screen.getByRole("textbox") as HTMLTextAreaElement).setSelectionRange(2, 2);
    bold();
    expect(on.bold).not.toHaveBeenCalled();
    expect(screen.getByText("Select some words first, then choose Bold.")).toBeTruthy();
  });
  it("says what bold letters cost once there are some", () => {
    show("𝗔𝗰𝗼𝗿𝗻 is out");
    expect(screen.getByText(/look-alike/).textContent).toContain("on X each counts as two");
  });
  it("offers to split at --- lines on X", () => {
    const on = show("One\n---\nTwo", "x");
    fireEvent.click(screen.getByRole("button", { name: "Split into 2 posts" }));
    expect(on.thread).toHaveBeenCalledWith(0);
  });
});
