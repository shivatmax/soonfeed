import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Words } from "./Words";

afterEach(() => vi.restoreAllMocks());
const tall = (own: number) => vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(own);

it("words that fit are shown as written, with nothing more to press", () => {
  render(<Words text={"One\n\nTwo"} lines={2} name="it" />);
  expect(screen.getByText(/One/).textContent).toBe("One\n\nTwo");
  expect(screen.queryByRole("button")).toBeNull();
  cleanup();
  tall(500);
  render(<Words text={"One\n\nTwo"} lines={2} name="it" />);
  expect(screen.getByText(/One/).textContent).toBe("One\nTwo");
  expect(screen.getByRole("button", { name: "Show all of it" }).textContent).toBe("Show all");
});
