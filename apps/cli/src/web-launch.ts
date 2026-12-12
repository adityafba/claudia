import fs from "node:fs";
import path from "node:path";

/** Build monorepo Next menaruh server di standalone/apps/web. */
export function webLaunchArgs(root: string, node: string): string[] {
  const server = path.join(root, "apps", "web", ".next", "standalone", "apps", "web", "server.js");
  return fs.existsSync(server)
    ? [node, server]
    : [node, path.join(root, "apps", "web", "node_modules", "next", "dist", "bin", "next"), "start", "-p", "3737", "-H", "127.0.0.1"];
}
