// Both SMAppService agents enter through bundled Node; no shell or fixed install path.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const home = process.env.CLAUDIA_HOME || path.join(os.homedir(), "claudia");
process.env.CLAUDIA_HOME = home;
process.env.CLAUDIA_APP_ROOT = root;
process.env.NODE_ENV = "production";
process.env.PATH = [path.dirname(process.execPath), path.join(os.homedir(), ".local/bin"),
  path.join(os.homedir(), ".claude/local"), "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"].join(":");

try {
  const file = path.join(home, "config.json");
  const config = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
  if (config.apiHost && config.apiHost !== "127.0.0.1") throw new Error();
  const mode = process.argv[1];
  if (mode === "web") {
    const port = config.webPort ?? 3737;
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error();
    process.env.HOSTNAME = "127.0.0.1";
    process.env.PORT = String(port);
    await import(pathToFileURL(path.join(root, "apps/web/server.js")));
  } else if (mode === "daemon") {
    process.chdir(root);
    await import(pathToFileURL(path.join(root, "apps/daemon/dist/main.js")));
  } else {
    throw new Error();
  }
} catch {
  // Never dump config, headers or arbitrary errors containing secrets.
  console.error("Layanan Claudia belum dapat dimulai. Periksa pemasangan dan konfigurasi lokal.");
  process.exit(78);
}
