// Membaca docs/design-tokens.json lalu menulis styles/tokens.css (custom property di :root).
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const src = resolve(here, "../../../docs/design-tokens.json");
const out = resolve(here, "../styles/tokens.css");

const tokens = JSON.parse(readFileSync(src, "utf8"));
const lines = [];

// Angka tanpa satuan di JSON diberi satuan CSS menurut kelompoknya.
const UNITS = { fontSize: "px", space: "px", radius: "px", "panel-blur": "px", breakpoint: "px" };
function withUnit(path, value) {
  if (typeof value !== "number") return value;
  if (path[0] === "motion") return /ms$|Ms$|^(fast|base|slow|cinematic)$/.test(path[1]) ? `${value}ms` : value;
  const unit = UNITS[path[0]] ?? UNITS[path.slice(0, 2).join("-")];
  return unit ? `${value}${unit}` : value;
}

function walk(node, path) {
  for (const [key, value] of Object.entries(node)) {
    if (key.startsWith("$")) continue;
    const next = [...path, key];
    if (value !== null && typeof value === "object") walk(value, next);
    else lines.push(`  --${next.map(kebab).join("-")}: ${withUnit(next, value)};`);
  }
}
const kebab = (s) => s.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
walk(tokens, []);

const css = `/* dihasilkan — jangan diedit. Sumber: docs/design-tokens.json (scripts/tokens.mjs) */\n:root {\n${lines.join("\n")}\n}\n`;
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, css);
console.log(`tokens.css: ${lines.length} token`);
