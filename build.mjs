// build.mjs: static build for sentinelhq.co.uk.
//
//   public/   the whole site, hand-written HTML + css/site.css + js/site.js, copied as-is
//   api/      Vercel functions (not part of this build)
//
// Copies public/ to dist/ and checks every page before it ships. Any failed check stops the build.

import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const OUT = "dist";
fs.rmSync(OUT, { recursive: true, force: true });
fs.cpSync("public", OUT, { recursive: true });

const errors = [];
const files = fs.readdirSync(OUT, { recursive: true }).map(String).map((f) => f.replace(/\\/g, "/"));

for (const f of files.filter((f) => /\.(html|css|js|xml|txt|svg)$/.test(f))) {
  if (/—/.test(fs.readFileSync(path.join(OUT, f), "utf8"))) errors.push(`${f}: contains an em dash`);
}

for (const f of files.filter((f) => f.endsWith(".html"))) {
  const html = fs.readFileSync(path.join(OUT, f), "utf8");
  const h1 = (html.match(/<h1\b/g) || []).length;
  if (h1 !== 1) errors.push(`${f}: ${h1} <h1> elements`);
  if (/CLAUDE CODE: (paste|carry|replace everything)/.test(html)) errors.push(`${f}: unfilled CLAUDE CODE gap`);
  // Inline scripts must parse (a stray apostrophe in a quoted string breaks the whole page).
  for (const [, js] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
    try { new vm.Script(js); } catch (e) { errors.push(`${f}: inline script doesn't parse: ${e.message}`); }
  }
  for (const [tag] of html.matchAll(/<img\b[^>]*>/g)) {
    const src = (tag.match(/\ssrc="([^"]+)"/) || [])[1] || "";
    if (!/\swidth="\d+"/.test(tag) || !/\sheight="\d+"/.test(tag)) errors.push(`${f}: img without width/height: ${src}`);
    if (!/\.(webp|svg)$/i.test(src)) errors.push(`${f}: img is not WebP or SVG: ${src}`);
  }
  // Every local file a page references must exist.
  for (const [, ref] of html.matchAll(/\s(?:src|href|srcset|imagesrcset)="(\/[^"#?]*)/g)) {
    for (const url of ref.split(/,\s*/).map((s) => s.trim().split(/\s+/)[0])) {
      if (!url || url === "/" || /\/$/.test(url)) continue;
      if (!fs.existsSync(path.join(OUT, url))) errors.push(`${f}: missing ${url}`);
    }
  }
  console.log(`  ${f.padEnd(24)} ${(Buffer.byteLength(html) / 1024).toFixed(0)} KB`);
}

if (errors.length) {
  console.error("\nBuild checks failed:\n  " + errors.join("\n  "));
  process.exit(1);
}
console.log("\nBuilt to dist/");
