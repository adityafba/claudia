import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, beforeEach } from "vitest";
import { consumeLocalSessionToken, LOCAL_SESSION_FILE } from "./localSession";

const TOKEN = "a".repeat(20) + "b".repeat(24);
let home: string;
const file = () => path.join(home, LOCAL_SESSION_FILE);
const write = (content = TOKEN, mode = 0o600) => {
  fs.writeFileSync(file(), content, { mode });
  fs.chmodSync(file(), mode);
};

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "claudia-ls-"));
});

describe("token sesi lokal Claudia.app", () => {
  it("cocok sekali, lalu tidak bisa dipakai lagi", () => {
    write();
    expect(consumeLocalSessionToken(home, TOKEN)).toBe("ok");
    expect(fs.existsSync(file())).toBe(false);
    expect(consumeLocalSessionToken(home, TOKEN)).toBe("missing");
  });
  it("salah tebak tetap menghapus file", () => {
    write();
    expect(consumeLocalSessionToken(home, "x".repeat(TOKEN.length))).toBe("mismatch");
    expect(fs.existsSync(file())).toBe(false);
  });
  it("lebih dari 30 detik → kedaluwarsa", () => {
    write();
    expect(consumeLocalSessionToken(home, TOKEN, Date.now() + 31_000)).toBe("expired");
  });
  it("file yang bisa dibaca pengguna lain ditolak", () => {
    write(TOKEN, 0o644);
    expect(consumeLocalSessionToken(home, TOKEN)).toBe("unsafe");
  });
  it("symlink ditolak", () => {
    const target = path.join(home, "lain");
    fs.writeFileSync(target, TOKEN, { mode: 0o600 });
    fs.symlinkSync(target, file());
    expect(consumeLocalSessionToken(home, TOKEN)).toBe("unsafe");
    expect(fs.existsSync(target)).toBe(true);
  });
  it("token pendek ditolak", () => {
    write("pendek");
    expect(consumeLocalSessionToken(home, "pendek")).toBe("mismatch");
  });
});
