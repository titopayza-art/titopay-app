// Writes the map layers for TicketRoom's own maps (assets/maps/style-*.json)
// from the Protomaps basemap style package (BSD-3-Clause).
//
//   npm pack @protomaps/basemaps@5.7.2 && tar xzf protomaps-basemaps-5.7.2.tgz
//   node dev/maps/make-style.mjs ./package public_html/assets/maps
//
// Font names lose their spaces so the font folders have plain names.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const [pkg, out] = process.argv.slice(2);
if (!pkg || !out) { console.error("usage: node make-style.mjs <basemaps package folder> <output folder>"); process.exit(2); }
const { layers, namedFlavor } = await import(pathToFileURL(path.join(pkg, "dist/esm/index.js")).href);
const version = JSON.parse(fs.readFileSync(path.join(pkg, "package.json"), "utf8")).version;
const fonts = new Set();
const rename = (v) => {
  if (Array.isArray(v)) {
    if (v.length && v.every((x) => typeof x === "string" && /^Noto Sans /.test(x))) return v.map((x) => { fonts.add(x.replace(/ /g, "")); return x.replace(/ /g, ""); });
    return v.map(rename);
  }
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, rename(x)]));
  return v;
};
fs.mkdirSync(out, { recursive: true });
for (const flavor of ["light", "dark"]) {
  const list = rename(layers("protomaps", namedFlavor(flavor), { lang: "en" }));
  fs.writeFileSync(path.join(out, `style-${flavor}.json`), JSON.stringify({ generator: `@protomaps/basemaps ${version}`, flavor, layers: list }));
  console.log(`style-${flavor}.json: ${list.length} layers`);
}
console.log("fonts:", [...fonts].join(", "));
