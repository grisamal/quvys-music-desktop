import { copyFile, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { createHash } from 'node:crypto';
import { extname, join, relative } from "node:path";
import {manualTokenUrl, legacyTokenUrl} from '../oauth.mjs';

const mime = {
  ".webmanifest": "application/manifest+json",
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".woff2": "font/woff2",
  ".webp": "image/webp",
  ".png": "image/png",
};

const files = new Map();
const revision = createHash('sha256');
for (const name of (await readdir("site", { recursive: true })).sort()) {
  const type = mime[extname(name)];
  if (!type) continue;
  let data = await readFile(join('site',name));
  if (name === 'index.html') data = Buffer.from(data.toString()
    .replace('__MANUAL_TOKEN_URL__', manualTokenUrl.replaceAll('&','&amp;'))
    .replace('__LEGACY_TOKEN_URL__', legacyTokenUrl.replaceAll('&','&amp;')));
  const url = '/'+relative('site',join('site',name)).replaceAll('\\','/');
  if (/\.(js|css|webmanifest|png|woff2|webp)$/.test(url)) revision.update(url).update(data);
  files.set(url, [type, data]);
}
// Bust the whole module graph together, including nested imports. Otherwise an
// updated player can run with a cached renderer that expects a different API.
const version = revision.digest('hex').slice(0,12);
const assets = {};
for (const [url,[type,source]] of files) {
  let data = source;
  if (url === '/index.html') {
    data = Buffer.from(source.toString().replace(/((?:src|href)="\/[\w./-]+\.(?:js|css|webmanifest|png))"/g,`$1?v=${version}"`));
  } else if (url.endsWith('.js')) {
    data = Buffer.from(source.toString().replace(/(from\s+["']\.\/[\w.-]+\.js)(?=["'])/g,`$1?v=${version}`));
  }
  assets[url] = [type,data.toString('base64')];
}
const code = (await readFile("worker/index.mjs", "utf8")).replaceAll('__QUVYS_ASSET_REVISION__',version);
await mkdir("dist/server", { recursive: true });
await copyFile('worker/playlists.mjs','dist/server/playlists.mjs');
await writeFile("dist/server/index.js", code.replace('import { assets } from "./assets.mjs";', "const assets = " + JSON.stringify(assets) + ";"));
