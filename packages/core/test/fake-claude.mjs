#!/usr/bin/env node
// Pengganti `claude` untuk pengujian. Perilaku diatur lewat env FAKE_MODE.
const mode = process.env.FAKE_MODE ?? "success";
const args = process.argv.slice(2);
const prompt = args[args.indexOf("-p") + 1] ?? "";
const resume = args.includes("--resume") ? args[args.indexOf("--resume") + 1] : null;
const session = resume ?? "sess-" + Math.random().toString(36).slice(2, 8);
const out = (o) => process.stdout.write(JSON.stringify(o) + "\n");

if (args[0] === "--version") {
  console.log("2.1.90 (Claude Code)");
  process.exit(0);
}

out({ type: "system", subtype: "init", session_id: session, tools: [] });

switch (mode) {
  case "success":
    out({ type: "assistant", session_id: session, message: { content: [{ type: "text", text: "mengerjakan" }] } });
    out({
      type: "result", subtype: "success", is_error: false, session_id: session,
      result: `OK: ${prompt.slice(0, 40)}${process.env.FAKE_ECHO_ARGS ? " ARGS=" + JSON.stringify(args) : ""}`,
      usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 5 }, total_cost_usd: 0.01,
    });
    process.exit(0);
  case "error":
    out({ type: "result", subtype: "error_during_execution", is_error: true, session_id: session, result: "Something broke" });
    process.exit(1);
  case "ratelimit":
    out({ type: "result", subtype: "error_during_execution", is_error: true, session_id: session, result: "Claude AI usage limit reached|1700000000" });
    process.exit(1);
  case "auth":
    process.stderr.write("Invalid API key · Please run /login\n");
    process.exit(1);
  case "crash":
    process.stderr.write("segfault simulasi\n");
    process.exit(139);
  case "hang":
    setInterval(() => {}, 1000);
    break;
}
