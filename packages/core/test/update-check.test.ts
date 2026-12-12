import fs from "node:fs";
import path from "node:path";
import { describe, it, expect, vi } from "vitest";
import { checkForUpdate, setUpdateSource, getUpdateSource, maskUrl } from "../src/index.js";
import { useUpdateFixture, g, type Fixture } from "./helpers/update-fixture.js";

vi.setConfig({ testTimeout: 90_000, hookTimeout: 90_000 });

let fx: Fixture;
useUpdateFixture((f) => (fx = f));

describe("checkForUpdate", () => {
  it("kanal stable: tag v* terbaru, bukan commit main yang belum bertanda", async () => {
    let r = await checkForUpdate({ appDir: fx.app, channel: "stable" });
    expect(r.available).toBe(false);
    expect(r.current.version).toBe("0.1.0");

    fx.release("0.1.1", "Perbaiki rekap tugas", "v0.1.1");
    fx.release("0.1.2", "Perbaiki jadwal", "v0.1.2-beta.1"); // prarilis diabaikan
    fx.release("0.1.3", "Belum dirilis"); // tanpa tag
    r = await checkForUpdate({ appDir: fx.app, channel: "stable" });
    expect(r.available).toBe(true);
    expect(r.latest.ref).toBe("v0.1.1");
    expect(r.latest.version).toBe("0.1.1");
    expect(r.notes).toEqual(["Perbaiki rekap tugas"]);
    expect(r.source).toBe(fx.remote);
  });

  it("memilih versi tertinggi secara semver (v0.10.0 > v0.9.0)", async () => {
    fx.release("0.9.0", "Sembilan", "v0.9.0");
    fx.release("0.10.0", "Sepuluh", "v0.10.0");
    const r = await checkForUpdate({ appDir: fx.app, channel: "stable" });
    expect(r.latest.ref).toBe("v0.10.0");
  });

  it("kanal main: HEAD main di remote, versi dari package.json di commit itu", async () => {
    const c1 = fx.release("0.2.0", "Fitur A");
    const c2 = fx.release("0.2.0", "Fitur B");
    const r = await checkForUpdate({ appDir: fx.app, channel: "main" });
    expect(r.available).toBe(true);
    expect(r.latest.commit).toBe(c2);
    expect(r.latest.ref).toBe("main");
    expect(r.latest.version).toBe("0.2.0");
    expect(r.notes).toEqual(["Fitur B", "Fitur A"]);
    expect(c1).not.toBe(c2);
  });

  it("tidak menawarkan versi lebih lama saat app sudah di depan tag", async () => {
    fx.release("0.1.1", "Rilis", "v0.1.1");
    fx.release("0.1.2", "Setelah rilis");
    g(fx.app, "pull", "--quiet");
    const r = await checkForUpdate({ appDir: fx.app, channel: "stable" });
    expect(r.available).toBe(false);
  });

  it("tanpa remote origin: pesan sumber belum diatur; --sumber memperbaikinya", async () => {
    g(fx.app, "remote", "remove", "origin");
    await expect(checkForUpdate({ appDir: fx.app, channel: "stable" })).rejects.toMatchObject({ code: "no-source", message: expect.stringContaining("Sumber pembaruan belum diatur") });
    const src = await getUpdateSource(fx.app);
    expect(src.configured).toBe(false);
    expect(src.hint).toContain("claudia update --sumber");
    await setUpdateSource(fx.remote, fx.app);
    expect((await getUpdateSource(fx.app)).configured).toBe(true);
    expect((await checkForUpdate({ appDir: fx.app, channel: "stable" })).available).toBe(false);
  });

  it("bukan repo git, URL sumber tidak aman, dan remote tak terjangkau memberi pesan jelas", async () => {
    const plain = path.join(fx.root, "plain");
    fs.mkdirSync(plain);
    await expect(checkForUpdate({ appDir: plain, channel: "stable" })).rejects.toMatchObject({ code: "not-git" });
    await expect(setUpdateSource("--upload-pack=evil", fx.app)).rejects.toMatchObject({ code: "bad-source" });
    await expect(setUpdateSource("ext::sh -c touch /tmp/x", fx.app)).rejects.toMatchObject({ code: "bad-source" });
    g(fx.app, "remote", "set-url", "origin", path.join(fx.root, "tidak-ada.git"));
    await expect(checkForUpdate({ appDir: fx.app, channel: "stable", fetchTimeoutMs: 10_000 })).rejects.toMatchObject({ code: "fetch" });
  });

  it("kanal stable tanpa tag v* memberi saran", async () => {
    g(fx.work, "tag", "-d", "v0.1.0");
    g(fx.work, "push", "-q", "origin", ":refs/tags/v0.1.0");
    g(fx.app, "tag", "-d", "v0.1.0");
    await expect(checkForUpdate({ appDir: fx.app, channel: "stable" })).rejects.toMatchObject({ code: "no-release" });
  });

  it("URL dengan kredensial disamarkan", () => {
    expect(maskUrl("https://user:ghp_secret@github.com/a/b.git")).toBe("https://***@github.com/a/b.git");
    expect(maskUrl("git@github.com:a/b.git")).toBe("git@github.com:a/b.git");
  });
});
