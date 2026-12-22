// @vitest-environment node
import { createServer as listen, request, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, expect, it } from "vitest";

const cacheDir = mkdtempSync(join(tmpdir(), "soonfeed-vite-")); // not the one a running `npm run dev` uses
let api: Server, dev: ViteDevServer, port = 0, seen: IncomingHttpHeaders = {};
const portOf = (s: { address(): unknown }) => (s.address() as AddressInfo).port;

beforeAll(async () => {
  api = listen((req, res) => { seen = req.headers; res.end("{}"); });
  await new Promise<void>((done) => api.listen(0, "127.0.0.1", done));
  process.env.SOONFEED_PORT = String(portOf(api));
  dev = await createServer({ configFile: fileURLToPath(new URL("./vite.config.ts", import.meta.url)), logLevel: "silent", cacheDir,
    optimizeDeps: { noDiscovery: true }, server: { port: 0, strictPort: false, hmr: false, watch: null } });
  await dev.listen();
  port = portOf(dev.httpServer!);
}, 30_000);
afterAll(async () => { delete process.env.SOONFEED_PORT; await dev?.close(); api?.close(); rmSync(cacheDir, { recursive: true, force: true }); });

const post = (origin: string) => new Promise<void>((done, fail) => {
  request({ host: "127.0.0.1", port, path: "/api/projects", method: "POST", headers: { origin } }, (r) => { r.resume(); r.on("end", done); }).on("error", fail).end();
});

it("with live reload the server sees the app's own address, so its same-page check passes", async () => {
  await post(`http://127.0.0.1:${port}`);
  expect(`http://${seen.host}`).toBe(seen.origin);
});

it("another page's address is passed on as it is, so the server can refuse it", async () => {
  await post("http://localhost:3000");
  expect(seen.origin).toBe("http://localhost:3000");
  expect(seen.host).toBe(`127.0.0.1:${port}`);
});
