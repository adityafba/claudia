import { describe, expect, it } from "vitest";
import {
  GUIDED_PACK_ID, OPENING_TEXT, activeStage, customRole, guidedPack, linesToList, missingSlots, overallCoverage, ringGeometry,
  rolesChoiceMessage, slotLabel, stageViews, summaryAnchors, toChatMessages, toggleId,
} from "./chat";
import { applyTextEvent, parseSseBuffer } from "../../lib/interview-stream";
import type { StageView } from "./types";

const stage = (n: number, coverage: number, slots: StageView["slots"] = []): StageView => ({ n, title: `Bab ${n}`, goal: "", slots, coverage });

describe("pesan chat", () => {
  it("menyembunyikan sapaan pembuka otomatis, mempertahankan sisanya", () => {
    const msgs = toChatMessages({
      messages: [
        { role: "user", content: OPENING_TEXT, stage: 1 },
        { role: "assistant", content: "Halo! Untuk siapa?", stage: 1 },
        { role: "user", content: OPENING_TEXT, stage: 1 },
      ],
    });
    expect(msgs.map((m) => m.role)).toEqual(["assistant", "user"]);
  });
  it("kartu ringkasan menempel setelah pesan terakhir babnya", () => {
    const msgs = toChatMessages({
      messages: [
        { role: "assistant", content: "a", stage: 1 },
        { role: "user", content: "b", stage: 1 },
        { role: "assistant", content: "c", stage: 1 },
        { role: "user", content: "d", stage: 2 },
      ],
    });
    const anchors = summaryAnchors(msgs, { "1": "Ringkasan 1", "2": " ", "3": "x" });
    expect(anchors.get(2)).toEqual([1]);
    expect(anchors.get(3)).toEqual([3]);
    expect([...anchors.values()].flat()).not.toContain(2);
  });
});

describe("kelengkapan", () => {
  const slots: StageView["slots"] = [
    { id: "a", question_hint: "Opsional?", required: false, status: "kurang" },
    { id: "b", question_hint: "Wajib satu?", required: true, status: "kurang" },
    { id: "c", question_hint: "Sudah?", required: true, status: "terisi" },
  ];
  it("slot kurang: yang wajib lebih dulu, label tanpa tanda tanya", () => {
    expect(missingSlots(stage(1, 33, slots)).map((s) => s.id)).toEqual(["b", "a"]);
    expect(slotLabel(slots[1]!)).toBe("Wajib satu");
    expect(missingSlots(null)).toEqual([]);
  });
  it("cincin dibatasi 0–100 dan offset sesuai", () => {
    expect(ringGeometry(50, 10).offset).toBeCloseTo(Math.PI * 10);
    expect(ringGeometry(150, 10).value).toBe(100);
    expect(ringGeometry(Number.NaN, 10).value).toBe(0);
  });
  it("babak aktif dan rata-rata", () => {
    const st = [stage(1, 100), stage(2, 40)];
    expect(activeStage(st, 2)!.n).toBe(2);
    expect(activeStage(st, 6)!.n).toBe(2);
    expect(overallCoverage(st)).toBe(70);
  });
  it("wawancara lama tanpa state tetap punya daftar babak", () => {
    const v = stageViews({ stages: [{ n: 1, title: "Identitas", goal: "x" }] });
    expect(v[0]).toMatchObject({ n: 1, slots: [], coverage: 0 });
  });
});

describe("peran", () => {
  it("pesan pilihan peran dan sakelar pilihan", () => {
    expect(rolesChoiceMessage([{ title: "Manajer marketplace" }, { title: "CS WhatsApp" }])).toBe("Saya pilih peran: Manajer marketplace + CS WhatsApp.");
    expect(toggleId(["a"], "a")).toEqual([]);
    expect(toggleId(["a"], "b")).toEqual(["a", "b"]);
  });
  it("peran lain buatan pemilik dan daftar misi per baris", () => {
    expect(linesToList("- satu\n2. dua\n\n• tiga")).toEqual(["satu", "dua", "tiga"]);
    expect(customRole("Admin Gudang", "cek stok")).toMatchObject({ id: "admin-gudang", missions: ["cek stok"], pack: null });
    expect(customRole("  ", "x")).toBeNull();
  });
  it("kartu Biarkan Claudia mengarahkan memakai babak pack umum", () => {
    const g = guidedPack([{ id: "umum", name: "Umum", description: "", stages: [{ n: 1, title: "Identitas", goal: "" }], roles: [{ id: "x", title: "Asisten administrasi", summary: "", missions: [] }] }]);
    expect(g!.id).toBe(GUIDED_PACK_ID);
    expect(g!.automationIdeas).toEqual(["Bisa jadi asisten administrasi"]);
    expect(guidedPack([])).toBeNull();
  });
});

describe("stream SSE", () => {
  it("memecah event utuh dan menyimpan sisa yang terpotong", () => {
    const { events, rest } = parseSseBuffer('event: start\ndata: {}\n\nevent: delta\ndata: {"text":"Ha"}\n\nevent: del');
    expect(events).toEqual([{ event: "start", data: "{}" }, { event: "delta", data: '{"text":"Ha"}' }]);
    expect(rest).toBe("event: del");
  });
  it("delta menambah, reset mengganti", () => {
    let t = applyTextEvent("", "delta", "Ha");
    t = applyTextEvent(t, "delta", "lo");
    expect(t).toBe("Halo");
    expect(applyTextEvent(t, "reset", "")).toBe("");
    expect(applyTextEvent(t, "done", "x")).toBe("Halo");
  });
});
