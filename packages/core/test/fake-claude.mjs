#!/usr/bin/env node
// Pengganti `claude` untuk pengujian. Perilaku diatur lewat env FAKE_MODE, atau per akun lewat file
// `$CLAUDE_CONFIG_DIR/fake-mode` (menang atas FAKE_MODE) supaya tiap akun bisa berperilaku berbeda.
import fs from "node:fs";
import path from "node:path";

const configDir = process.env.CLAUDE_CONFIG_DIR;
const modeFile = configDir ? path.join(configDir, "fake-mode") : null;
const mode = (modeFile && fs.existsSync(modeFile) ? fs.readFileSync(modeFile, "utf8").trim() : "") || process.env.FAKE_MODE || "success";
const args = process.argv.slice(2);
const prompt = args[args.indexOf("-p") + 1] ?? "";
const resume = args.includes("--resume") ? args[args.indexOf("--resume") + 1] : null;
const session = resume ?? "sess-" + Math.random().toString(36).slice(2, 8);
const out = (o) => process.stdout.write(JSON.stringify(o) + "\n");

if (args[0] === "--version") {
  console.log("2.1.90 (Claude Code)");
  process.exit(0);
}

// Catat nama env yang terlihat (tanpa nilai, kecuali CLAUDE_CONFIG_DIR) agar tes bisa memeriksa env bersih.
if (process.env.FAKE_ENV_DUMP) {
  fs.appendFileSync(
    process.env.FAKE_ENV_DUMP,
    JSON.stringify({ keys: Object.keys(process.env).sort(), configDir: configDir ?? null, args }) + "\n",
  );
}

// `claude auth login --claudeai`: tulis .claude.json berisi oauthAccount ke folder akun (tanpa token apa pun).
if (args[0] === "auth" && args[1] === "login") {
  if (!configDir) process.exit(3);
  const exit = Number(process.env.FAKE_LOGIN_EXIT ?? 0);
  if (exit !== 0) process.exit(exit);
  const body = process.env.FAKE_LOGIN_EMAIL
    ? { oauthAccount: { emailAddress: process.env.FAKE_LOGIN_EMAIL, organizationUuid: process.env.FAKE_LOGIN_ORG ?? "org-1" } }
    : { theme: "dark" };
  fs.writeFileSync(path.join(configDir, ".claude.json"), JSON.stringify(body));
  process.exit(0);
}

out({ type: "system", subtype: "init", session_id: session, tools: [] });

const okResult = (text = `OK: ${prompt.slice(0, 40)}${process.env.FAKE_ECHO_ARGS ? " ARGS=" + JSON.stringify(args) : ""}`) => {
  out({ type: "assistant", session_id: session, message: { content: [{ type: "text", text: "mengerjakan" }] } });
  out({
    type: "result", subtype: "success", is_error: false, session_id: session,
    result: text,
    usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 5 }, total_cost_usd: 0.01,
  });
  process.exit(0);
};
const errResult = (extra = {}, text = "API Error") => {
  out({ type: "result", subtype: "error_during_execution", is_error: true, session_id: session, result: text, ...extra });
  process.exit(1);
};
const resetsAt = Number(process.env.FAKE_RESETS_AT ?? Math.floor(Date.now() / 1000) + 3600);

// Folder wawancara dibuat oleh startInterview. Simpan giliran per folder agar --resume
// lintas proses tetap bekerja tanpa akun Claude atau pembungkus khusus pengembangan.
const metaFile = path.join(process.cwd(), "meta.json");
const guideFile = path.join(process.cwd(), "CLAUDE.md");
if ((mode === "success" || mode === "interview") && fs.existsSync(metaFile) && fs.existsSync(guideFile)) {
  const guide = fs.readFileSync(guideFile, "utf8");
  if (guide.startsWith("# Peran kamu: pewawancara Claudia")) {
    const meta = JSON.parse(fs.readFileSync(metaFile, "utf8"));
    if (prompt.startsWith("Buat spesifikasi persona dari wawancara berikut.")) {
      okResult(JSON.stringify({
        name: meta.personaName, summary: "Persona latihan dari wawancara pengembangan.",
        browser_profiles: [], agents: [], skills: [],
        jobs: [{ id: "ringkasan-latihan", title: "Ringkasan latihan", trigger: "manual", prompt: "Rangkum pekerjaan hari ini.", approval: "none", requires_profiles: [], enabled: true }],
        rules: ["Minta izin sebelum mengirim atau mengubah data."],
      }));
    }
    const stages = [...guide.matchAll(/^### Babak (\d+): (.+)$/gm)];
    const stateFile = path.join(process.cwd(), ".fake-interview.json");
    const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, "utf8")) : { turn: 0 };
    const stageIndex = Math.min(Math.floor(state.turn / 2), stages.length - 1);
    const stage = Number(stages[stageIndex][1]);
    const finished = state.turn % 2 === 1;
    state.turn++;
    fs.writeFileSync(stateFile, JSON.stringify(state));
    okResult(finished
      ? `<ringkasan>${stages[stageIndex][2]}: pekerjaan latihan sudah dipahami.</ringkasan>\n[[BABAK_SELESAI:${stage}]]\n${stageIndex === stages.length - 1 ? "Wawancara selesai. Periksa ringkasan sebelum membuat persona." : "Baik, kita lanjutkan ke bab berikutnya."}`
      : `Ceritakan satu contoh pekerjaanmu untuk ${stages[stageIndex][2].toLowerCase()}?`);
  }
}

switch (mode) {
  case "success":
    okResult();
    break;
  case "error":
    errResult({}, "Something broke");
    break;
  case "ratelimit":
    errResult({}, "Claude AI usage limit reached|1700000000");
    break;
  case "ratelimit_event":
    out({
      type: "rate_limit_event", session_id: session,
      rate_limit_info: { status: "rejected", rateLimitType: "five_hour", resetsAt, isUsingOverage: false },
    });
    errResult({}, "You've hit your limit · resets 3pm");
    break;
  case "overage":
    // Kuota inti habis tetapi kredit overage dipakai → bukan limit.
    out({ type: "rate_limit_event", rate_limit_info: { status: "rejected", resetsAt, isUsingOverage: true } });
    okResult();
    break;
  case "assistant_ratelimit":
    out({
      type: "assistant", session_id: session, error: "rate_limit",
      api_error_params: { rate_limit_info: { resetsAt } },
      message: { content: [{ type: "text", text: "limit" }] },
    });
    errResult();
    break;
  case "result429":
    errResult({ api_error_status: 429, terminal_reason: "api_error" }, "API Error: 429");
    break;
  case "overloaded":
    errResult({ api_error_status: 529 }, "API Error: 529 {\"type\":\"overloaded_error\",\"message\":\"Overloaded\"}");
    break;
  case "auth_failed":
    out({ type: "assistant", session_id: session, error: "authentication_failed", message: { content: [] } });
    errResult({}, "Failed to authenticate");
    break;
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
