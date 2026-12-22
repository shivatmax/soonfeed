import { describe, expect, it } from "vitest";
import { cardRequest, emptyCard, scene, sceneRequest, scenesFrom } from "./api";

describe("make requests", () => {
  it("sends only the fields of the chosen card", () => {
    const form = { ...emptyCard(), template: "checklist" as const, text: { title: "T", quote: "left over" }, items: "one\n\n two " };
    expect(cardRequest(form, "dark", ["1x1"])).toEqual({ template: "checklist", theme: "dark", sizes: ["1x1"], fields: { title: "T", items: ["one", "two"] } });
  });
  it("drops empty carousel pages and keeps picture numbers", () => {
    const form = { ...emptyCard(), template: "carousel" as const, pages: [{ heading: "a", body: "" }, { heading: " ", body: "" }] };
    expect(cardRequest(form, "light", ["4x5"]).fields.pages).toEqual([{ heading: "a", body: "" }]);
    expect(cardRequest({ ...emptyCard(), template: "screenshot", pics: { image_id: 3 } }, "light", ["1x1"]).fields.image_id).toBe(3);
  });
  it("sends a scene with only what its kind has", () => {
    expect(sceneRequest(scene("title", { text: "Hi", caption: "not for titles", asset_id: 4 }))).toEqual({ kind: "title", text: "Hi" });
    expect(sceneRequest(scene("image", { asset_id: 4, seconds: "3.5" }))).toEqual({ kind: "image", asset_id: 4, seconds: 3.5 });
  });
  it("fills the form from a plan", () => {
    expect(scenesFrom({ scenes: [{ kind: "end", text: "Go", seconds: 2 }] })[0]).toMatchObject({ kind: "end", text: "Go", seconds: "" });
  });
});
