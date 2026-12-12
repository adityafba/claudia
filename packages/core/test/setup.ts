import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { useDirectGit } from "./helpers/git.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const home = fs.mkdtempSync(path.join(os.tmpdir(), "claudia-test-"));
process.env.CLAUDIA_HOME = home;
process.env.CLAUDIA_APP_ROOT = path.resolve(here, "..", "..", "..");
process.env.CLAUDIA_LOG_SILENT = "1";
// Lewati shim xcrun /usr/bin/git (±150 ms per panggilan di worker vitest); biner git-nya sama.
useDirectGit();
process.env.CLAUDIA_SECRETS = "file";
// Jangan pernah menyentuh ~/.claude milik pemilik dari tes.
process.env.CLAUDIA_SYSTEM_CLAUDE_DIR = path.join(home, "system-claude");
process.env.CLAUDE_MEM_DATA_DIR = path.join(home, "claude-mem");
process.env.FAKE_CLAUDE = path.join(here, "fake-claude.mjs");
fs.chmodSync(process.env.FAKE_CLAUDE, 0o755);
