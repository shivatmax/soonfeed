import { describe, expect, it, vi } from "vitest";
import type { PostActions } from "@/lib/data";
import { planDrop } from "./dropRules";
import type { Post, PostChanges } from "@/lib/types";
import { NOW, post } from "./fixtures";
import { handAgain, makeMoves } from "./useMove";

function setup(after: Partial<Post> = {}) {
  const actions = { update: vi.fn(async (_id: number, _changes: PostChanges) => after), handOver: vi.fn(async () => ({})), approve: vi.fn(async (_id: number, _onlyIf?: (p: Post) => boolean) => ({})), duplicate: vi.fn(async () => post({ id: 9, local_date: null, local_time: null })), remove: vi.fn(async () => {}), restore: vi.fn(async () => ({})) };
  const said: { text: string; run?: () => unknown }[] = [], fail = vi.fn();
  const moves = makeMoves(actions as unknown as PostActions, (text, action) => said.push({ text, run: action?.run }), fail, () => "Asia/Kolkata", () => NOW);
  return { actions, said, fail, moves };
}
const ctx = { projectTz: "Asia/Kolkata", now: NOW };

describe("moves and Undo", () => {
  it("says where it went and Undo restores exactly the old day, time and zone", async () => {
    const { actions, said, moves } = setup(), p = post({ tz: "America/New_York", local_time: "08:15" });
    await moves.apply(p, planDrop(p, { kind: "day", day: "2027-01-07" }, ctx));
    expect(said[0]!.text).toMatch(/^Moved to Thu,? 7 Jan 08:15 New York$/);
    await said[0]!.run!();
    expect(actions.update).toHaveBeenLastCalledWith(1, { local_date: "2027-01-05", local_time: "08:15", tz: "America/New_York" });
    await said[0]!.run!();
    expect(actions.update).toHaveBeenCalledTimes(2);
  });
  it("undoes unscheduling, and hands a handed over post back", async () => {
    const { actions, said, moves } = setup(post({ status: "approved" }));
    await moves.apply(post({ status: "handed_over" }), { kind: "tray", copy: false });
    expect(actions.update).toHaveBeenLastCalledWith(1, { local_date: null, local_time: null });
    expect(said[0]!.text).toContain("scheduler too");
    await said[0]!.run!();
    expect(actions.update).toHaveBeenLastCalledWith(1, { local_date: "2027-01-05", local_time: "21:30", tz: "Asia/Kolkata" });
    expect(actions.handOver).toHaveBeenCalledWith(1);
  });
  it("offers no Undo back to a time that has passed", async () => {
    const { said, moves } = setup(), p = post({ local_date: "2027-01-01" });
    await moves.apply(p, planDrop(p, { kind: "day", day: "2027-01-07" }, ctx));
    expect(said[0]!.run).toBeUndefined();
  });
  it("only says why when refused, and reports a failed save", async () => {
    const { actions, said, fail, moves } = setup();
    expect(await moves.apply(post(), { kind: "no", reason: "That day has passed" })).toBe(false);
    expect(actions.update).not.toHaveBeenCalled();
    actions.update.mockRejectedValueOnce(new Error("no"));
    expect(await moves.apply(post(), { kind: "tray", copy: false })).toBe(false);
    expect(fail).toHaveBeenCalled();
    expect(said).toHaveLength(1);
  });
  it("copies, and leaves nothing behind if the copy can't be timed", async () => {
    const { actions, said, moves } = setup();
    await moves.apply(post(), { kind: "copy", local_date: "2027-01-07", local_time: "21:30", ms: 0, label: "Thu" });
    expect(actions.update).toHaveBeenLastCalledWith(9, { local_date: "2027-01-07", local_time: "21:30" });
    await said[0]!.run!();
    expect(actions.remove).toHaveBeenCalledWith(9);
    actions.update.mockRejectedValueOnce(new Error("no"));
    actions.remove.mockClear();
    await moves.apply(post(), { kind: "copy", local_date: "2027-01-07", local_time: "21:30", ms: 0, label: "Thu" });
    expect(actions.remove).toHaveBeenCalledWith(9);
  });
  it("Undo brings back a deleted post", async () => {
    const { actions, said, moves } = setup();
    await moves.remove(post());
    await said[0]!.run!();
    expect(actions.restore).toHaveBeenCalledWith(1);
  });
});

describe("Undo of Set aside", () => {
  const yes = { approved_at: "2027-01-01T00:00:00Z", version: 4 }, was = post({ ...yes, status: "handed_over", handed_over_at: "2027-01-02T00:00:00Z" });
  const run = async (before: Post, after: Partial<Post> = {}) => {
    const { actions, said, moves } = setup({ ...before, status: "draft", version: 6, ...after });
    await moves.setAside(before);
    await said[0]!.run!();
    expect(actions.update).toHaveBeenLastCalledWith(1, { status: "draft" });
    return { approve: actions.approve, did: [actions.approve.mock.calls.length, actions.handOver.mock.calls.length] };
  };
  it("puts the yes back, and the handed over mark, when nothing changed", async () => {
    expect((await run(post({ ...yes, status: "approved" }))).did).toEqual([1, 0]);
    expect((await run(was)).did).toEqual([1, 1]);
  });
  it("leaves a draft when the words changed while it was set aside", async () => {
    expect((await run(post({ ...yes, status: "approved" }), { changed_since_approved: true })).did).toEqual([0, 0]);
    expect((await run(was, { changed_since_approved: true })).did).toEqual([0, 0]);
    expect((await run(was, { approved_at: "2027-01-03T00:00:00Z" })).did).toEqual([0, 0]); // other words were approved since
  });
  it("does not say the platform has a time it never got", async () => {
    expect((await run(was, { scheduled_at: "2027-01-06T16:00:00Z" })).did).toEqual([1, 0]);
  });
  it("approves only the copy it looked at", async () => {
    const onlyIf = (await run(was)).approve.mock.calls[0]![1]!;
    expect([onlyIf(post({ version: 6 })), onlyIf(post({ version: 7 }))]).toEqual([true, false]);
  });
});

describe("handing over again after an Undo", () => {
  const was = post({ status: "handed_over", approved_at: "2027-01-01T00:00:00Z", handed_over_at: "2027-01-02T00:00:00Z" });
  const run = async (after: Partial<Post>, before = was) => {
    const { actions } = setup();
    await handAgain(actions as unknown as PostActions, [before], [{ ...before, status: "approved", ...after }]);
    return actions.handOver.mock.calls.length;
  };
  it("only when the platform still has exactly this post at this time", async () => {
    expect(await run({})).toBe(1);
    expect(await run({ scheduled_at: "2027-01-06T16:00:00Z" })).toBe(0);
    expect(await run({ approved_at: "2027-01-03T00:00:00Z" })).toBe(0);
    expect(await run({ handed_over_at: "2027-01-03T00:00:00Z" })).toBe(0);
    expect(await run({ status: "draft" })).toBe(0);
    expect(await run({}, { ...was, status: "approved" })).toBe(0);
  });
});
