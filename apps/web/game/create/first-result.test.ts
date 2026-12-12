import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { channelNote, checkTableFile, FIRST_FILE_MAX_BYTES, resultHref, STATION_LABEL, trialStage, TRIAL_LABEL } from "./first-result";
import { StepFirstResult } from "./StepFirstResult";

describe("langkah terakhir: coba dengan berkasmu", () => {
  it("menerima .xlsx/.csv/.tsv dan menolak yang lain dengan pesan sederhana", () => {
    expect(checkTableFile({ name: "Rekap Nilai.XLSX", size: 2048 })).toBeNull();
    expect(checkTableFile({ name: "pesanan.csv", size: 10 })).toBeNull();
    expect(checkTableFile({ name: "lama.xls", size: 10 })).toMatch(/simpan sebagai \.xlsx/);
    expect(checkTableFile({ name: "foto.png", size: 10 })).toMatch(/Excel \(\.xlsx\) atau CSV/);
    expect(checkTableFile({ name: "kosong.csv", size: 0 })).toMatch(/kosong/);
    expect(checkTableFile({ name: "besar.xlsx", size: FIRST_FILE_MAX_BYTES + 1 })).toMatch(/15 MB/);
  });

  it("status misi → tahap tampilan berbahasa Indonesia", () => {
    expect(["queued", "running", "deferred"].map(trialStage)).toEqual(["bekerja", "bekerja", "bekerja"]);
    expect(trialStage("succeeded")).toBe("selesai");
    expect(trialStage("failed")).toBe("gagal");
    expect(trialStage("blocked")).toBe("tertahan");
    expect(Object.values(TRIAL_LABEL).join(" ")).not.toMatch(/run|job|status/i);
    expect(STATION_LABEL.unknown).toBe("Belum login");
  });

  it("tautan unduh lewat proxy web dan nama di-encode", () => {
    expect(resultHref("dosen", "nilai akhir/../x.xlsx")).toBe("/api/d/personas/dosen/results/nilai%20akhir%2F..%2Fx.xlsx");
  });

  it("menyebut kanal chat yang tersambung, atau mengajak menyambungkannya", () => {
    expect(channelNote(["telegram"])).toBe("Ringkasan dan berkas hasil juga dikirim ke Telegram milikmu.");
    expect(channelNote(["telegram", "whatsapp"])).toMatch(/Telegram dan WhatsApp/);
    expect(channelNote([])).toMatch(/Sambungkan Telegram atau WhatsApp/);
  });

  it("tampilan awal: pilih berkas, jujur soal pengiriman ke AI, bisa dilewati", () => {
    const html = renderToStaticMarkup(createElement(StepFirstResult, { personaId: "dosen", personaName: "Bu Rina", onDone: () => {} }));
    expect(html).toContain("Coba dengan berkasmu");
    expect(html).toContain("Pilih berkas Excel atau CSV");
    expect(html).toContain('accept=".xlsx,.csv,.tsv"');
    expect(html).toContain("dikirim ke Claude (Anthropic)");
    expect(html).not.toMatch(/tetap di Mac/i);
    expect(html).toContain("Lewati, ke peta galaksi");
    expect(html).not.toMatch(/\b(run|job|dry-run|MCP)\b/i);
  });
});
