import { createRequire } from "node:module";
import assert from "node:assert/strict";
const { chromium } = createRequire(new URL("../../../packages/core/package.json", import.meta.url))("playwright-core");
const base = process.env.CLAUDIA_WEB_URL || "http://127.0.0.1:4739";
const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
const errors = [];
page.on("pageerror", e => errors.push(e.message));

// Bungkus AudioContext asli: tetap memeriksa kebijakan autoplay dan node browser sebenarnya.
await page.addInitScript(() => {
  const Actual = window.AudioContext;
  window.__audio = { contexts: [], notes: [], suspended: 0, closed: 0 };
  window.AudioContext = class extends Actual {
    constructor(...args) {
      super(...args);
      window.__audio.contexts.push(this);
    }
    createOscillator() {
      const node = super.createOscillator();
      const set = node.frequency.setValueAtTime.bind(node.frequency);
      node.frequency.setValueAtTime = (frequency, time) => {
        window.__audio.notes.push(frequency);
        return set(frequency, time);
      };
      return node;
    }
    suspend() { window.__audio.suspended++; return super.suspend(); }
    close() { window.__audio.closed++; return super.close(); }
  };
});

try {
  const login = await page.request.post(base + "/api/auth/login", { data: { pin: process.env.CLAUDIA_TEST_PIN || "2468" } });
  assert(login.ok());
  await page.goto(base + "/pengaturan");
  const sound = page.getByRole("switch", { name: "Suara", exact: true });
  await sound.waitFor();
  await page.waitForFunction(() => window.__claudiaGalaxy?.getState().galaxy);
  assert.equal(await sound.getAttribute("aria-checked"), "false");
  assert.equal(await page.evaluate(() => window.__audio.contexts.length), 0);
  assert(await page.getByLabel(/Volume suara/).isDisabled());
  await sound.click();
  await page.waitForFunction(() => window.__audio.contexts[0]?.state === "running");
  const slider = page.getByLabel(/Volume suara/);
  await slider.focus();
  await page.keyboard.press("End");
  assert.equal(await slider.inputValue(), "100");
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("claudia.prefs")).volume), 1);
  await page.getByRole("switch", { name: "Kurangi gerakan", exact: true }).click();
  assert.equal(await sound.getAttribute("aria-checked"), "true");
  await page.getByRole("link", { name: "Peta", exact: true }).click();
  await page.waitForURL("**/peta");
  await page.waitForFunction(() => window.__audio.notes.includes(55));
  await page.waitForTimeout(900); // jendela penggabungan transmisi pengaturan telah selesai
  await page.evaluate(() => {
    window.__audio.notes.length = 0;
    window.__claudiaGalaxy.getState().transmit({ kind: "info", text: "Rekap siap" });
  });
  assert.deepEqual(await page.evaluate(() => window.__audio.notes), [330]);
  await page.evaluate(() => {
    window.__audio.notes.length = 0;
    const s = window.__claudiaGalaxy.getState();
    s.transmit({ kind: "bad", text: "Misi rutin gagal" });
    s.transmit({ kind: "warn", text: "Akan dicoba nanti" });
  });
  assert.deepEqual(await page.evaluate(() => window.__audio.notes), []);
  await page.evaluate(() => window.__claudiaGalaxy.getState().ingest({
    type: "approval.created", data: { id: 99999, personaId: "dosen", action: "Kirim uji", expiresAt: "2099-01-01" },
  }));
  assert.deepEqual(await page.evaluate(() => window.__audio.notes), [392, 523.25]);
  // Emulasi visibilitychange deterministik; penjadwal harus membatalkan not sebelum konteks suspend.
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.waitForFunction(() => window.__audio.contexts[0].state === "suspended");
  await page.evaluate(() => {
    window.__audio.notes.length = 0;
    window.__claudiaGalaxy.getState().transmit({ kind: "ok", text: "Selesai ketika tab tersembunyi" });
  });
  assert.deepEqual(await page.evaluate(() => window.__audio.notes), []);
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.waitForFunction(() => window.__audio.contexts[0].state === "running");
  await page.evaluate(() => window.__claudiaGalaxy.getState().setPref("sound", false));
  await page.waitForFunction(() => window.__audio.contexts[0].state === "closed");
  assert.equal(await page.evaluate(() => window.__audio.closed), 1);
  assert.deepEqual(errors, []);
  console.log("Suara browser: default mati, izin interaksi, volume tersimpan, gerak terpisah, dengung, transmisi, keputusan, kegagalan diam, tab tersembunyi, dan pembersihan lulus.");
} finally {
  await browser.close();
}
