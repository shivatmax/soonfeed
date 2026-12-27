import { QueryClient } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { keys, postActions } from "./data";
import type { Post } from "./types";

afterEach(() => vi.unstubAllGlobals());

it("a queued save checks the copy it is about to replace", async () => {
  const post = { id: 1, version: 1, title: "mine", local_date: null, local_time: null } as unknown as Post;
  const newer = { ...post, version: 2, title: "from another tab" };
  const sent: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: { method: string }) => {
    sent.push(`${init.method} ${url}`);
    return new Response(JSON.stringify(newer), { status: 200, headers: { "Content-Type": "application/json" } });
  }));
  const qc = new QueryClient();
  qc.setQueryData(keys.posts("acorn"), [post]);
  const actions = postActions(qc, "acorn");
  const first = actions.approve(1); // brings back the newer copy while the save below waits its turn
  const save = actions.update(1, { title: "typed on the old copy" }, (cur) => cur.title === "mine");
  await first;
  await expect(save).rejects.toMatchObject({ status: 409 });
  expect(sent.filter((s) => s.startsWith("PATCH"))).toEqual([]);
});

it("a queued yes checks the copy it is about to approve", async () => {
  const post = { id: 4, version: 2 } as unknown as Post, fetched = vi.fn();
  vi.stubGlobal("fetch", fetched);
  const qc = new QueryClient();
  qc.setQueryData(keys.posts("acorn"), [post]);
  await expect(postActions(qc, "acorn").approve(4, (cur) => cur.version === 1)).rejects.toMatchObject({ status: 409 });
  expect(fetched).not.toHaveBeenCalled();
});

it("moves that never reached the server go back to where the post really is", async () => {
  const post = { id: 2, version: 1, tz: "UTC", local_date: "2030-01-08", local_time: "09:00", scheduled_at: "2030-01-08T09:00:00.000Z" } as unknown as Post;
  vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
  const qc = new QueryClient();
  qc.setQueryData(keys.posts("acorn"), [post]);
  const shown = () => qc.getQueryData<Post[]>(keys.posts("acorn"))?.[0];
  const actions = postActions(qc, "acorn");
  const moves = [actions.update(2, { local_date: "2030-01-09" }), actions.update(2, { local_date: "2030-01-10" })];
  expect(shown()?.local_date).toBe("2030-01-10");
  await Promise.allSettled(moves);
  expect(shown()).toEqual(post);
});

it("a failed second move keeps the first one that did save", async () => {
  const post = { id: 3, version: 1, tz: "UTC", local_date: "2030-01-08", local_time: "09:00" } as unknown as Post;
  const saved = { ...post, version: 2, local_date: "2030-01-09" };
  let calls = 0;
  vi.stubGlobal("fetch", vi.fn(async () => {
    if (calls++) throw new TypeError("offline");
    return new Response(JSON.stringify(saved), { status: 200 });
  }));
  const qc = new QueryClient();
  qc.setQueryData(keys.posts("acorn"), [post]);
  const actions = postActions(qc, "acorn");
  await Promise.allSettled([actions.update(3, { local_date: "2030-01-09" }), actions.update(3, { local_date: "2030-01-10" })]);
  expect(qc.getQueryData<Post[]>(keys.posts("acorn"))?.[0]).toEqual(saved);
});

it("choosing for a day sends the versions as they are when its turn comes, and keeps every post it gets back", async () => {
  const post = (id: number, version: number, more: object = {}) => ({ id, version, ...more }) as unknown as Post;
  const sent: [string, unknown][] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: { body: string }) => {
    sent.push([url, JSON.parse(init.body)]);
    return new Response(JSON.stringify(url.endsWith("/choose") ? [post(1, 3, { status: "draft" }), post(2, 6, { status: "idea" })] : post(1, 2)), { status: 200 });
  }));
  const qc = new QueryClient();
  qc.setQueryData(keys.posts("acorn"), [post(1, 1), post(2, 5), post(3, 1)]);
  const actions = postActions(qc, "acorn"), first = actions.approve(1);
  await actions.choose([1], "2030-01-08", "09:00", [2]);
  await first;
  expect(sent[1]).toEqual(["/api/p/acorn/posts/choose", { chosen: [{ id: 1, version: 2 }], local_date: "2030-01-08", local_time: "09:00", replace: [{ id: 2, version: 5 }] }]);
  expect(qc.getQueryData<Post[]>(keys.posts("acorn"))).toEqual([post(1, 3, { status: "draft" }), post(2, 6, { status: "idea" }), post(3, 1)]);
});

it("a refused choice reads the posts again", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ detail: "Changed" }), { status: 409 })));
  const qc = new QueryClient(), again = vi.spyOn(qc, "invalidateQueries");
  qc.setQueryData(keys.posts("acorn"), [{ id: 1, version: 1 }]);
  await expect(postActions(qc, "acorn").choose([1], "2030-01-08", "09:00")).rejects.toThrow("Changed");
  expect(again).toHaveBeenCalledWith({ queryKey: keys.posts("acorn") });
});
