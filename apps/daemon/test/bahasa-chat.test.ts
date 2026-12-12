import { describe, it, expect, afterAll } from "vitest";
import {
  initHome, updateConfig, getRolePack, mergeWithPack, writePersona, enqueueRun, claimNextRun, executeRun, requestApproval,
  transition, registerChannel, unregisterChannel, Worker, type ClaudeResult,
} from "@claudia/core";
import { handleMessage } from "../src/gateway/commands.js";

// Glosarium (docs/03-desain-rasi.md): di chat dan notifikasi tidak ada "run", "job", "approval", atau "persona".
// Nama perintah (/run, /approve) adalah perintah, bukan kalimat.
const teknis = (teks: string) => teks.replace(/\/[a-z]+/g, "").match(/\b(run|jobs?|approval)\b|run\s*#|persona/gi) ?? [];

const { db } = initHome();
const config = updateConfig((c) => { c.claudeBin = process.env.FAKE_CLAUDE!; });
writePersona(db, mergeWithPack({ id: "dosen", name: "Dosen" }, getRolePack("dosen")));
const sent: string[] = [];
registerChannel({ name: "uji-bahasa", notifyOwner: async (t) => void sent.push(t), reply: async (_s, t) => void sent.push(t), approval: async () => {} });
afterAll(() => unregisterChannel("uji-bahasa"));

const hasil = (outcome: ClaudeResult["outcome"], error?: string): ClaudeResult =>
  ({ outcome, error, sessionId: "s", resultText: "", tokensIn: 1, tokensOut: 1, costUsd: 0, exitCode: 0, durationMs: 1 });

describe("bahasa chat", () => {
  const chat = (teks: string) => handleMessage({ db, config: () => config, worker: new Worker({ db, config: () => config }) }, "telegram", "42", teks);

  it("balasan perintah tidak memakai istilah teknis", async () => {
    const run = enqueueRun(db, { personaId: "dosen", source: "manual", prompt: "Kirim laporan" });
    transition(db, run.id, "running");
    const izin = await requestApproval(db, { runId: run.id, action: "Kirim laporan", summary: "Uji", ttlHours: 24 });
    const balasan = [
      "/help", "/status", "/jobs", "/run tidak-ada", "/run rekap-tugas-mingguan", `/approve ${izin.id}`, `/approve ${izin.id}`,
      "/reject 9999", "/stop abc", "/stop 9999", "rangkum tugas",
    ].map(chat);
    for (const b of balasan) expect(teknis(b), b).toEqual([]);
    db.prepare("UPDATE runs SET status = 'canceled' WHERE status IN ('queued','waiting_approval','running')").run();
  });

  it("notifikasi selesai dan gagal tidak memakai istilah teknis", async () => {
    for (const [outcome, error] of [["success"], ["error"]] as [ClaudeResult["outcome"], string?][]) {
      enqueueRun(db, { personaId: "dosen", jobId: "rekap-tugas-mingguan", source: "schedule", prompt: "rekap", maxRetries: 0 });
      await executeRun({ db, config, runClaudeImpl: async () => hasil(outcome, error) }, claimNextRun(db, 1)!);
    }
    expect(sent.length).toBeGreaterThanOrEqual(2);
    for (const s of sent) expect(teknis(s), s).toEqual([]);
  });
});
