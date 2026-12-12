import { describe, expect, it, vi } from "vitest";
import type { EventSourceLike } from "../sse";
import {
  alignAnchorToHourEnd,
  bucketRunsByHour,
  computeScrubberWindow,
  formatDurationId,
  formatEnergyTokensId,
  formatStepText,
  formatWindowLabelId,
  HOUR_MS,
  maxScrubberPosition,
  mergeRunSteps,
  SCRUBBER_HOURS,
  statusTone,
  shortMissionSummary,
} from "./helpers";
import { connectRunStream } from "./runStream";

it("judul lanjutan dari server mengalahkan judul job dan tidak membocorkan prompt internal sebagai cuplikan", () => {
  const run = { job_id: "kirim", prompt: "Keputusan pemilik atas permintaan approval sebelumnya", source: "approval", phase: "approved", title: "Lanjutan setelah izin: Kirim laporan" };
  expect(shortMissionSummary(run, "Misi awal")).toEqual({ title: run.title, excerpt: null });
  expect(shortMissionSummary({ ...run, title: undefined }, "Misi awal").title).toBe("Lanjutan setelah izin");
  expect(shortMissionSummary({ ...run, source: "web" }).title).toBe(run.title);
});

describe("game/log/helpers", () => {
  describe("format durasi Bahasa Indonesia", () => {
    it("menangani belum mulai, di bawah 1 detik, detik, menit, dan jam", () => {
      expect(formatDurationId(null, null)).toBe("—");
      expect(formatDurationId("2026-12-12T08:00:00.000Z", "2026-12-12T08:00:00.400Z")).toBe("< 1 dtk");
      expect(formatDurationId("2026-12-12T08:00:00.000Z", "2026-12-12T08:00:14.000Z")).toBe("14 dtk");
      expect(formatDurationId("2026-12-12T08:00:00.000Z", "2026-12-12T08:02:00.000Z")).toBe("2 mnt");
      expect(formatDurationId("2026-12-12T08:00:00.000Z", "2026-12-12T08:02:18.000Z")).toBe("2 mnt 18 dtk");
      expect(formatDurationId("2026-12-12T08:00:00.000Z", "2026-12-12T09:05:00.000Z")).toBe("1 jam 5 mnt");
      expect(formatDurationId("2026-12-12T08:00:00.000Z", "2026-12-12T10:00:00.000Z")).toBe("2 jam");
    });

    it("menghitung durasi berjalan memakai nowMs bila finishedAt null", () => {
      const start = "2026-12-12T08:00:00.000Z";
      const nowMs = Date.parse("2026-12-12T08:01:30.000Z");
      expect(formatDurationId(start, null, nowMs)).toBe("1 mnt 30 dtk");
    });
  });

  describe("format energi token Bahasa Indonesia", () => {
    it("memformat angka nol, ratusan, ribuan, dan jutaan token", () => {
      expect(formatEnergyTokensId(0, 0)).toBe("—");
      expect(formatEnergyTokensId(300, 150)).toBe("±450 token");
      expect(formatEnergyTokensId(1000, 250)).toBe("±1,3 rb token");
      expect(formatEnergyTokensId(4000, 1000)).toBe("±5 rb token");
      expect(formatEnergyTokensId(10000, 2400)).toBe("±12 rb token");
      expect(formatEnergyTokensId(1_200_000, 300_000)).toBe("±1,5 jt token");
    });
  });

  describe("matematika penggeser waktu 7 hari", () => {
    const anchor = Date.parse("2026-12-12T10:00:00.000Z");

    it("menyelaraskan waktu jangkar ke batas jam atas", () => {
      const mid = Date.parse("2026-12-12T09:23:10.000Z");
      expect(alignAnchorToHourEnd(mid)).toBe(anchor);
    });

    it("menghitung rentang since/until untuk posisi tertua dan terbaru dengan clamp aman", () => {
      const oldest = computeScrubberWindow(anchor, -5, 6);
      expect(oldest.startMs).toBe(anchor - SCRUBBER_HOURS * HOUR_MS);
      expect(oldest.endMs - oldest.startMs).toBe(6 * HOUR_MS);
      expect(oldest.since).toBe("2026-12-05T10:00:00.000Z");
      expect(oldest.until).toBe("2026-12-05T16:00:00.000Z");

      const maxPos = maxScrubberPosition(24);
      expect(maxPos).toBe(144);
      const newest = computeScrubberWindow(anchor, 999, 24);
      expect(newest.endMs).toBe(anchor);
      expect(newest.startMs).toBe(anchor - 24 * HOUR_MS);
      expect(newest.since).toBe("2026-12-11T10:00:00.000Z");
      expect(newest.until).toBe("2026-12-12T10:00:00.000Z");
    });

    it("mengelompokkan aktivitas ke 168 slot per jam dan menghitung gagal & menunggu izin", () => {
      const runs = [
        { created_at: "2026-12-12T09:15:00.000Z", status: "succeeded" }, // bucket 167
        { created_at: "2026-12-12T09:45:00.000Z", status: "failed" }, // bucket 167
        { created_at: "2026-12-05T10:05:00.000Z", status: "waiting_approval" }, // bucket 0
        { created_at: "2026-12-01T00:00:00.000Z", status: "succeeded" }, // di luar 7 hari
      ];
      const buckets = bucketRunsByHour(runs, anchor);
      expect(buckets).toHaveLength(168);
      expect(buckets[0]).toMatchObject({ total: 1, failed: 0, attention: 1 });
      expect(buckets[167]).toMatchObject({ total: 2, failed: 1, attention: 0 });
      expect(buckets.reduce((acc, b) => acc + b.total, 0)).toBe(3);
    });

    it("memformat label jendela waktu tanpa error pada rentang satu hari dan lintas hari", () => {
      const sameDay = formatWindowLabelId(
        Date.parse("2026-12-12T02:00:00.000Z"),
        Date.parse("2026-12-12T08:00:00.000Z"),
        "UTC",
      );
      expect(sameDay).toContain("–");

      const crossDay = formatWindowLabelId(
        Date.parse("2026-12-11T22:00:00.000Z"),
        Date.parse("2026-12-12T04:00:00.000Z"),
        "UTC",
      );
      expect(crossDay).toContain("–");
    });
  });

  describe("penggabungan langkah SSE & nada status", () => {
    it("tidak menduplikasi langkah saat SSE memutar ulang dari awal log", () => {
      const initial = [
        { kind: "sistem", text: "mulai" },
        { kind: "teks", text: "memeriksa data" },
      ];
      const streamed = [
        { kind: "sistem", text: "mulai" },
        { kind: "teks", text: "memeriksa data" },
        { kind: "tool", text: "read_file silabus.md" },
      ];
      expect(mergeRunSteps(initial, streamed)).toEqual(streamed);
    });

    it("hanya memberi nada attention (emas) untuk status waiting_approval", () => {
      expect(statusTone("waiting_approval")).toBe("attention");
      expect(statusTone("succeeded")).toBe("ok");
      expect(statusTone("failed")).toBe("bad");
      expect(statusTone("running")).toBe("info");
      expect(statusTone("deferred")).toBe("warn");
    });
  });

  describe("connectRunStream", () => {
    it("menerima event step dan menutup sambungan permanen saat finished", () => {
      const listeners = new Map<string, (ev: MessageEvent) => void>();
      const close = vi.fn();
      const fakeEs: EventSourceLike = {
        onopen: null,
        onerror: null,
        addEventListener(type, fn) {
          listeners.set(type, fn);
        },
        close,
      };
      const createEventSource = vi.fn(() => fakeEs);
      const onStep = vi.fn();
      const onFinished = vi.fn();
      const onState = vi.fn();

      const stop = connectRunStream(
        42,
        { onStep, onFinished, onState },
        { createEventSource },
      );

      expect(createEventSource).toHaveBeenCalledWith("/api/d/runs/42/stream");
      fakeEs.onopen?.(new Event("open"));
      expect(onState).toHaveBeenLastCalledWith("langsung");

      listeners.get("step")?.({ data: JSON.stringify({ kind: "teks", text: "Halo" }) } as MessageEvent);
      expect(onStep).toHaveBeenCalledWith({ kind: "teks", text: "Halo" });

      listeners.get("finished")?.({ data: JSON.stringify({ id: 42, status: "succeeded" }) } as MessageEvent);
      expect(onFinished).toHaveBeenCalledWith({ id: 42, status: "succeeded" });
      expect(onState).toHaveBeenLastCalledWith("selesai");
      expect(close).toHaveBeenCalledTimes(1);

      // Setelah finished, onerror tidak boleh memicu reconnect.
      fakeEs.onerror?.(new Event("error"));
      expect(createEventSource).toHaveBeenCalledTimes(1);
      stop();
    });
  });
});

describe("formatStepText", () => {
  it("menerjemahkan langkah sistem mentah ke Bahasa Indonesia", () => {
    expect(formatStepText("sistem", "start")).toBe("Misi dimulai");
    expect(formatStepText("sistem", "end: success")).toBe("Misi berakhir: berhasil");
    expect(formatStepText("sistem", "end: rate_limited — usage limit")).toBe("Misi berakhir: kuota habis — usage limit");
    expect(formatStepText("sistem", "end")).toBe("Misi berakhir");
  });
  it("tidak mengubah langkah lain", () => {
    expect(formatStepText("teks", "start")).toBe("start");
    expect(formatStepText("sistem", "lainnya")).toBe("lainnya");
  });
});
