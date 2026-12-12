import { execFile } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";

// Skrip menjalankan daemon dari dist/: butuh `pnpm build:core` lebih dulu (sama seperti tes pemasang).
const script = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../scripts/uji-wawancara.mjs");

function jalankan(args: string[], env: NodeJS.ProcessEnv = {}): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(process.execPath, [script, ...args], { env: { ...process.env, ...env }, maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({ code: err ? Number(err.code ?? 1) : 0, stdout, stderr });
    });
  });
}

describe("uji penerimaan wawancara (scripts/uji-wawancara.mjs)", () => {
  it("menolak memakai Claude asli tanpa CLAUDIA_UJI_CLAUDE_ASLI=1", async () => {
    const r = await jalankan([], { CLAUDIA_UJI_CLAUDE_ASLI: "" });
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("CLAUDIA_UJI_CLAUDE_ASLI=1");
  });

  it("--palsu: tiga pemilik tiruan lulus dan biaya/giliran tercatat", async () => {
    // Satu proses (dan satu daemon) per skenario, berjalan paralel: rantai giliran claude palsu tiap skenario
    // berurutan, jadi menjalankan ketiganya dalam satu proses membuat tes ini paling lama di daemon.
    // @ts-expect-error skrip .mjs tanpa deklarasi tipe
    const { SKENARIO } = await import("../../../scripts/uji-wawancara.mjs");
    const ids = (SKENARIO as { id: string }[]).map((s) => s.id);
    expect(ids).toEqual(["dosen", "penjual", "cs"]);
    const runs = await Promise.all(ids.map((id) => jalankan(["--palsu", "--json", "--skenario", id])));
    const skenario = runs.flatMap((r, i) => {
      expect(r.code, `${ids[i]}: ${r.stderr}`).toBe(0);
      const out = JSON.parse(r.stdout);
      expect(out.lulus).toBe(true);
      return out.skenario;
    });
    expect(skenario.map((s: { id: string }) => s.id)).toEqual(["dosen", "penjual", "cs"]);
    for (const s of skenario) {
      expect(s.giliranPemilik).toBeGreaterThanOrEqual(5);
      expect(s.panggilan).toBeGreaterThan(s.giliranPemilik);
      expect(s.biayaUsd).toBeGreaterThan(0);
    }
  }, 120_000);

  it("penilaian menangkap babak dilompati, slot wajib kosong, dan misi tanpa kontrak", async () => {
    // @ts-expect-error skrip .mjs tanpa deklarasi tipe
    const { nilai, SKENARIO } = await import("../../../scripts/uji-wawancara.mjs");
    const butir = nilai(SKENARIO[0], {
      lastStage: 3,
      turns: [{ before: 1, after: 3, reply: "halo [[SLOT:x=terisi]]", closedSlots: [{ id: "volume", required: true, status: "kurang" }] }],
      summaries: { "1": "x" },
      roles: { status: "menunggu", proposed: [], chosen: [] },
      spec: { role_pack: "umum", jobs: [{ id: "tanpa", approval: "none" }] },
      knowledge: [],
    }) as { nama: string; ok: boolean }[];
    expect(butir.filter((b) => b.ok)).toEqual([]);
  });
});
