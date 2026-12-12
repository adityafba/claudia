import { describe, expect, it } from "vitest";
import {
  GUARD_MS,
  collectOpinions,
  createSubmitLock,
  decisionBlock,
  describeDecideError,
  expiryLabel,
  formatRemaining,
  guardRemaining,
  opinionsFromPreview,
  opinionsFromSteps,
  parsePreview,
  previewWithoutOpinions,
  validateNote,
} from "./helpers";

describe("parsePreview", () => {
  it("kosong → empty", () => {
    expect(parsePreview(null)).toEqual({ kind: "empty" });
    expect(parsePreview("  \n ")).toEqual({ kind: "empty" });
  });

  it("array objek JSON → tabel dengan gabungan kunci", () => {
    const m = parsePreview(JSON.stringify([{ nim: "2101", nilai: 80 }, { nim: "2102", nilai: null, catatan: { a: 1 } }]));
    expect(m).toEqual({
      kind: "table",
      source: "json",
      columns: ["nim", "nilai", "catatan"],
      rows: [
        ["2101", "80", ""],
        ["2102", "", '{"a":1}'],
      ],
    });
  });

  it("array non-objek atau campuran → teks, bukan tabel", () => {
    expect(parsePreview("[1,2,3]").kind).toBe("text");
    expect(parsePreview('[{"a":1}, 2]').kind).toBe("text");
    expect(parsePreview("[]").kind).toBe("text");
  });

  it("objek JSON satu baris dirapikan; yang sudah berbaris dibiarkan", () => {
    expect(parsePreview('{"a":1}')).toEqual({ kind: "text", text: '{\n  "a": 1\n}' });
    const multi = '{\n"a": 1\n}';
    expect(parsePreview(multi)).toEqual({ kind: "text", text: multi });
  });

  it("tabel markdown → tabel", () => {
    const md = "| NIM | Nilai |\n|---|:--:|\n| 2101 | 80 |\n| 2102 | 75 |";
    expect(parsePreview(md)).toEqual({
      kind: "table",
      source: "markdown",
      columns: ["NIM", "Nilai"],
      rows: [
        ["2101", "80"],
        ["2102", "75"],
      ],
    });
  });

  it("baris lebih panjang dari header memperlebar kolom, tidak memotong data", () => {
    const m = parsePreview("| a | b |\n|---|---|\n| 1 | 2 | 3 |\n| 4 |");
    expect(m).toMatchObject({ kind: "table", columns: ["a", "b", ""], rows: [["1", "2", "3"], ["4", "", ""]] });
  });

  it("pipa yang di-escape tetap satu sel", () => {
    const m = parsePreview("| a | b |\n|---|---|\n| x \\| y | z |");
    expect(m).toMatchObject({ rows: [["x | y", "z"]] });
  });

  it("tabel di antara paragraf → mixed", () => {
    const m = parsePreview("Daftar nilai:\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nTotal 1 baris.");
    expect(m.kind).toBe("mixed");
    if (m.kind === "mixed") expect(m.blocks.map((b) => b.kind)).toEqual(["text", "table", "text"]);
  });

  it("teks biasa dan garis pipa tanpa separator tetap teks apa adanya", () => {
    const t = "Kirim surel ke:\n- a@x.id\n- b@x.id";
    expect(parsePreview(t)).toEqual({ kind: "text", text: t });
    expect(parsePreview("a | b\nc | d").kind).toBe("text");
  });

  it("JSON rusak → teks apa adanya, tanpa dipotong", () => {
    const t = "[{bukan json".padEnd(5000, "x");
    expect(parsePreview(t)).toEqual({ kind: "text", text: t });
  });
});

describe("formatRemaining / expiryLabel", () => {
  const H = 3_600_000;
  const M = 60_000;
  it("jam dan menit", () => {
    expect(formatRemaining(3 * H + 12 * M + 59_000)).toBe("3 jam 12 menit");
    expect(formatRemaining(2 * H)).toBe("2 jam");
  });
  it("hari, menit+detik, detik", () => {
    expect(formatRemaining(26 * H)).toBe("1 hari 2 jam");
    expect(formatRemaining(3 * 24 * H)).toBe("3 hari");
    expect(formatRemaining(5 * M + 20_000)).toBe("5 menit 20 detik");
    expect(formatRemaining(12_000)).toBe("12 detik");
  });
  it("sudah lewat → kosong", () => {
    expect(formatRemaining(0)).toBe("");
    expect(formatRemaining(-5000)).toBe("");
    expect(formatRemaining(999)).toBe("");
  });
  it("label kedaluwarsa", () => {
    const now = 1_000_000;
    expect(expiryLabel(now + 3 * H + 12 * M, now)).toBe("kedaluwarsa dalam 3 jam 12 menit");
    expect(expiryLabel(now - 1, now)).toBe("sudah kedaluwarsa");
  });
});

describe("penjaga 1 detik", () => {
  it("sisa penjaga menurun lalu 0", () => {
    expect(GUARD_MS).toBe(1000);
    expect(guardRemaining(10_000, 10_000)).toBe(1000);
    expect(guardRemaining(10_000, 10_400)).toBe(600);
    expect(guardRemaining(10_000, 11_000)).toBe(0);
    expect(guardRemaining(10_000, 99_000)).toBe(0);
  });
  it("jam mundur tidak membuat penjaga lebih dari 1 detik", () => {
    expect(guardRemaining(10_000, 5_000)).toBe(1000);
  });
  it("tombol terblokir di 999 ms, bebas di 1000 ms", () => {
    const base = { openedAtMs: 5000, submitting: false, expired: false };
    expect(decisionBlock({ ...base, nowMs: 5999 })).toBe("guard");
    expect(decisionBlock({ ...base, nowMs: 6000 })).toBeNull();
  });
  it("belum terbuka → guard; busy, expired, closed mengalahkan", () => {
    expect(decisionBlock({ openedAtMs: null, nowMs: 9e9, submitting: false, expired: false })).toBe("guard");
    const ok = { openedAtMs: 0, nowMs: 5000, submitting: false, expired: false };
    expect(decisionBlock({ ...ok, submitting: true })).toBe("busy");
    expect(decisionBlock({ ...ok, expired: true })).toBe("expired");
    expect(decisionBlock({ ...ok, closed: true })).toBe("closed");
  });
  it("kunci kirim ganda: hanya satu yang masuk", () => {
    const lock = createSubmitLock();
    expect(lock.enter()).toBe(true);
    expect(lock.enter()).toBe(false);
    expect(lock.held).toBe(true);
    lock.leave();
    expect(lock.enter()).toBe(true);
  });
});

describe("catatan & galat", () => {
  it("catatan wajib tidak kosong", () => {
    expect(validateNote("")).not.toBeNull();
    expect(validateNote("  \n ")).not.toBeNull();
    expect(validateNote("lewati NIM 2101")).toBeNull();
  });
  it("galat dari daemon → pesan Indonesia", () => {
    expect(describeDecideError("Approval #5 sudah approved.").kind).toBe("already");
    expect(describeDecideError("Approval #5 sudah rejected.").kind).toBe("already");
    expect(describeDecideError("Approval #5 sudah kedaluwarsa.").kind).toBe("expired");
    expect(describeDecideError("Approval #9 tidak ditemukan.").kind).toBe("notfound");
    expect(describeDecideError("Failed to fetch").kind).toBe("network");
    expect(describeDecideError("Daemon Claudia tidak berjalan. Jalankan: claudia service restart").kind).toBe("network");
    expect(describeDecideError("sesuatu").text).toBe("sesuatu");
  });
});

describe("pendapat add-on", () => {
  const steps = [
    { kind: "teks", text: "Meminta pendapat kedua" },
    { kind: "tool", text: 'mcp__second-opinion__ask_second_opinion {"decision":"kirim nilai"}' },
    { kind: "hasil", text: "Pendapat kedua (openai):\nVERDICT: RAGU\nALASAN: nilai belum final" },
    { kind: "tool", text: 'mcp__claudia__request_approval {"action":"x"}' },
    { kind: "hasil", text: "menunggu" },
  ];
  it("ambil hasil tool second-opinion dari langkah run", () => {
    const o = opinionsFromSteps(steps);
    expect(o).toHaveLength(1);
    expect(o[0]).toMatchObject({ source: "Pendapat kedua", provider: "openai", verdict: "RAGU" });
    expect(o[0]!.text).toContain("nilai belum final");
    expect(o[0]!.text.startsWith("Pendapat kedua")).toBe(false);
  });
  it("tool lain, galat, dan tanpa hasil diabaikan → bagian dihilangkan", () => {
    expect(opinionsFromSteps([{ kind: "tool", text: "mcp__claudia__notify_owner {}" }, { kind: "hasil", text: "ok" }])).toEqual([]);
    expect(
      opinionsFromSteps([
        { kind: "tool", text: "mcp__second-opinion__ask_second_opinion {}" },
        { kind: "error", text: "Gagal meminta pendapat kedua: x" },
      ]),
    ).toEqual([]);
    expect(opinionsFromSteps([{ kind: "tool", text: "mcp__second-opinion__ask_second_opinion {}" }])).toEqual([]);
    expect(opinionsFromSteps([])).toEqual([]);
  });
  it("hasil tidak tertukar ke tool berikutnya", () => {
    const o = opinionsFromSteps([
      { kind: "tool", text: "mcp__second-opinion__ask_second_opinion {}" },
      { kind: "tool", text: "mcp__claudia__request_approval {}" },
      { kind: "hasil", text: "menunggu" },
    ]);
    expect(o).toEqual([]);
  });
  it("pendapat dalam pratinjau objek JSON, dan dikeluarkan dari pratinjau datanya", () => {
    const raw = JSON.stringify({ rows: [{ a: 1 }], pendapat_kedua: "VERDICT: SETUJU\nok" });
    const o = opinionsFromPreview(raw);
    expect(o).toHaveLength(1);
    expect(o[0]).toMatchObject({ verdict: "SETUJU" });
    expect(JSON.parse(previewWithoutOpinions(raw)!)).toEqual({ rows: [{ a: 1 }] });
    expect(previewWithoutOpinions(JSON.stringify({ dewan: "x" }))).toBeNull();
    expect(previewWithoutOpinions("[1]")).toBe("[1]");
  });
  it("kunci biasa bukan pendapat", () => {
    expect(opinionsFromPreview('{"secondary_email":"a@b.id"}')).toEqual([]);
    expect(collectOpinions(null, [])).toEqual([]);
  });
});
