import { describe, it, expect } from "vitest";
import { remoteCheckLabel, remoteSettingsLink } from "./helpers";

describe("status komputer jauh", () => {
  it("menjelaskan status tanpa mengklaim siap untuk hasil tak terbaca", () => {
    expect(remoteCheckLabel("ok")).toBe("Siap");
    expect(remoteCheckLabel("skip")).toBe("Belum diperiksa");
    for (const status of ["warn", "fail", "unknown"]) expect(remoteCheckLabel(status)).toBe("Perlu diperiksa");
  });
  it("hanya menerima deep link izin macOS yang dikenal", () => {
    const link = "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility";
    expect(remoteSettingsLink(link)).toBe(link);
    for (const fix of [undefined, "javascript:alert(1)", "https://evil.example", "x-apple.systempreferences:other"]) expect(remoteSettingsLink(fix)).toBeNull();
  });
});
