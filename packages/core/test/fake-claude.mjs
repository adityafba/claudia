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
const partial = args.includes("--include-partial-messages");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Dengan --include-partial-messages, kirim teks sepotong-sepotong seperti Claude sungguhan.
async function reply(text) {
  if (partial) {
    const delay = Number(process.env.FAKE_STREAM_DELAY_MS ?? 20);
    out({ type: "stream_event", session_id: session, event: { type: "message_start", message: { role: "assistant" } } });
    out({ type: "stream_event", session_id: session, event: { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } } });
    for (let i = 0; i < text.length; i += 7) {
      out({ type: "stream_event", session_id: session, event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: text.slice(i, i + 7) } } });
      if (delay) await sleep(delay);
    }
    out({ type: "stream_event", session_id: session, event: { type: "message_stop" } });
  }
  okResult(text);
}
const slug = (t) => t.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/g, "");

if ((mode === "success" || mode === "interview") && fs.existsSync(metaFile) && fs.existsSync(guideFile)) {
  const guide = fs.readFileSync(guideFile, "utf8");
  if (guide.startsWith("# Peran kamu: pewawancara Claudia")) {
    const meta = JSON.parse(fs.readFileSync(metaFile, "utf8"));
    if (prompt.startsWith("Buat spesifikasi persona dari wawancara berikut.")) {
      // Misi peran yang dipilih menjadi job — sengaja ringkas supaya putaran perbaikan mutu ikut teruji.
      const roleBlock = prompt.split("PERAN CLAUDIA YANG DIPILIH:")[1]?.split("\n\n")[0] ?? "";
      const missions = [...roleBlock.matchAll(/^\s+Misi: (.+)$/gm)].flatMap((m) => m[1].split("; ")).filter((x) => x && x !== "-").slice(0, 3);
      const jobs = [
        { id: "ringkasan-latihan", title: "Ringkasan latihan", trigger: "manual", prompt: "Rangkum pekerjaan hari ini.", approval: "none", requires_profiles: [], enabled: true },
        ...missions.map((m) => ({ id: slug(m), title: m, trigger: "manual", prompt: m, approval: "policy", requires_profiles: [], enabled: true })),
      ];
      okResult(JSON.stringify({
        name: meta.personaName, summary: "Persona latihan dari wawancara pengembangan.",
        browser_profiles: [], agents: [], skills: [], jobs,
        rules: ["Minta izin sebelum mengirim atau mengubah data."],
      }));
    }
    if (prompt.startsWith("Perbaiki job berikut")) {
      const json = prompt.split("JOB SAAT INI (JSON):\n")[1].split("\n\nSetiap job wajib")[0];
      const jobs = JSON.parse(json).map((j) => {
        const recurring = /pantau|rekap|harian|setiap|ringkasan|tiap/i.test(`${j.title} ${j.prompt}`);
        const risky = /kirim|balas|ubah|posting|publikasi/i.test(j.prompt);
        return {
          ...j,
          trigger: recurring ? "schedule" : j.trigger,
          schedule: recurring ? "setiap hari 08:00" : j.schedule,
          approval: risky ? "required" : j.approval === "none" ? "policy" : j.approval,
          prompt: `${j.title}.`,
          contract: {
            sources: ["knowledge/contoh-data.csv dari lampiran pemilik"],
            steps: [`${j.title}`, "Periksa hasilnya dan tandai hal yang perlu keputusan pemilik"],
            output: `Ringkasan singkat dan tabel di hasil/${j.id}.csv`,
            recipient: "pemilik",
            approval_points: risky ? ["sebelum mengirim atau mengubah apa pun"] : [],
            on_failure: "Laporkan ke pemilik sumber yang tidak terbaca, jangan menebak",
          },
        };
      });
      okResult(JSON.stringify({ jobs }));
    }
    const stages = [...guide.matchAll(/^### Babak (\d+): (.+)$/gm)];
    const stateFile = path.join(process.cwd(), ".fake-interview.json");
    const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, "utf8")) : { turn: 0 };
    const status = prompt.match(/<status>([\s\S]*?)<\/status>/)?.[1];
    if (!status) {
      // Wawancara lama tanpa blok status: satu pertanyaan lalu tutup babak.
      const stageIndex = Math.min(Math.floor(state.turn / 2), stages.length - 1);
      const stage = Number(stages[stageIndex][1]);
      const finished = state.turn % 2 === 1;
      state.turn++;
      fs.writeFileSync(stateFile, JSON.stringify(state));
      await reply(finished
        ? `<ringkasan>${stages[stageIndex][2]}: pekerjaan latihan sudah dipahami.</ringkasan>\n[[BABAK_SELESAI:${stage}]]\n${stageIndex === stages.length - 1 ? "Wawancara selesai. Periksa ringkasan sebelum membuat persona." : "Baik, kita lanjutkan ke bab berikutnya."}`
        : `Ceritakan satu contoh pekerjaanmu untuk ${stages[stageIndex][2].toLowerCase()}?`);
    }
    // Wawancara mendalam: baca babak aktif dan slot dari blok status, satu pertanyaan lalu tutup babak.
    const active = status.match(/Babak aktif: (\d+) — ([^(]+)\(/);
    if (!active) {
      await reply("Semua bab sudah selesai. Periksa ringkasan lalu lahirkan planet.");
    }
    const n = Number(active[1]);
    const title = active[2].trim();
    const slots = [...status.matchAll(/^- ([a-z0-9_]+) \[(wajib|opsional)\] (terisi|kurang|lewati) — (.+)$/gm)].map((m) => ({ id: m[1], required: m[2] === "wajib", status: m[3], hint: m[4] }));
    const open = slots.filter((x) => x.status === "kurang").sort((a, b) => Number(b.required) - Number(a.required));
    const rejected = status.includes("[Penolakan]");
    const closeTurn = state.turn % 2 === 1 && !rejected;
    state.turn = rejected ? 1 : state.turn + 1;
    fs.writeFileSync(stateFile, JSON.stringify(state));
    const isLast = n === Number(stages[stages.length - 1][1]);
    if (!closeTurn) {
      const next = open[0];
      const filled = slots.filter((x) => x.status !== "kurang").length;
      const pct = slots.length ? Math.round((100 * filled) / slots.length) : 50;
      await reply(next
        ? `Baik, aku catat. ${next.hint}\n[[TANYA:${next.id}]]\n[[CAKUPAN:${pct}]]`
        : `Bab ${title.toLowerCase()} sudah cukup jelas. Ada yang mau ditambahkan?\n[[CAKUPAN:100]]`);
    }
    const marks = open.map((x) => `[[SLOT:${x.id}=terisi|catatan latihan untuk ${x.id.replace(/_/g, " ")}]]`).join("\n");
    const roles = n === Number(stages[0][1])
      ? `\n<peran>${JSON.stringify([
          { id: "manajer-marketplace", title: "Manajer marketplace", summary: "Pantau toko online, pesanan, chat, dan stok setiap hari.", missions: ["Pantau pesanan Shopee dan Tokopedia setiap pagi", "Siapkan draf balasan chat pembeli", "Rekap stok harian dan stok menipis"], approvals: ["kirim balasan ke pembeli", "ubah harga atau stok"], pack: "marketplace" },
          { id: "cs-whatsapp", title: "CS WhatsApp", summary: "Siapkan jawaban pelanggan dari FAQ.", missions: ["Draf jawaban chat yang belum dibalas", "Daftar komplain untuk dieskalasi", "Rekap pertanyaan terbanyak setiap Jumat"], approvals: ["kirim pesan ke pelanggan"], pack: "cs" },
          { id: "admin-konten", title: "Admin konten", summary: "Siapkan konten promosi mingguan.", missions: ["Draf konten promosi mingguan", "Jadwal posting untuk disetujui", "Rekap respons konten"], approvals: ["publikasi konten"], pack: "bisnis" },
        ])}</peran>`
      : "";
    await reply(`${isLast ? "Terima kasih, wawancara selesai. Periksa ringkasan sebelum melahirkan planet." : `Terima kasih, bab ${title.toLowerCase()} sudah lengkap.${roles ? " Aku punya beberapa usulan peran untukmu — pilih satu atau lebih di bawah." : " Kita lanjut ke bab berikutnya — boleh ceritakan sedikit?"}`}\n${marks}\n<ringkasan>${title}: pekerjaan latihan sudah dipahami.</ringkasan>\n[[BABAK_SELESAI:${n}]]${roles}`);
  }
}

// Uji pertama dengan berkas (Fase Q): pakai tool tabel lewat API internal daemon seperti server MCP claudia,
// lalu tulis ringkasan latihan. Tanpa daemon (tes core), cukup ringkasan dari angka pasti di prompt.
if (mode === "success" && prompt.startsWith("[UJI BERKAS]")) {
  const file = prompt.match(/"knowledge\/([^"]+)"/)?.[1];
  const pasti = (prompt.split("(dari kode, boleh dipakai dan dirujuk):\n")[1] ?? "").split("\n\nBerkas hasil")[0];
  let wrote = "";
  try {
    const cfg = args.includes("--mcp-config") ? JSON.parse(fs.readFileSync(args[args.indexOf("--mcp-config") + 1], "utf8")) : null;
    const env = cfg?.mcpServers?.claudia?.env;
    if (env && file) {
      const post = (p, body) =>
        fetch(`${env.CLAUDIA_API}${p}`, {
          method: "POST",
          headers: { authorization: `Bearer ${env.CLAUDIA_TOKEN}`, "content-type": "application/json" },
          body: JSON.stringify({ runId: Number(env.CLAUDIA_RUN_ID), ...body }),
          signal: AbortSignal.timeout(5000),
        }).then((r) => r.json());
      const t = await post("/internal/table/read", { file: `knowledge/${file}`, limit: 200 });
      if (Array.isArray(t.header)) {
        const w = await post("/internal/table/write", { name: "hasil-latihan.xlsx", sheets: [{ name: "Data diperiksa", header: t.header, rows: t.rows }] });
        wrote = w.path ?? "";
      }
    }
  } catch {
    /* daemon tidak berjalan: cukup ringkasan */
  }
  okResult(
    `Ringkasan latihan (Claude palsu, bukan hasil Claude asli):\n${pasti.split("\n").slice(0, 6).join("\n")}` +
      `${wrote ? `\nTabel diperiksa tersimpan di ${wrote}.` : ""}\nSaran: nyalakan misi ini supaya berjalan rutin.`,
  );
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
