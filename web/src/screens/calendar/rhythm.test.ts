import { describe, expect, it } from "vitest";
import { post, withPicture } from "./fixtures";
import { rhythmHints } from "./rhythm";

const tz = "Asia/Kolkata";
const hints = (...posts: Parameters<typeof rhythmHints>[0]) => Object.fromEntries(rhythmHints(posts, tz));
describe("rhythm", () => {
  it("notes a second LinkedIn post in a day", () => expect(hints(post({ id: 1, local_time: "09:00" }), post({ id: 2 }))).toEqual({ 2: ["Second LinkedIn post this day"] }));
  it("notes X posts under an hour apart, not an hour", () => {
    expect(hints(post({ id: 1, platform: "x", local_time: "09:00" }), post({ id: 2, platform: "x", local_time: "09:40" }))).toEqual({ 2: ["40 min after the X post before it"] });
    expect(hints(post({ id: 1, platform: "x", local_time: "09:00" }), post({ id: 2, platform: "x", local_time: "10:00" }))).toEqual({});
  });
  it("notes the same picture twice in a row on one platform only", () => {
    const a = post({ id: 1, local_date: "2027-01-05", parts: withPicture(3) });
    expect(hints(a, post({ id: 2, local_date: "2027-01-06", parts: withPicture(3) }))).toEqual({ 2: ["Same picture as the post before"] });
    expect(hints(a, post({ id: 2, platform: "x", local_date: "2027-01-06", parts: withPicture(3) }))).toEqual({});
  });
  it("notes a campaign gap over 4 days", () => {
    const a = post({ id: 1, sequence_id: 1, local_date: "2027-01-05" });
    expect(hints(a, post({ id: 2, sequence_id: 1, local_date: "2027-01-09" }))).toEqual({});
    expect(hints(a, post({ id: 2, sequence_id: 1, local_date: "2027-01-10" }))).toEqual({ 2: ["5 days since the last post in this campaign"] });
  });
  it("says nothing on posted or set aside posts", () => expect(hints(post({ id: 1, local_time: "09:00" }), post({ id: 2, status: "published" }), post({ id: 3, state: "skipped" }))).toEqual({}));
});
