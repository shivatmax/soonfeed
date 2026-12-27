import { fireEvent, render } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { expect, it } from "vitest";
import { useShortcuts } from "./shortcuts";

const Keys = () => { useShortcuts("acorn"); return null; };

it("G then a letter goes to a place, and T alone opens Feed", () => {
  const router = createMemoryRouter([{ path: "/:slug/:place", element: <Keys /> }], { initialEntries: ["/acorn/library"] });
  render(<RouterProvider router={router} />);
  const press = (...keys: string[]) => { for (const key of keys) fireEvent.keyDown(document.body, { key, code: `Key${key.toUpperCase()}` }); return router.state.location.pathname; };
  expect(press("g", "d")).toBe("/acorn/drafts");
  expect(press("g", "c")).toBe("/acorn/calendar");
  expect(press("g", "t")).toBe("/acorn/today");
  expect(press("t")).toBe("/acorn/then");
  expect(press("t")).toBe("/acorn/today");
});
