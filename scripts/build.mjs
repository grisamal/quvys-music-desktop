import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { extname, join, relative } from "node:path";

const mime = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".woff2": "font/woff2",
  ".webp": "image/webp",
  ".png": "image/png",
};

const assets = {};
for (const name of (await readdir("site", { recursive: true })).sort()) {
  const type = mime[extname(name)];
  if (type) assets["/" + relative("site", join("site", name)).replaceAll("\\", "/")] = [type, (await readFile(join("site", name))).toString("base64")];
}
const code = await readFile("worker/index.mjs", "utf8");
await mkdir("dist/server", { recursive: true });
await writeFile("dist/server/index.js", code.replace('import { assets } from "./assets.mjs";', "const assets = " + JSON.stringify(assets) + ";"));
