import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSaver } from "./memorySave";

const disk = (start: string) => {
  const d = { text: start, writes: 0, read: async () => d.text, write: async (t: string) => { d.writes++; return (d.text = t); } };
  return d;
};

describe("saving a memory file", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("saves by itself after a pause", async () => {
    const d = disk("a"), s = createSaver(d, "a");
    s.edit("ab");
    s.edit("abc");
    expect(s.get().status).toBe("dirty");
    await vi.advanceTimersByTimeAsync(1000);
    expect([d.text, d.writes, s.get().status]).toEqual(["abc", 1, "saved"]);
  });
  it("does not write over a change made on disk", async () => {
    const d = disk("a"), s = createSaver(d, "a");
    d.text = "agent wrote this";
    s.edit("mine");
    await s.flush();
    expect(d.writes).toBe(0);
    expect(s.get()).toMatchObject({ status: "conflict", disk: "agent wrote this", draft: "mine" });
    s.edit("mine, more");
    await vi.advanceTimersByTimeAsync(5000);
    expect(d.writes).toBe(0);
  });
  it("keeps mine or takes theirs on request", async () => {
    const d = disk("a"), s = createSaver(d, "a");
    d.text = "theirs";
    s.edit("mine");
    await s.flush();
    await s.keepMine();
    expect([d.text, s.get().status]).toEqual(["mine", "saved"]);
    d.text = "theirs again";
    s.edit("mine 2");
    await s.flush();
    s.takeDisk();
    expect([d.text, s.get().draft, s.get().status]).toEqual(["theirs again", "theirs again", "saved"]);
  });
  it("asks again if the disk moved while you were choosing", async () => {
    const d = disk("a"), s = createSaver(d, "a");
    d.text = "b";
    s.edit("mine");
    await s.flush();
    d.text = "c";
    await s.keepMine();
    expect(s.get()).toMatchObject({ status: "conflict", disk: "c" });
    expect(d.writes).toBe(0);
  });
  it("follows the disk when nothing is unsaved, and warns when something is", () => {
    const s = createSaver(disk("a"), "a");
    s.seen("b");
    expect(s.get()).toMatchObject({ draft: "b", status: "saved" });
    s.edit("mine");
    s.seen("c");
    expect(s.get()).toMatchObject({ status: "conflict", disk: "c", draft: "mine" });
  });
  it("keeps the words when saving fails, and words typed during a save", async () => {
    const d = disk("a");
    let fail = true, release = () => {};
    const s = createSaver({ read: d.read, write: async (t) => { if (fail) throw new Error("disk full"); await new Promise<void>((r) => { release = r; }); return d.write(t); } }, "a");
    s.edit("one");
    await s.flush();
    expect(s.get()).toMatchObject({ status: "error", draft: "one", error: "disk full" });
    fail = false;
    const saving = s.flush();
    await vi.advanceTimersByTimeAsync(0);
    s.edit("one two");
    release();
    await saving;
    expect(s.get()).toMatchObject({ base: "one", draft: "one two", status: "dirty" });
    await vi.advanceTimersByTimeAsync(1000);
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(d.text).toBe("one two");
  });
});
