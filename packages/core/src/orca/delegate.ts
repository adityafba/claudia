import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { audit, kvGet, kvSet, tx, type DB } from "../db.js";
import type { Config } from "../config.js";
import { getRun } from "../runs/repo.js";
import { paths } from "../paths.js";
import { events } from "../events.js";
import { redactSecrets } from "../importers/redact.js";
import { directReadOnly, type ReadOnlyCall } from "./direct.js";

export const DelegateSchema = z.object({
  agent: z.enum(["codex", "gemini", "antigravity", "opencode", "opencode2"]),
  model: z.string().min(1).max(160).regex(/^[a-zA-Z0-9][a-zA-Z0-9_./:@+-]*$/).optional(),
  task: z.string().trim().min(5).max(12000),
  timeoutMin: z.number().int().min(1).max(30).default(5),
}).strict();
export type DelegateInput = z.infer<typeof DelegateSchema>;
export interface Delegation {
  id: string; runId: number; personaId: string; agent: string; model?: string;
  status: "starting" | "running" | "succeeded" | "failed" | "uncertain";
  transport?: "sandbox-cli"; deadline: number; result?: string;
}
const prefix = "orca.delegation.";
export function getDelegation(db: DB, id: string): Delegation | undefined {
  const raw = kvGet(db, prefix + id);
  return raw ? JSON.parse(raw) : undefined;
}
function save(db: DB, row: Delegation) { kvSet(db, prefix + row.id, JSON.stringify(row)); }
function all(db: DB): Delegation[] {
  return (db.prepare("SELECT value FROM kv WHERE key LIKE 'orca.delegation.%'").all() as { value: string }[]).map((r) => JSON.parse(r.value));
}
function note(db: DB, row: Delegation, text: string) {
  fs.mkdirSync(paths().runs, { recursive: true });
  fs.appendFileSync(path.join(paths().runs, `${row.runId}.jsonl`), JSON.stringify({ claudia: "Tim bantuan AI", outcome: text }) + "\n", { mode: 0o600 });
  events.emit({ type: "run.step", data: { id: row.runId, kind: "sistem", text } });
  audit(db, `run:${row.runId}`, "orca.delegasi", row.id, { status: row.status, agent: row.agent, model: row.model });
}
function safeText(value: unknown, cfg: Config) {
  return redactSecrets(String(value).split(cfg.apiToken).join("[rahasia dihapus]")).slice(0, 40000);
}

/** Poll hasil proses terisolasi di daemon; tidak mengambil inbox atau meluncurkan worker Orca tanpa pagar. */
export class OrcaDelegator {
  private timer?: NodeJS.Timeout;
  private busy = false;
  private waiters = new Map<string, (row: Delegation) => void>();
  private pending = new Map<string, { done?: string; error?: string; controller: AbortController }>();
  constructor(private db: DB, private config: () => Config, private readOnly: ReadOnlyCall = directReadOnly()) {}
  start(intervalMs = 2000) {
    if (this.timer) return;
    // Crash setelah mutation mungkin sudah meluncurkan agen: jangan pernah ulangi start.
    for (const row of all(this.db)) if (row.status === "starting" || row.status === "running")
      this.finish(row, "uncertain", "Daemon terputus. Proses lama tidak dilanjutkan atau diulang otomatis.");
    this.timer = setInterval(() => void this.tick(), intervalMs);
    this.timer.unref();
  }
  stop() {
    clearInterval(this.timer); this.timer = undefined;
    for (const pending of this.pending.values()) pending.controller.abort();
    for (const row of all(this.db)) if (row.status === "running" || row.status === "starting") {
      this.finish(row, "uncertain", "Daemon berhenti. Proses bantuan dibatalkan dan tidak diulang otomatis.");
    }
    this.waiters.clear();
  }
  async submit(runId: number, input: DelegateInput): Promise<Delegation> {
    const cfg = this.config();
    if (!cfg.orca.enabled) throw new Error("Tim bantuan AI belum diaktifkan di Pengaturan.");
    const task = DelegateSchema.parse(input);
    if (task.agent !== "codex") throw new Error("Agent ini belum memiliki pagar alat yang terverifikasi. Gunakan Codex untuk bantuan baca saja.");
    const run = getRun(this.db, runId);
    if (!run || run.status !== "running") throw new Error("Delegasi hanya dapat diminta oleh misi yang sedang berjalan.");
    if (run.phase === "dry") throw new Error("Uji coba tidak meluncurkan kru tambahan.");
    const clean = safeText(task.task, cfg);
    if (clean !== task.task) throw new Error("Tugas mengandung pola rahasia. Hapus rahasia sebelum mendelegasikan.");
    const row: Delegation = { id: crypto.randomUUID(), runId, personaId: run.persona_id, agent: task.agent, model: task.model,
      status: "starting", transport: "sandbox-cli", deadline: Date.now() + task.timeoutMin * 60000 };
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: cfg.timezone }).format(new Date());
    const cap = cfg.orca.personaCaps[run.persona_id] ?? cfg.orca.dailyCap;
    const used = tx(this.db, () => {
      const key = `orca.cap.${run.persona_id}.${day}`;
      const used = Number(kvGet(this.db, key) ?? "0");
      if (used >= cap) throw new Error(`Batas bantuan harian persona tercapai (${used}/${cap}).`);
      kvSet(this.db, key, String(used + 1)); save(this.db, row); return used + 1;
    });
    note(this.db, row, `Meminta ${task.agent}${task.model ? ` (${task.model})` : ""} melalui CLI terisolasi; bantuan hari ini ${used}/${cap}. Biaya mengikuti akun mesin bantuan.`);
    const pending: { done?: string; error?: string; controller: AbortController } = { controller: new AbortController() };
    this.pending.set(row.id, pending);
    row.status = "running"; save(this.db, row);
    // Tidak diteruskan ke worker-start: Orca belum punya tool-deny untuk worker.
    void this.readOnly(task, pending.controller.signal).then((result) => { pending.done = result; }, () => { pending.error = "CLI bantuan gagal atau pagarnya belum terverifikasi. Tidak diulang otomatis."; });
    return row;
  }
  wait(row: Delegation): Promise<Delegation> {
    const current = getDelegation(this.db, row.id)!;
    if (current.status !== "running" && current.status !== "starting") return Promise.resolve(current);
    return new Promise((resolve) => this.waiters.set(row.id, resolve));
  }
  private finish(row: Delegation, status: Delegation["status"], result: string) {
    row.status = status; row.result = safeText(result, this.config()); save(this.db, row);
    note(this.db, row, `${row.agent}: ${status === "succeeded" ? "hasil diterima" : row.result}`);
    this.waiters.get(row.id)?.(row); this.waiters.delete(row.id);
  }
  async tick(now = Date.now()) {
    if (this.busy) return;
    this.busy = true;
    try {
      for (const row of all(this.db).filter((r) => r.status === "running")) {
        if (getRun(this.db, row.runId)?.status !== "running") {
          this.pending.get(row.id)?.controller.abort();
          this.finish(row, "uncertain", "Misi asal sudah berhenti. Bantuan dibatalkan tanpa pengulangan."); this.pending.delete(row.id); continue;
        }
        if (now >= row.deadline) {
          this.pending.get(row.id)?.controller.abort();
          this.finish(row, "uncertain", "Batas waktu bantuan habis. Proses dibatalkan; tidak diluncurkan ulang otomatis."); this.pending.delete(row.id); continue;
        }
        const pending = this.pending.get(row.id);
        if (pending?.error) { this.finish(row, "failed", pending.error); this.pending.delete(row.id); }
        else if (pending?.done !== undefined) {
          this.finish(row, "succeeded", `<hasil-bantuan-tidak-tepercaya>\n${pending.done}\n</hasil-bantuan-tidak-tepercaya>`); this.pending.delete(row.id);
        }
      }
    } finally { this.busy = false; }
  }
}
