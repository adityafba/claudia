import { describe, expect, it } from "vitest";
import { micBusy, micTransition, recorderMime, appendTranscript, type MicState } from "./mic-state";
describe("mikrofon", () => {
  it("memerlukan mulai, izin, berhenti dan transkripsi sebelum kembali siap", () => {
    let state: MicState = "idle";
    for (const [event, expected] of [["start", "requesting"], ["ready", "listening"], ["stop", "transcribing"], ["done", "idle"]] as const) {
      state = micTransition(state, event); expect(state).toBe(expected);
      expect(micBusy(state)).toBe(state !== "idle");
    }
    expect(micTransition("idle", "done")).toBe("idle");
    expect(micTransition("requesting", "start")).toBe("requesting");
    expect(micTransition("listening", "start")).toBe("listening");
  });
  it("bisa mencoba ulang setelah izin ditolak atau galat", () => {
    expect(micTransition("requesting", "denied")).toBe("denied");
    expect(micTransition("denied", "start")).toBe("requesting");
    expect(micTransition("transcribing", "fail")).toBe("error");
    expect(micTransition("error", "start")).toBe("requesting");
    expect(micTransition("listening", "reset")).toBe("idle");
  });
  it("memilih webm opus lalu mp4 untuk WebKit", () => {
    expect(recorderMime(() => true)).toBe("audio/webm;codecs=opus");
    expect(recorderMime((mime) => mime === "audio/mp4")).toBe("audio/mp4");
    expect(recorderMime(() => false)).toBeUndefined();
  });
  it("menambahkan draf tanpa menimpa ketikan dan menghormati batas catatan", () => {
    expect(appendTranscript("Tolong", "rekap tugas")).toBe("Tolong rekap tugas");
    expect(appendTranscript("Tolong\n", "rekap tugas")).toBe("Tolong\nrekap tugas");
    expect(appendTranscript("", "rekap tugas", 5)).toBe("rekap");
  });
});
