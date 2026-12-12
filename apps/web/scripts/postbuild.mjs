import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export function copyStandaloneAssets(webRoot, distDir = ".next") {
  const dist = path.join(webRoot, distDir);
  const target = path.join(dist, "standalone", "apps", "web");
  if (!fs.existsSync(path.join(target, "server.js"))) throw new Error("Server standalone belum dibangun.");
  for (const [source, destination] of [[path.join(dist, "static"), path.join(target, distDir, "static")], [path.join(webRoot, "public"), path.join(target, "public")]]) {
    fs.rmSync(destination, { recursive: true, force: true });
    if (fs.existsSync(source)) fs.cpSync(source, destination, { recursive: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  copyStandaloneAssets(path.resolve(fileURLToPath(new URL("..", import.meta.url))), process.env.CLAUDIA_WEB_DIST || ".next");
}
