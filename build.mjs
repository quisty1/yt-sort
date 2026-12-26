import { build } from "esbuild";
import { readFile } from "node:fs/promises";
await build({
  entryPoints: ["src/main.ts"],
  bundle: true,
  format: "iife",
  target: "chrome120",
  loader: { ".css": "text" },
  banner: { js: await readFile("src/header.txt", "utf8") },
  outfile: "extension/yt-sort.js",
});
