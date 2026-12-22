import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

const server = "http://127.0.0.1:" + (process.env.SOONFEED_PORT ?? "8790");

/** licenses.txt beside the built app: every package that ended up in it, with its own licence text. */
const licences = (): Plugin => ({
  name: "licences",
  apply: "build",
  generateBundle() {
    const dirs = new Set([...this.getModuleIds()].map((id) => /^\0?(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(id)?.[1]).filter((d) => d !== undefined));
    const texts = [...dirs].sort().filter((d) => existsSync(`${d}/package.json`)).map((d) => {
      const p = JSON.parse(readFileSync(`${d}/package.json`, "utf8")) as { name: string; version: string; license?: string };
      const file = readdirSync(d).find((f) => /^licen[cs]e/i.test(f));
      return `${p.name} ${p.version} (${p.license ?? "see its page"})\n\n${file ? readFileSync(`${d}/${file}`, "utf8").trim() : "This package comes without a licence file."}`;
    });
    this.emitFile({ type: "asset", fileName: "licenses.txt", source: texts.join(`\n\n${"-".repeat(72)}\n\n`) + "\n" });
  },
});

export default defineConfig({
  plugins: [react(), licences()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  // the server compares Host with Origin: no changeOrigin, so both name this page
  server: { port: 5173, strictPort: true, host: "127.0.0.1", proxy: { "/api": { target: server } } },
  build: { outDir: "../soonfeed/webapp", emptyOutDir: true, chunkSizeWarningLimit: 700 },
  test: { environment: "jsdom", globals: true, setupFiles: "./src/test-setup.ts", css: false },
});
