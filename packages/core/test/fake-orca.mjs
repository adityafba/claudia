#!/usr/bin/env node
// Executable palsu: tidak pernah memanggil CLI/runtime/agent Orca nyata.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const state = JSON.parse(fs.readFileSync(path.join(root, "state.json"), "utf8"));
let input = "";
const interactive = args[0] === "google" && args[1] === "connect";
if (args[0] !== "serve" && !interactive) for await (const chunk of process.stdin) input += chunk;
fs.appendFileSync(path.join(root, "calls.jsonl"), JSON.stringify({ args, input, cwd: process.cwd(), files: fs.readdirSync(process.cwd()), envKeys: Object.keys(process.env) }) + "\n");
const answer = (result) => process.stdout.write(JSON.stringify({ ok: true, result }));
if (args.includes("--help")) { console.log(state.oldAgent ? "old cli" : "orca orchestration run-create worker-start read-only --ignore-user-config --ignore-rules --ephemeral"); process.exit(0); }
if (args[0] === "features") {
  console.log("shell_tool unified_exec code_mode code_mode_host apps plugins remote_plugin hooks browser_use browser_use_external computer_use in_app_browser image_generation multi_agent view_image skill_search skill_mcp_dependency_install".split(" ").map((name) => `${name} stable true`).join("\n")); process.exit(0);
}
if (interactive) {
  console.log("https://accounts.google.com/o/oauth2/v2/auth?client_id=fake&redirect_uri=http%3A%2F%2F127.0.0.1%3A5678%2Fcallback&state=fake-state");
  process.stdin.once("data", () => { answer({ connected: true }); process.stdin.destroy(); });
} else
if (args[0] === "serve") {
  process.on("SIGTERM", () => process.exit(0));
  setInterval(() => {}, 1000);
} else if (args.includes("exec")) {
  if (state.agentWait) setInterval(() => {}, 1000);
  else if (state.agentFail) process.exitCode = 1;
  else console.log(JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "Hasil kajian read-only." } }));
} else if (state.invalidJson) console.log("invalid json");
else if (state.fail) { console.log(JSON.stringify({ ok: false, error: { code: state.fail, message: "RAW SECRET NEVER RETURN" } })); process.exitCode = 1; }
else if (args[0] === "status") answer({ app: { running: state.runtime ?? true }, runtime: { state: state.runtime === false ? "stopped" : "ready", reachable: state.runtime ?? true, appVersion: "fake-1.4.306" } });
else if (args[0] === "bot") answer({ bots: state.bots ?? [] });
else if (args[1] === "run-create") answer({ run: { id: "run_fake" } });
else if (args[1] === "worker-start") {
  if (state.startLost) { console.log("response lost"); process.exitCode = 1; }
  else answer({ dispatchId: "dispatch_fake" });
} else if (args[1] === "check") answer({ messages: state.done === false ? [] : [{ type: "worker_done", body: "Analisis selesai.", payload: { dispatch_id: state.wrongDispatch ? "other" : "dispatch_fake", outcome: state.outcome ?? "succeeded" } }] });
else if (args[1] === "worker-read") answer({ source: "transcript", text: "Hasil kajian read-only." });
else answer({ text: "Data sambungan", accepted: true });
