#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline/promises";
import { spawnSync, spawn } from "node:child_process";
import { Command } from "commander";
import { webLaunchArgs } from "./web-launch.js";
import {
  initHome, loadConfig, paths, appRoot, runDoctor, summarize, backupArchive, restore, isEncryptedArchive, MIN_PASSPHRASE, openDb,
  listPersonaIds, loadPersona, readPersonaFile, writePersona, audit, hashPin, updateConfig, secrets, secretKeys, kvSet, PAUSE_KEY, PLUGINS,
  listAccounts, findAccount, activeAccount, busyAccountIds, addAccount, reloginAccount, removeAccount,
  setAccountPaused, setAccountOrder, setActiveAccount, maskEmail,
  type Check, type ClaudeAccount,
  type HookInfo,
  detectSources, readSource, planImport, applyImport, summarizePlan, isImportSource, IMPORT_SOURCES, type ImportPlan,
  checkAndStore, applyUpdate, rollback as rollbackUpdate, setUpdateSource, getUpdateSource, releaseLabel, runTrial, resolvePnpm,
  SERVICE_LABELS, UpdateError, type CheckResult, type UpdateChannel,
  preparePrereqs, prereqContext, checkPrereqs, installClaudePlugins, addManifestEntry, manifestPath, cleanUninstall, type UninstallReport,
} from "@claudia/core";

const program = new Command();
program.name("claudia").description("Claudia — asisten kerja pribadi berbasis Claude Code").version(readVersion());

function readVersion(): string {
  try {
    return JSON.parse(fs.readFileSync(path.join(appRoot(), "package.json"), "utf8")).version;
  } catch {
    return "0.0.0";
  }
}

const c = {
  ok: (s: string) => `\x1b[32m${s}\x1b[0m`,
  warn: (s: string) => `\x1b[33m${s}\x1b[0m`,
  fail: (s: string) => `\x1b[31m${s}\x1b[0m`,
  dim: (s: string) => `\x1b[2m${s}\x1b[0m`,
  b: (s: string) => `\x1b[1m${s}\x1b[0m`,
};

/** Panggil API daemon lokal. */
async function api<T = unknown>(method: string, p: string, body?: unknown): Promise<T> {
  const cfg = loadConfig();
  let res: Response;
  try {
    res = await fetch(`http://${cfg.apiHost}:${cfg.apiPort}${p}`, {
      method,
      headers: { authorization: `Bearer ${cfg.apiToken}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error("Daemon Claudia tidak berjalan. Jalankan: claudia service restart");
  }
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data;
}

function die(e: unknown): never {
  console.error(c.fail(`✖ ${(e as Error).message}`));
  process.exit(1);
}

const run =
  <A extends unknown[]>(fn: (...a: A) => unknown) =>
  async (...a: A): Promise<void> => {
    try {
      await fn(...a);
    } catch (e) {
      die(e);
    }
  };

/* ---------------- init & doctor ---------------- */

program
  .command("init")
  .description("Siapkan folder data, konfigurasi, dan database (aman dijalankan ulang)")
  .action(run(() => {
    const { created } = initHome();
    console.log(created ? c.ok(`✔ Claudia disiapkan di ${paths().home}`) : c.ok(`✔ Sudah siap (${paths().home}); tidak ada yang ditimpa.`));
  }));

function printChecks(checks: Check[]) {
  for (const ch of checks) {
    const icon = ch.status === "ok" ? c.ok("✔") : ch.status === "warn" ? c.warn("!") : ch.status === "fail" ? c.fail("✖") : c.dim("–");
    console.log(`${icon} ${ch.title} ${c.dim(`— ${ch.detail}`)}`);
    if (ch.status !== "ok" && ch.status !== "skip" && ch.fix) console.log(`    ${c.dim("perbaikan:")} ${ch.fix}`);
  }
  const s = summarize(checks);
  console.log(`\n${c.ok(`${s.ok} baik`)}, ${c.warn(`${s.warn} peringatan`)}, ${c.fail(`${s.fail} gagal`)}`);
}

program
  .command("doctor")
  .description("Periksa semua komponen Claudia")
  .option("--fix", "jalankan perbaikan otomatis yang aman")
  .option("--json", "keluaran JSON")
  .option("--quick", "lewati pemeriksaan lambat")
  .action(run((opts: { fix?: boolean; json?: boolean; quick?: boolean }) => {
    const checks = runDoctor({ quick: opts.quick });
    if (opts.fix) {
      for (const ch of checks) {
        if (ch.autofix) {
          try {
            console.log(c.ok(`↻ ${ch.title}: ${ch.autofix()}`));
          } catch (e) {
            console.log(c.fail(`✖ ${ch.title}: ${(e as Error).message}`));
          }
        }
      }
    }
    if (opts.json) {
      console.log(JSON.stringify(checks.map(({ autofix, ...x }) => x), null, 2));
    } else printChecks(checks);
    if (summarize(checks).fail > 0) process.exitCode = 2;
  }));

/* ---------------- status, persona, job ---------------- */

program
  .command("status")
  .description("Ringkasan kondisi Claudia")
  .action(run(async () => {
    const o = await api<{
      paused: string | null; counts: Record<string, number>; pendingApprovals: { id: number; action: string }[];
      upcoming: { personaId: string; jobId: string; at: string }[]; personas: { id: string; name: string }[]; channels: string[];
    }>("GET", "/api/overview");
    console.log(o.paused ? c.warn(`! Otomasi dijeda: ${o.paused}`) : c.ok("✔ Otomasi berjalan"));
    console.log(`Persona: ${o.personas.map((p) => p.name).join(", ") || "(belum ada)"}`);
    console.log(`Kanal chat: ${o.channels.join(", ") || "(belum ada)"}`);
    console.log(`Run: ${Object.entries(o.counts).map(([k, v]) => `${k} ${v}`).join(", ") || "-"}`);
    console.log(`Approval menunggu: ${o.pendingApprovals.map((a) => `#${a.id} ${a.action}`).join("; ") || "-"}`);
    console.log("Jadwal berikutnya:");
    for (const u of o.upcoming) console.log(`  ${new Date(u.at).toLocaleString("id-ID")}  ${u.personaId}/${u.jobId}`);
  }));

const persona = program.command("persona").description("Kelola persona");
persona.command("list").action(run(() => {
  for (const id of listPersonaIds()) {
    try {
      const p = loadPersona(id);
      console.log(`${c.b(p.id)}  ${p.name}  ${c.dim(`${p.jobs.length} job, ${p.agents.length} agent`)}`);
    } catch (e) {
      console.log(`${c.fail(id)}  ${(e as Error).message.split("\n")[0]}`);
    }
  }
}));
persona
  .command("terapkan <id>")
  .description("Terapkan suntingan tangan pada persona.yaml (dan berkas di .claude/) sebagai versi baru yang dipercaya")
  .action(run((id: string) => {
    // Berkas di disk hanya dipercaya lewat perintah ini, yang dijalankan pemilik sendiri di Mac mini (ADR-15).
    const db = openDb();
    try {
      const r = writePersona(db, readPersonaFile(id), { message: "Terapkan suntingan pemilik", trustWorkingTree: true });
      audit(db, "owner", "persona.applied", id);
      console.log(c.ok(`✔ Persona ${id} diterapkan${r.committed ? " dan disimpan ke riwayat" : " (tidak ada perubahan)"}.`));
    } finally {
      db.close();
    }
  }));
persona
  .command("export <id>")
  .description("Ekspor persona ke .tar.gz (tanpa riwayat git)")
  .action(run((id: string) => {
    loadPersona(id);
    const out = path.resolve(`persona-${id}.tar.gz`);
    const r = spawnSync("tar", ["-czf", out, "--exclude", ".git", "-C", paths().personas, id], { stdio: "inherit" });
    if (r.status !== 0) throw new Error("Ekspor gagal.");
    console.log(c.ok(`✔ ${out}`));
  }));
persona
  .command("import <file>")
  .description("Impor persona dari .tar.gz")
  .action(run(async (file: string) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "claudia-import-"));
    if (spawnSync("tar", ["-xzf", file, "-C", tmp]).status !== 0) throw new Error("Arsip tidak bisa dibuka.");
    const [id] = fs.readdirSync(tmp);
    if (!id || !fs.existsSync(path.join(tmp, id, "persona.yaml"))) throw new Error("Arsip tidak berisi persona.");
    if (listPersonaIds().includes(id)) throw new Error(`Persona "${id}" sudah ada.`);
    fs.renameSync(path.join(tmp, id), path.join(paths().personas, id));
    await api("POST", `/api/personas/${id}/regenerate`).catch(() => undefined);
    console.log(c.ok(`✔ Persona ${id} diimpor.`));
  }));

function printPlan(plan: ImportPlan) {
  const s = summarizePlan(plan);
  console.log(c.b(`Pratinjau impor dari ${s.displayName}`));
  console.log(`Persona: ${c.b(s.persona.name)} (${s.persona.id}) · kelas ${s.persona.rolePack}`);
  console.log(`\nAturan gaya kerja (${s.rules.length}):`);
  for (const r of s.rules) console.log(`  - ${r}`);
  console.log(`\nAgent (${s.agents.length}):`);
  for (const a of s.agents) console.log(`  - ${c.b(a.id)} ${a.name} ${c.dim(`— ${a.description}`)}`);
  console.log(`\nPekerjaan (${s.jobs.length}, semua mati sampai Anda nyalakan):`);
  for (const j of s.jobs) console.log(`  - ${c.b(j.id)} ${j.title} ${c.dim(`[${j.schedule ?? "manual"}] mati`)}`);
  if (s.archive) console.log(`\nArsip: knowledge/${s.archive.file} (${Math.ceil(s.archive.bytes / 1024)} KB, teks asli tersunting)`);
  if (s.warnings.length) {
    console.log(`\n${c.warn("Perhatikan:")}`);
    for (const w of s.warnings) console.log(`  ! ${w}`);
  }
  if (s.skipped.length || s.notes.length) {
    console.log("\nTidak diimpor:");
    for (const k of s.skipped) console.log(`  - ${k.item} ${c.dim(`— ${k.reason}`)}`);
    for (const n of s.notes) console.log(`  - ${c.dim(n)}`);
  }
}

persona
  .command("impor [sumber]")
  .description("Impor persona dari aplikasi lain: hermes, openclaw, claude-agents (sumber hanya dibaca)")
  .option("--daftar", "tampilkan sumber yang ditemukan di Mac ini")
  .option("--id <id>", "id persona baru")
  .option("--nama <nama>", "nama persona baru")
  .option("--kelas <kelas>", "role pack", "umum")
  .option("--pratinjau", "tampilkan rencana tanpa menulis apa pun")
  .option("--ya", "langsung buat tanpa konfirmasi")
  .option("--timpa", "timpa persona dengan id yang sama (versi lama tetap bisa dikembalikan)")
  .action(run(async (sumber: string | undefined, o: { daftar?: boolean; id?: string; nama?: string; kelas: string; pratinjau?: boolean; ya?: boolean; timpa?: boolean }) => {
    if (o.daftar || !sumber) {
      for (const s of detectSources()) {
        const n = s.counts;
        const what = [n.soul && "gaya", n.profile && "profil", n.agents && `${n.agents} agent`, n.jobs && `${n.jobs} jadwal`, n.skills && `${n.skills} skill`].filter(Boolean).join(", ");
        console.log(`${s.found ? c.ok("✔") : c.dim("–")} ${c.b(s.source)}  ${s.displayName}  ${c.dim(s.found ? `${what} · ${s.root}` : `tidak ditemukan (${s.root})`)}`);
      }
      if (!sumber) console.log(c.dim("\nContoh: claudia persona impor hermes --id hermes --nama \"Hermes\" --pratinjau"));
      return;
    }
    if (!isImportSource(sumber)) throw new Error(`Sumber "${sumber}" tidak dikenal. Pilih: ${IMPORT_SOURCES.join(", ")}.`);
    const bundle = readSource(sumber);
    const id = o.id ?? (sumber === "claude-agents" ? "agen-claude" : sumber);
    const plan = planImport(bundle, { personaId: id, personaName: o.nama ?? bundle.displayName, rolePack: o.kelas });
    printPlan(plan);
    if (o.pratinjau) {
      console.log(c.dim("\nPratinjau saja; tidak ada yang ditulis."));
      return;
    }
    if (!o.ya) {
      if (!process.stdin.isTTY) throw new Error("Tambahkan --ya untuk membuat persona tanpa konfirmasi.");
      const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
      const ans = (await rl.question(`\nBuat persona "${plan.spec.name}"? (y/T) `)).trim().toLowerCase();
      rl.close();
      if (ans !== "y" && ans !== "ya") return console.log("Dibatalkan.");
    }
    const db = openDb();
    try {
      const r = applyImport(db, plan, { overwrite: o.timpa });
      console.log(c.ok(`✔ Persona ${r.personaId} ${r.overwritten ? "ditimpa (versi lama ada di riwayat)" : "dibuat"}: ${r.dir}`));
      console.log(c.dim("Pekerjaan hasil impor masih mati. Nyalakan lewat web (Otomasi) setelah diperiksa."));
    } finally {
      db.close();
    }
  }));

program
  .command("run <persona> <job>")
  .description("Jalankan job sekarang")
  .option("--dry-run", "uji kering tanpa aksi keluar")
  .action(run(async (p: string, j: string, o: { dryRun?: boolean }) => {
    const r = await api<{ runId: number }>("POST", `/api/jobs/${p}/${j}/run`, { dry: !!o.dryRun });
    console.log(c.ok(`✔ Diantre sebagai run #${r.runId}. Pantau: claudia logs --run ${r.runId}`));
  }));

for (const [name, decision] of [["approve", "approved"], ["reject", "rejected"]] as const) {
  program
    .command(`${name} <id> [catatan...]`)
    .description(decision === "approved" ? "Setujui approval" : "Tolak approval")
    .action(run(async (id: string, note: string[]) => {
      const r = await api<{ resumeRunId?: number }>("POST", `/api/approvals/${id}/decide`, {
        decision,
        note: note?.join(" ") || undefined,
        by: "cli",
      });
      console.log(c.ok(`✔ Approval #${id} ${decision === "approved" ? "disetujui" : "ditolak"}${r.resumeRunId ? `; dikerjakan di run #${r.resumeRunId}` : ""}.`));
    }));
}

program
  .command("approvals")
  .description("Daftar approval yang menunggu")
  .action(run(async () => {
    const rows = await api<{ id: number; persona_id: string; action: string; summary: string; expires_at: string }[]>("GET", "/api/approvals?status=pending");
    if (!rows.length) return console.log("Tidak ada approval yang menunggu.");
    for (const a of rows) console.log(`${c.b(`#${a.id}`)} [${a.persona_id}] ${a.action}\n   ${a.summary.split("\n")[0]}\n   ${c.dim(`berlaku sampai ${a.expires_at}`)}`);
  }));

program
  .command("logs")
  .description("Lihat log daemon atau satu run")
  .option("--run <id>", "tampilkan langkah satu run")
  .option("-f, --follow", "ikuti log daemon")
  .action(run(async (o: { run?: string; follow?: boolean }) => {
    if (o.run) {
      const r = await api<{ run: { status_label: string; error: string | null; result_text: string | null }; steps: { kind: string; text: string }[] }>("GET", `/api/runs/${o.run}`);
      for (const s of r.steps) console.log(`${c.dim(`[${s.kind}]`)} ${s.text}`);
      console.log(`\nStatus: ${c.b(r.run.status_label)}${r.run.error ? ` — ${r.run.error}` : ""}`);
      return;
    }
    const day = new Date().toISOString().slice(0, 10);
    const file = path.join(paths().logs, `claudia-${day}.log`);
    if (!fs.existsSync(file)) return console.log("Belum ada log hari ini.");
    spawn("tail", o.follow ? ["-n", "100", "-f", file] : ["-n", "100", file], { stdio: "inherit" });
  }));

program.command("pause [alasan...]").description("Jeda semua otomasi").action(run(async (r: string[]) => {
  await api("POST", "/api/worker/pause", { reason: r?.join(" ") || "Dijeda dari CLI." });
  console.log(c.ok("✔ Otomasi dijeda."));
}));
program.command("resume").description("Lanjutkan otomasi yang dijeda").action(run(async () => {
  try {
    await api("POST", "/api/worker/resume");
  } catch {
    const db = openDb();
    kvSet(db, PAUSE_KEY, "");
  }
  console.log(c.ok("✔ Otomasi dilanjutkan."));
}));

/* ---------------- akun Claude (ADR-10) ---------------- */

function accountStatus(a: ClaudeAccount, busy: Set<string>): string {
  if (a.signed_out_at) return c.fail("keluar — perlu login ulang");
  if (a.paused) return c.warn("dijeda");
  if (a.cooldown_until && new Date(a.cooldown_until) > new Date()) {
    return c.warn(`kuota habis s/d ${new Date(a.cooldown_until).toLocaleString("id-ID")}`);
  }
  return busy.has(a.id) ? c.ok("sedang dipakai") : c.ok("siap");
}

const akun = program.command("akun").description("Kelola akun langganan Claude yang dipakai Claudia");

akun
  .command("tambah")
  .description("Tambah akun Claude: login manual lewat `claude auth login` di folder akun baru")
  .option("--label <label>", "nama akun, mis. kantor")
  .action(run(async (o: { label?: string }) => {
    const cfg = loadConfig();
    const db = openDb();
    if (listAccounts(db).length > 0) {
      console.log(c.warn("! Untuk akun kedua dan seterusnya, buka tautan login di jendela browser private/incognito"));
      console.log(c.warn("  supaya browser tidak otomatis memakai akun Claude yang sudah login."));
    }
    console.log(c.dim("Claudia tidak melihat atau menyimpan password maupun token; login ditangani Claude Code.\n"));
    const a = await addAccount(db, { bin: cfg.claudeBin, label: o.label });
    console.log(c.ok(`✔ Akun "${a.label}" ditambahkan (${maskEmail(a.email)}).`));
    if (!cfg.accounts.autoSwitch && listAccounts(db).length > 1) {
      console.log(c.dim("  Pindah akun otomatis masih mati. Nyalakan di Ruang mesin → Pengaturan bila diinginkan."));
    }
  }));

akun
  .command("daftar")
  .description("Daftar akun Claude dan statusnya")
  .action(run(() => {
    const db = openDb();
    const list = listAccounts(db);
    if (!list.length) return console.log("Belum ada akun terkelola; Claudia memakai login Claude bawaan Mac ini (~/.claude).");
    const active = activeAccount(db)?.id;
    const busy = busyAccountIds(db);
    for (const a of list) {
      const mark = a.id === active ? c.b("●") : " ";
      console.log(`${mark} ${a.order_idx + 1}. ${c.b(a.label)}  ${maskEmail(a.email) ?? "-"}  ${accountStatus(a, busy)}  ${c.dim(a.id)}`);
    }
    console.log(c.dim(`\n● = akun aktif. Pindah otomatis: ${loadConfig().accounts.autoSwitch ? "menyala" : "mati"}.`));
  }));

akun
  .command("login <akun>")
  .description("Login ulang akun (id atau label), mis. setelah login-nya keluar")
  .action(run(async (ref: string) => {
    const db = openDb();
    const a = await reloginAccount(db, ref, { bin: loadConfig().claudeBin });
    console.log(c.ok(`✔ Akun "${a.label}" sudah login.`) + c.dim(" Bila otomasi dijeda, lanjutkan dengan: claudia resume"));
  }));

akun.command("jeda <akun>").description("Jangan pakai akun ini sementara").action(run((ref: string) => {
  const db = openDb();
  const a = findAccount(db, ref);
  setAccountPaused(db, a.id, true);
  console.log(c.ok(`✔ Akun "${a.label}" dijeda.`));
  if (activeAccount(db)?.id === a.id && !loadConfig().accounts.autoSwitch) {
    console.log(c.warn("! Ini akun aktif dan pindah otomatis mati: run menunggu sampai akun dilanjutkan atau akun aktif diganti (claudia akun aktif <akun>)."));
  }
}));

akun.command("lanjut <akun>").description("Pakai lagi akun yang dijeda").action(run((ref: string) => {
  const db = openDb();
  const a = findAccount(db, ref);
  setAccountPaused(db, a.id, false);
  console.log(c.ok(`✔ Akun "${a.label}" dipakai lagi.`));
}));

akun
  .command("hapus <akun>")
  .description("Hapus akun dari Claudia")
  .option("--hapus-folder", "hapus juga folder akun (riwayat sesi Claude akun ini)")
  .action(run((ref: string, o: { hapusFolder?: boolean }) => {
    const db = openDb();
    const a = removeAccount(db, ref, { deleteFolder: o.hapusFolder });
    console.log(c.ok(`✔ Akun "${a.label}" dihapus${o.hapusFolder ? " beserta foldernya" : `; folder tetap di ${a.home}`}.`));
    console.log(c.dim("  Login akun ini di Keychain dikelola Claude Code dan tidak dihapus oleh Claudia."));
  }));

akun
  .command("urutan <akun...>")
  .description("Atur urutan pemakaian akun (sebutkan semua akun)")
  .action(run((refs: string[]) => {
    const db = openDb();
    setAccountOrder(db, refs.map((r) => findAccount(db, r).id));
    console.log(c.ok(`✔ Urutan: ${listAccounts(db).map((a) => a.label).join(" → ")}`));
  }));

akun.command("aktif <akun>").description("Jadikan akun ini akun aktif").action(run((ref: string) => {
  const db = openDb();
  const a = findAccount(db, ref);
  setActiveAccount(db, a.id);
  console.log(c.ok(`✔ Akun aktif: "${a.label}".`));
}));

/* ---------------- login browser ---------------- */

const pemicu = program.command("pemicu").description("Kelola pemicu kejadian webhook");
function hookPath(persona: string, job: string): string {
  return `/hooks/${encodeURIComponent(persona)}/${encodeURIComponent(job)}`;
}
function printHookSecret(persona: string, job: string, secret: string) {
  const cfg = loadConfig();
  console.log(`URL lokal: http://127.0.0.1:${cfg.apiPort}${hookPath(persona, job)}`);
  console.log(`Rahasia (ditampilkan SEKALI; simpan sekarang): ${secret}`);
  console.log("Gunakan rahasia ini untuk HMAC X-Hub-Signature-256 atau Authorization: Bearer. Jangan bagikan atau masukkan ke persona.yaml.");
  const help = spawnSync("tailscale", ["funnel", "--help"], { encoding: "utf8", timeout: 5000 });
  if (help.status === 0 && `${help.stdout ?? ""}${help.stderr ?? ""}`.includes("--set-path")) {
    console.log(`Untuk pengirim dari internet, jalankan sendiri: tailscale funnel --bg --set-path=/hooks/ http://127.0.0.1:${cfg.apiPort}/hooks/`);
    console.log("Periksa tailscale funnel status: hanya /hooks/ boleh terbuka; hapus pemetaan / atau /api yang sudah ada. Jangan gunakan penerusan TCP seluruh port.");
  } else {
    console.log("Pengirim dari internet perlu Tailscale Funnel. Lihat tailscale funnel --help dan buka hanya path /hooks/ ke daemon lokal; jangan buka seluruh port atau /api/.");
  }
}
pemicu.command("buat <persona> <job>").description("Buat pemicu; tampilkan rahasia sekali").action(run(async (p: string, j: string) => {
  const r = await api<{ secret: string }>("POST", `/api${hookPath(p, j)}`, {});
  printHookSecret(p, j, r.secret);
}));
pemicu.command("daftar").description("Daftar pemicu tanpa rahasia").action(run(async () => {
  const hooks = await api<HookInfo[]>("GET", "/api/hooks");
  if (!hooks.length) console.log("Belum ada pemicu.");
  for (const h of hooks) console.log(`${h.persona}/${h.job} — ${h.title} (${h.enabled ? "aktif" : "nonaktif"}), pengiriman terakhir: ${h.deliveries[0]?.status ?? "belum ada"}`);
}));
pemicu.command("putar-rahasia <persona> <job>").description("Ganti rahasia; rahasia lama langsung tidak berlaku").action(run(async (p: string, j: string) => {
  const r = await api<{ secret: string }>("POST", `/api${hookPath(p, j)}/rotate`, {});
  printHookSecret(p, j, r.secret);
}));
pemicu.command("hapus <persona> <job>").description("Hapus pemicu dan rahasianya").action(run(async (p: string, j: string) => {
  await api("DELETE", `/api${hookPath(p, j)}`);
  console.log(`Pemicu ${p}/${j} dihapus.`);
}));

program
  .command("login <profil>")
  .description("Buka Chrome dengan profil tertentu untuk login manual")
  .action(run(async (id: string) => {
    const r = await api<{ message: string }>("POST", `/api/profiles/${id}/login`);
    console.log(r.message);
  }));

/* ---------------- interview di terminal ---------------- */

program
  .command("sesi <persona>")
  .description("Buka sesi Claude interaktif di Mac mini")
  .option("--orca", "buka di Orca jika akun dan peluncur mendukungnya")
  .action(run(async (persona: string, options: { orca?: boolean }) => {
    const result = await api<{ message: string }>("POST", `/api/personas/${encodeURIComponent(persona)}/session`, { via: options.orca ? "orca" : "terminal" });
    console.log(result.message);
  }));

interface CliRole { id: string; title: string; summary: string; missions: string[]; approvals: string[]; limits?: string[] }
interface CliTurn {
  reply: string;
  finished: boolean;
  stage: number;
  state?: { roles: { status: string; proposed: CliRole[] }; stages: { n: number; title: string; coverage: number; slots: { question_hint: string; status: string; required: boolean }[] }[] };
}

program
  .command("interview")
  .description("Interview di terminal (alternatif web UI)")
  .requiredOption("--persona <id>", "id persona baru, atau persona yang ada dengan --ajari")
  .option("--name <nama>", "nama persona", "")
  .option("--pack <rolepack>", "role pack awal (kosong = Claudia yang mengarahkan peran)", "")
  .option("--ajari", "Ajari lagi: lanjutkan wawancara untuk persona yang sudah ada")
  .action(run(async (o: { persona: string; name: string; pack: string; ajari?: boolean }) => {
    const iv = await api<{ id: string }>(
      "POST",
      "/api/interviews",
      o.ajari ? { personaId: o.persona, update: true } : { personaId: o.persona, personaName: o.name || o.persona, ...(o.pack ? { rolePack: o.pack } : {}) },
    );
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    console.log(c.dim("Ketik jawabanmu. /lewati melewati pertanyaan, /cukup membuat satu misi dulu, /selesai membuat persona, /keluar menjeda.\n"));
    let r = await api<CliTurn>("POST", `/api/interviews/${iv.id}/message`, { text: "Halo, mari mulai." });
    const generate = async (singleMission: boolean) => {
      console.log(c.dim("Membuat persona… (bisa beberapa menit)"));
      const g = await api<{ personaId: string; jobs: { id: string; title: string; enabled: boolean; schedule: string | null }[] }>("POST", `/api/interviews/${iv.id}/generate`, { singleMission });
      console.log(c.ok(`✔ Persona ${g.personaId} siap. Misi:`));
      for (const j of g.jobs) console.log(`  - ${j.id}: ${j.title} ${c.dim(`${j.schedule ?? "manual"}${j.enabled ? "" : " (usulan, nonaktif)"}`)}`);
    };
    for (;;) {
      console.log(`\n${c.b("Claudia:")} ${r.reply}\n`);
      const cur = r.state?.stages.find((s) => s.n === r.stage);
      if (cur) {
        const need = cur.slots.filter((s) => s.status === "kurang").map((s) => s.question_hint);
        console.log(c.dim(`Bab ${cur.n} · ${cur.title} · kelengkapan ${cur.coverage}%${need.length ? ` · masih perlu: ${need.slice(0, 3).join(" | ")}` : ""}`));
      }
      if (r.state?.roles.status === "menunggu" && r.state.roles.proposed.length) {
        console.log(c.b("\nUsulan peran Claudia:"));
        r.state.roles.proposed.forEach((role, i) => {
          console.log(`  ${i + 1}. ${role.title} — ${role.summary}`);
          for (const m of role.missions) console.log(c.dim(`     • ${m}`));
          if (role.approvals.length) console.log(c.dim(`     Wajib izin: ${role.approvals.join(", ")}`));
          if (role.limits?.length) console.log(c.dim(`     Belum bisa: ${role.limits.join(" ")}`));
        });
        const pick = (await rl.question("Pilih nomor (boleh lebih dari satu, mis. 1,3): ")).trim();
        const roles = pick.split(/[ ,]+/).map((x) => r.state!.roles.proposed[Number(x) - 1]).filter((x): x is CliRole => !!x);
        if (roles.length) {
          await api("POST", `/api/interviews/${iv.id}/roles`, { roles });
          r = await api<CliTurn>("POST", `/api/interviews/${iv.id}/message`, { text: `Saya pilih peran: ${roles.map((x) => x.title).join(" + ")}.` });
          continue;
        }
      }
      if (r.finished) console.log(c.ok("Wawancara selesai. Ketik /selesai untuk membuat persona."));
      const a = (await rl.question("> ")).trim();
      if (a === "/keluar") {
        console.log(`Dijeda. Lanjutkan dari web UI (interview ${iv.id}).`);
        break;
      }
      if (a === "/selesai" || a === "/cukup") {
        await generate(a === "/cukup");
        break;
      }
      r = a === "/lewati"
        ? await api<CliTurn>("POST", `/api/interviews/${iv.id}/message`, { text: "", skip: true })
        : await api<CliTurn>("POST", `/api/interviews/${iv.id}/message`, { text: a });
    }
    rl.close();
  }));

/* ---------------- pengaturan ---------------- */

program
  .command("set-pin <pin>")
  .description("Setel PIN web UI (4–12 digit)")
  .action(run((pin: string) => {
    const h = hashPin(pin);
    updateConfig((cfg) => {
      cfg.web.pinHash = h;
    });
    console.log(c.ok("✔ PIN disimpan."));
  }));

const channel = program.command("channel").description("Kanal chat");
channel
  .command("telegram <token>")
  .description("Simpan token bot Telegram (dari @BotFather) dan aktifkan kanal")
  .option("--allow <chatIds...>", "chat id yang diizinkan")
  .action(run((token: string, o: { allow?: string[] }) => {
    if (!/^\d+:[A-Za-z0-9_-]{30,}$/.test(token)) throw new Error("Format token bot tidak valid.");
    secrets().set(secretKeys.telegramBotToken, token);
    updateConfig((cfg) => {
      cfg.channels.telegram.enabled = true;
      if (o.allow) cfg.channels.telegram.allowlist = o.allow;
    });
    console.log(c.ok("✔ Telegram aktif. Kirim /start ke bot untuk melihat chat id kamu bila belum diizinkan."));
  }));
channel
  .command("whatsapp-install")
  .description("Pasang paket WhatsApp (Baileys) — opsional")
  .action(run(async () => {
    const p = await resolvePnpm(appRoot());
    // Jangan turunkan: di bawah 6.7.22 pesan masuk bisa dipalsukan (GHSA-qvv5-jq5g-4cgg), termasuk balasan "setuju".
    // Pakai ~, karena ^ juga mencakup 6.17.x yang rentan.
    const r = spawnSync(p.cmd, [...p.prefix, "--filter", "@claudia/daemon", "add", "@whiskeysockets/baileys@~6.7.22"], { cwd: appRoot(), stdio: "inherit" });
    if (r.status !== 0) throw new Error("Pemasangan gagal.");
    console.log(c.ok("✔ Terpasang. Sambungkan nomor di Claudia: Pengaturan → Kanal chat → Sambungkan WhatsApp."));
  }));

/* ---------------- layanan launchd ---------------- */

const LABELS = SERVICE_LABELS;
const agentsDir = () => path.join(os.homedir(), "Library", "LaunchAgents");
const uid = () => process.getuid?.() ?? 501;

function plist(label: string): string {
  const root = appRoot();
  const node = process.execPath;
  const home = paths().home;
  const logs = paths().logs;
  const envPath = [path.dirname(node), "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin", path.join(os.homedir(), ".local", "bin")].join(":");
  const args =
    label === "dev.claudia.daemon"
      ? [node, path.join(root, "apps", "daemon", "dist", "main.js")]
      : webLaunchArgs(root, node);
  const cwd = label === "dev.claudia.daemon" ? root : path.join(root, "apps", "web");
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${label}</string>
  <key>ProgramArguments</key>
  <array>${args.map((a) => `<string>${esc(a)}</string>`).join("")}</array>
  <key>WorkingDirectory</key><string>${esc(cwd)}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>CLAUDIA_HOME</key><string>${esc(home)}</string>
    <key>CLAUDIA_APP_ROOT</key><string>${esc(root)}</string>
    <key>PATH</key><string>${esc(envPath)}</string>
    <key>NODE_ENV</key><string>production</string>
    <key>PORT</key><string>3737</string>
    <key>HOSTNAME</key><string>127.0.0.1</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>AbandonProcessGroup</key><true/>
  <key>KeepAlive</key>
  <dict><key>SuccessfulExit</key><false/></dict>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>${esc(path.join(logs, `${label}.out.log`))}</string>
  <key>StandardErrorPath</key><string>${esc(path.join(logs, `${label}.err.log`))}</string>
</dict>
</plist>
`;
}

const service = program.command("service").description("Layanan latar belakang (launchd)");
service.command("install").description("Pasang dan jalankan layanan").action(run(() => {
  if (process.platform !== "darwin") throw new Error("Layanan launchd hanya di macOS. Di sistem lain jalankan: node apps/daemon/dist/main.js");
  fs.mkdirSync(agentsDir(), { recursive: true });
  for (const l of LABELS) {
    const file = path.join(agentsDir(), `${l}.plist`);
    spawnSync("launchctl", ["bootout", `gui/${uid()}/${l}`], { stdio: "ignore" });
    fs.writeFileSync(file, plist(l));
    const r = spawnSync("launchctl", ["bootstrap", `gui/${uid()}`, file], { encoding: "utf8" });
    if (r.status !== 0) throw new Error(`Gagal memasang ${l}: ${r.stderr}`);
    try {
      addManifestEntry({ kind: "launch_agent", value: l, file });
    } catch (e) {
      console.log(c.warn(`! ${(e as Error).message}`));
    }
    console.log(c.ok(`✔ ${l}`));
  }
}));
service.command("restart").description("Mulai ulang layanan").action(run(() => {
  for (const l of LABELS) spawnSync("launchctl", ["kickstart", "-k", `gui/${uid()}/${l}`], { stdio: "inherit" });
  console.log(c.ok("✔ Dimulai ulang."));
}));
service.command("uninstall").description("Hapus layanan (data tetap)").action(run(() => {
  for (const l of LABELS) {
    spawnSync("launchctl", ["bootout", `gui/${uid()}/${l}`], { stdio: "ignore" });
    fs.rmSync(path.join(agentsDir(), `${l}.plist`), { force: true });
  }
  console.log(c.ok("✔ Layanan dihapus. Data di ~/claudia tidak disentuh."));
}));

/* ---------------- backup, update, rollback ---------------- */

program
  .command("backup")
  .description("Cadangkan data Claudia ke ~/claudia/backups")
  .option("--with-logins", "ikut sertakan profil browser (cookie login)")
  .option("--sandi", "kunci arsip dengan sandi (AES-256-GCM). Sandi tidak disimpan: tanpa sandi itu arsip tidak bisa dibuka")
  .option("--ke <folder>", "salin juga arsip terkunci ke folder kedua (disk luar atau folder cloud); wajib bersama --sandi")
  .action(run(async (o: { withLogins?: boolean; sandi?: boolean; ke?: string }) => {
    const secondDir = o.ke ?? (o.sandi ? loadConfig().backup.secondDir || undefined : undefined);
    if (o.ke && !o.sandi) throw new Error("Salinan ke lokasi kedua wajib dikunci sandi. Tambahkan --sandi.");
    const passphrase = o.sandi ? await backupPassphrase(true) : undefined;
    const db = openDb();
    try {
      const r = backupArchive(db, { includeBrowserProfiles: !!o.withLogins, passphrase, secondDir });
      console.log(c.ok(`✔ ${r.file}${r.encrypted ? " (dikunci sandi)" : ""}`));
      if (r.browserFile) console.log(c.ok(`✔ ${r.browserFile}`));
      for (const f of r.copies) console.log(c.ok(`✔ Salinan: ${f}`));
      if (r.encrypted) console.log(c.warn("! Simpan sandinya di tempat aman. Claudia tidak menyimpannya; bila lupa, arsip ini tidak bisa dibuka."));
      else console.log(c.dim("  Arsip ini tidak dikunci dan memuat token serta isi persona. Untuk menguncinya: claudia backup --sandi"));
    } finally {
      db.close();
    }
  }));

program
  .command("restore <arsip>")
  .description("Pulihkan dari arsip backup (layanan dihentikan dulu)")
  .option("--sandi", "ketik sandi untuk arsip yang dikunci")
  .action(run(async (file: string, o: { sandi?: boolean }) => {
    const archive = path.resolve(file);
    const locked = fs.existsSync(archive) && isEncryptedArchive(archive);
    const passphrase = locked ? await backupPassphrase(false) : undefined;
    if (!locked && o.sandi) console.log(c.dim("  Arsip ini tidak dikunci; sandi tidak diperlukan."));
    if (process.platform === "darwin") for (const l of LABELS) spawnSync("launchctl", ["bootout", `gui/${uid()}/${l}`], { stdio: "ignore" });
    restore(archive, { passphrase });
    console.log(c.ok("✔ Dipulihkan. Jalankan: claudia service install"));
  }));

/** Baca sandi tanpa menampilkannya di layar. Tidak pernah ditulis ke berkas, log, atau riwayat perintah. */
function askHidden(question: string): Promise<string> {
  const stdin = process.stdin;
  if (!stdin.isTTY) throw new Error("Sandi hanya bisa diketik di terminal. Untuk skrip, isi variabel lingkungan CLAUDIA_SANDI_CADANGAN.");
  process.stdout.write(question);
  return new Promise((resolve) => {
    let buf = "";
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    const done = () => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.off("data", onData);
      process.stdout.write("\n");
    };
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n" || ch === "\u0004") return done(), resolve(buf);
        if (ch === "\u0003") return done(), process.exit(130);
        if (ch === "\u007f" || ch === "\b") buf = buf.slice(0, -1);
        else buf += ch;
      }
    };
    stdin.on("data", onData);
  });
}

async function backupPassphrase(confirmTwice: boolean): Promise<string> {
  const fromEnv = process.env.CLAUDIA_SANDI_CADANGAN;
  const pass = fromEnv ?? (await askHidden("Sandi cadangan: "));
  if (pass.length < MIN_PASSPHRASE) throw new Error(`Sandi cadangan minimal ${MIN_PASSPHRASE} karakter.`);
  if (confirmTwice && fromEnv === undefined && (await askHidden("Ulangi sandi: ")) !== pass) throw new Error("Sandi tidak sama. Cadangan dibatalkan.");
  return pass;
}

async function confirm(question: string): Promise<boolean> {
  if (!process.stdin.isTTY) throw new Error("Perlu konfirmasi, tetapi ini bukan terminal interaktif. Tambahkan --ya untuk melanjutkan.");
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const a = (await rl.question(`${question} (y/N) `)).trim().toLowerCase();
  rl.close();
  return a === "y" || a === "ya";
}

function printCheck(r: CheckResult) {
  console.log(`Sekarang : v${r.current.version} ${c.dim(`(${r.current.commit.slice(0, 7)})`)}`);
  console.log(`Terbaru  : ${releaseLabel(r.latest)} ${c.dim(`(${r.latest.commit.slice(0, 7)}), kanal ${r.channel}`)}`);
  if (!r.available) return console.log(c.ok("✔ Claudia sudah versi terbaru."));
  console.log(c.warn("! Pembaruan tersedia. Perubahan:"));
  for (const n of r.notes) console.log(`  - ${n}`);
  if (r.notes.length >= 20) console.log(c.dim("  …(20 terbaru)"));
}

function sourceHelp(e: unknown): never {
  if (e instanceof UpdateError && e.code === "no-source") {
    console.error(c.fail("✖ Sumber pembaruan belum diatur."));
    console.error("  Atur dengan: claudia update --sumber <url-git>   (contoh: https://github.com/pemilik/claudia.git)");
    process.exit(1);
  }
  die(e);
}

program
  .command("update")
  .description("Periksa dan pasang pembaruan Claudia (dibangun terpisah, diuji, ditukar; gagal = versi lama tetap)")
  .option("--cek", "hanya periksa, jangan pasang")
  .option("--kanal <kanal>", "stable (rilis bertanda v*) atau main")
  .option("--sumber <url>", "atur sumber pembaruan (remote git repo aplikasi)")
  .option("--ya", "lanjut tanpa bertanya")
  .option("--tanpa-uji-kering", "lewati dry-run job saat uji coba (doctor dan uji migrasi tetap jalan)")
  .action(async (o: { cek?: boolean; kanal?: string; sumber?: string; ya?: boolean; tanpaUjiKering?: boolean }) => {
    try {
      if (o.kanal) {
        if (o.kanal !== "stable" && o.kanal !== "main") throw new Error('Kanal harus "stable" atau "main".');
        updateConfig((cfg) => {
          cfg.update.channel = o.kanal as UpdateChannel;
        });
        console.log(c.ok(`✔ Kanal pembaruan: ${o.kanal}`));
      }
      if (o.sumber) console.log(c.ok(`✔ Sumber pembaruan: ${await setUpdateSource(o.sumber)}`));
      const src = await getUpdateSource();
      if (!src.configured) return sourceHelp(new UpdateError("", "no-source"));
      console.log(c.dim(`Sumber: ${src.url}`));
      const db = openDb();
      let r: CheckResult;
      try {
        r = await checkAndStore(db);
      } finally {
        db.close();
      }
      printCheck(r);
      if (o.cek || (!o.ya && (o.kanal || o.sumber) && !process.stdin.isTTY) || !r.available) return;
      const running = (() => {
        const d = openDb();
        try {
          return (d.prepare("SELECT COUNT(*) AS n FROM runs WHERE status = 'running'").get() as { n: number }).n;
        } finally {
          d.close();
        }
      })();
      if (running > 0) console.log(c.warn(`! ${running} run sedang berjalan; akan terputus saat layanan dimulai ulang (run biasa dicoba ulang otomatis).`));
      if (!o.ya && !(await confirm("Pasang pembaruan sekarang?"))) return console.log("Dibatalkan.");
      const res = await applyUpdate({
        skipDryRun: o.tanpaUjiKering,
        onProgress: (m) => console.log(c.dim(`→ ${m}`)),
      });
      for (const w of res.warnings) console.log(c.warn(`! ${w}`));
      if (res.status === "uptodate") return console.log(c.ok("✔ Claudia sudah versi terbaru."));
      console.log(c.ok(`✔ Diperbarui ke v${res.to.version} (${res.to.commit.slice(0, 7)}).`) + (res.healthVerified ? c.dim(" Layanan baru berjalan baik.") : ""));
      console.log(c.dim("  Versi sebelumnya disimpan; kembali dengan: claudia rollback"));
    } catch (e) {
      sourceHelp(e);
    }
  });

program
  .command("rollback")
  .description("Kembali ke versi sebelum update terakhir (satu versi sebelumnya disimpan)")
  .option("--ya", "lanjut tanpa bertanya")
  .option("--db", "paksa pulihkan database ke cadangan sebelum update (data sejak update hilang; salinannya disimpan)")
  .option("--tanpa-db", "jangan pulihkan database")
  .action(run(async (o: { ya?: boolean; db?: boolean; tanpaDb?: boolean }) => {
    if (o.db && o.tanpaDb) throw new Error("Pilih salah satu: --db atau --tanpa-db.");
    if (!o.ya && !(await confirm("Kembali ke versi sebelumnya?"))) return console.log("Dibatalkan.");
    const r = await rollbackUpdate({
      restoreDb: o.db ? "yes" : o.tanpaDb ? "no" : "auto",
      onProgress: (m) => console.log(c.dim(`→ ${m}`)),
    });
    for (const w of r.warnings) console.log(c.warn(`! ${w}`));
    console.log(c.ok(`✔ Kembali ke v${r.to.version} (${r.to.commit.slice(0, 7)}).`));
    console.log(r.dbRestored ? c.dim(`  Database dipulihkan dari cadangan; salinan sebelum rollback: ${paths().db}.before-rollback`) : c.dim("  Database dibiarkan apa adanya."));
  }));

// Dipanggil otomatis oleh `claudia update` pada kode BARU dengan CLAUDIA_HOME = salinan data. Bukan untuk dipakai langsung.
program
  .command("update-selftest", { hidden: true })
  .option("--tanpa-uji-kering")
  .action(async (o: { tanpaUjiKering?: boolean }) => {
    let report;
    try {
      report = await runTrial({ dryRun: !o.tanpaUjiKering });
    } catch (e) {
      report = {
        ok: false, migrations: { from: 0, to: 0 }, doctor: { ok: 0, warn: 0, fail: 0, failed: [] },
        dryRun: { status: "skipped", detail: "" }, warnings: [], error: (e as Error).message,
      };
    }
    console.log(JSON.stringify({ claudiaSelfTest: report }));
  });

program
  .command("siapkan")
  .description("Periksa dan siapkan perlengkapan Claudia")
  .option("--ya", "setujui pemasangan perlengkapan yang kurang")
  .option("--opsional", "sertakan suara, Codex, dan Gemini")
  .option("--coba", "lewati plugin global dan aplikasi tambahan")
  .option("--dry-run", "tampilkan rencana tanpa memasang apa pun")
  .option("--id <id>", "siapkan satu perlengkapan beserta kebutuhannya")
  .option("--interaktif", "izinkan langkah manual di Terminal")
  .option("--json", "kemajuan satu objek JSON per baris")
  .option("--cek", "hanya periksa perlengkapan")
  .action(run(async (o: { ya?: boolean; opsional?: boolean; coba?: boolean; dryRun?: boolean; id?: string; interaktif?: boolean; json?: boolean; cek?: boolean }) => {
    let claudeBin = "claude";
    try { claudeBin = loadConfig().claudeBin; } catch { /* dapat berjalan sebelum init */ }
    if (o.cek) { console.log(JSON.stringify(checkPrereqs(prereqContext({ claudeBin })))); return; }
    if (!o.ya && !o.dryRun && !(await confirm("Pasang perlengkapan yang belum siap?"))) return;
    const events = await preparePrereqs({ optional: o.opsional, coba: o.coba, dryRun: o.dryRun, id: o.id,
      interactive: !!o.interaktif && !!process.stdin.isTTY, context: () => prereqContext({ claudeBin }),
      onProgress: (event) => console.log(o.json ? JSON.stringify(event) : `${event.state === "ready" ? "✓" : event.state === "installing" ? "→" : "!"} ${event.name}: ${event.detail}`) });
    if (events.some((e) => e.state === "error")) process.exitCode = 1;
  }));

program
  .command("plugins")
  .description("Pasang/perbarui plugin Claude Code yang dipakai Claudia")
  .action(run(() => {
    const cfg = loadConfig();
    // Hanya plugin/marketplace yang benar-benar baru dicatat di manifest (dicopot oleh uninstall --bersih).
    for (const r of installClaudePlugins({ claudeBin: cfg.claudeBin, home: os.homedir(), manifestFile: manifestPath() })) {
      const p = PLUGINS.find((x) => x.key === r.key)!;
      console.log(r.ok ? c.ok(`✔ ${p.key}`) : c.warn(`! ${p.key} gagal dipasang — coba manual: claude plugin install ${p.installId}`));
    }
  }));

function printUninstallReport(r: UninstallReport) {
  console.log(`\n${c.b("Ringkasan pencopotan")}${r.manifest ? "" : c.dim(" (tanpa manifest — instalasi lama)")}`);
  if (r.removed.length) {
    console.log(c.ok("Dicopot:"));
    for (const x of r.removed) console.log(`  ✔ ${x}`);
  } else console.log(c.dim("Tidak ada yang dicopot."));
  if (r.left.length) {
    console.log(c.warn(r.manifest ? "Tersisa:" : "Mungkin tersisa (periksa sendiri):"));
    for (const x of r.left) {
      console.log(`  ! ${x.item} ${c.dim(`— ${x.reason}`)}`);
      if (x.command) console.log(`      ${c.dim("perintah:")} ${x.command}`);
    }
  } else console.log(c.ok("Tidak ada yang tersisa. Mac kembali seperti sebelum Claudia."));
}

program
  .command("uninstall")
  .description("Copot Claudia. Tanpa opsi: hanya layanan, data tetap. --bersih: kembalikan Mac seperti sebelum Claudia")
  .option("--bersih", "copot semua yang ditambahkan installer (dari manifest instalasi), lalu data ~/claudia")
  .option("--purge", "sama dengan --bersih (termasuk menghapus data)")
  .option("--ya", "setujui semua langkah tanpa bertanya (termasuk menghapus data)")
  .action(run(async (o: { bersih?: boolean; purge?: boolean; ya?: boolean }) => {
    if (!o.bersih && !o.purge) {
      if (process.platform === "darwin") {
        for (const l of LABELS) {
          spawnSync("launchctl", ["bootout", `gui/${uid()}/${l}`], { stdio: "ignore" });
          fs.rmSync(path.join(agentsDir(), `${l}.plist`), { force: true });
        }
      }
      return console.log(c.ok(`✔ Layanan Claudia dicopot; data tetap di ${paths().home}. Copot bersih: claudia uninstall --bersih`));
    }
    if (!o.ya && !process.stdin.isTTY) throw new Error("Copot bersih perlu konfirmasi, tetapi ini bukan terminal interaktif. Tambahkan --ya untuk menyetujui semua langkah.");
    const rl = o.ya ? undefined : readline.createInterface({ input: process.stdin, output: process.stdout });
    let claudeBin = "claude";
    try {
      claudeBin = loadConfig().claudeBin;
    } catch { /* konfigurasi tidak terbaca: pakai claude di PATH */ }
    try {
      const report = await cleanUninstall({
        home: os.homedir(),
        claudiaHome: paths().home,
        appsDir: process.env.CLAUDIA_APPS_DIR || "/Applications",
        claudeBin,
        confirm: async (title, lines) => {
          console.log(`\n${c.b(title)}`);
          for (const l of lines) console.log(`  - ${l}`);
          if (!rl) return true;
          const a = (await rl.question("Copot kelompok ini? (y/N) ")).trim().toLowerCase();
          return a === "y" || a === "ya";
        },
        confirmDeleteData: async (dir) => {
          console.log(`\n${c.b("Data Claudia")}\n  - ${dir} (persona, database, log, cadangan)`);
          if (!rl) return true;
          return (await rl.question(`Ketik HAPUS untuk menghapus ${dir} beserta semua persona: `)).trim() === "HAPUS";
        },
      });
      printUninstallReport(report);
    } finally {
      rl?.close();
    }
  }));

program.parseAsync().catch(die);
