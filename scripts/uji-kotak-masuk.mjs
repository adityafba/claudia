/** Local-only browser acceptance: synthetic customer, fake send, isolated home, real Chrome. Build first. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
const root = path.resolve(new URL("..", import.meta.url).pathname);
const home = fs.mkdtempSync(path.join(os.tmpdir(), "claudia-inbox-browser-"));
Object.assign(process.env, {
  CLAUDIA_HOME: home,
  CLAUDIA_SECRETS: "file",
  CLAUDIA_APP_ROOT: root,
  CLAUDIA_LOG_SILENT: "1",
  CLAUDIA_SYSTEM_CLAUDE_DIR: path.join(home, "system-claude"),
});
const core = await import("../packages/core/dist/index.js");
const { buildServer } = await import("../apps/daemon/dist/server.js");
const { chromium } = createRequire(new URL("../packages/core/package.json", import.meta.url))("playwright-core");
const { db, config } = core.initHome();
config.apiPort = 14858;
config.webPort = 14857;
config.privacy.acknowledgedAt = new Date().toISOString();
config.web.pinHash = core.hashPin("123456");
config.web.sessionSecret = randomBytes(32).toString("hex");
core.saveConfig(config);
core.writePersona(db, core.mergeWithPack({ id: "toko-uji", name: "Toko uji", role_pack: "bisnis" }));
const connection = core.configureCustomerConnection(db, "toko-uji", {
  enabled: true,
  phoneNumberId: "123456789",
  token: "synthetic-only-token",
  appSecret: "synthetic-only-app-secret",
  verifyToken: "synthetic-only-verify-token",
});
const incoming = core.receiveCustomerMessage(db, core.getCustomerConnection(db, connection.id), {
  handle: "628000001234",
  externalId: "synthetic-browser-1",
  text: "Selamat pagi. Apakah Kopi Gayo 250 gram masih tersedia? Bisa dikirim hari ini?",
  timestamp: Date.now() / 1000,
});
core.transition(db, incoming.runId, "running");
const draft = await core.createCustomerDraft(
  db,
  incoming.runId,
  "Selamat pagi! Untuk ketersediaan Kopi Gayo 250 gram dan pengiriman hari ini, kami akan memeriksanya terlebih dahulu. Terima kasih sudah menunggu.",
);
core.transition(db, incoming.runId, "waiting_approval");
const cfg = () => config;
const sent = [];
const app = buildServer({
  db,
  config: cfg,
  worker: new core.Worker({ db, config: cfg }),
  scheduler: new core.Scheduler({ db, config: cfg }),
  startedAt: new Date(),
  version: "uji-browser",
  inboxDeps: {
    connectors: [
      {
        channel: "whatsapp-cloud",
        send: async (...args) => {
          sent.push(args);
        },
      },
    ],
  },
});
let web, browser, page;
try {
  await app.listen({ host: "127.0.0.1", port: config.apiPort });
  web = spawn(process.execPath, [path.join(root, "apps/web/.next/standalone/apps/web/server.js")], {
    cwd: root,
    env: { ...process.env, PORT: String(config.webPort), HOSTNAME: "127.0.0.1" },
    stdio: "ignore",
  });
  const base = `http://127.0.0.1:${config.webPort}`;
  let ready = false;
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      await fetch(`${base}/login`);
      ready = true;
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  assert(ready, "Web server did not start");
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    headless: true,
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
  // Block accidental provider or other internet requests from the browser itself.
  await context.route("**/*", (route) => (route.request().url().startsWith(base) ? route.continue() : route.abort()));
  const token = randomBytes(32).toString("hex");
  fs.writeFileSync(path.join(home, ".local-session"), token, { mode: 0o600 });
  const login = await context.request.post(`${base}/api/auth/local-session`, { data: { token } });
  assert.equal(login.status(), 200);
  page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const out = path.join(root, "docs/bukti");
  fs.mkdirSync(out, { recursive: true });
  await page.goto(`${base}/kotak-masuk`);
  await page.getByRole("button", { name: /••••1234/ }).click();
  await page.getByLabel("Draf balasan", { exact: true }).waitFor();
  await page.screenshot({ path: path.join(out, "T-kotak-masuk-desktop.png"), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.getByRole("heading", { name: "Kotak masuk pelanggan", exact: true }).count(), 1);
  // Keep mobile captures at the real viewport size; fullPage can repeat compositor tiles after a resize.
  await page.screenshot({ path: path.join(out, "T-kotak-masuk-mobile.png") });
  await page.getByLabel("Draf balasan", { exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(out, "T-kotak-masuk-mobile-draf.png") });
  assert(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    "Mobile inbox overflows horizontally",
  );
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole("link", { name: "Periksa dan putuskan" }).click();
  await page.getByLabel("Periksa atau ubah balasan sebelum memberi izin").waitFor();
  const approvedText =
    "Selamat pagi! Kopi Gayo 250 gram tersedia. Pesanan yang masuk sebelum pukul 14.00 dapat dikirim hari ini.";
  await page.getByLabel("Periksa atau ubah balasan sebelum memberi izin").fill(approvedText);
  await page.getByRole("button", { name: "Simpan draf", exact: true }).click();
  await page.waitForFunction(() =>
    document.querySelector("textarea#customer-reply-edit")?.value.includes("sebelum pukul 14.00"),
  );
  await page.getByRole("button", { name: "Simpan draf", exact: true }).waitFor({ state: "visible" });
  // Wait for the response-driven refresh, rather than approving a stale edit.
  await page.waitForFunction(
    () =>
      document.querySelector("textarea#customer-reply-edit") &&
      [...document.querySelectorAll("button")].find((b) => b.textContent === "Simpan draf")?.disabled,
  );
  await page.getByText("Tombol aktif sebentar lagi…", { exact: true }).waitFor({ state: "hidden" });
  await page.screenshot({ path: path.join(out, "T-keputusan-draf.png"), fullPage: true });
  assert.equal(JSON.parse(core.getApproval(db, draft.approval_id).preview_json).text, approvedText);
  const decided = page.waitForResponse(
    (response) =>
      response.url().includes(`/approvals/${draft.approval_id}/decide`) && response.request().method() === "POST",
  );
  await page.getByRole("button", { name: /^Setujui\s+Claudia/ }).click();
  const decision = await (await decided).json();
  assert(decision.resumeRunId, "Owner approval should queue a continuation");
  core.transition(db, decision.resumeRunId, "running");
  await core.sendCustomerReply(
    db,
    { runId: decision.resumeRunId, approvalId: draft.approval_id, draftId: draft.id, text: approvedText },
    [{ channel: "whatsapp-cloud", send: async (...args) => sent.push(args) }],
  );
  await page.goto(`${base}/pengaturan#kotak-masuk`);
  await page.getByRole("heading", { name: "Kotak masuk pelanggan", exact: true }).waitFor();
  await page.getByRole("button", { name: "2. Simpan kunci", exact: true }).click();
  await page.locator("#kotak-masuk").screenshot({ path: path.join(out, "T-pengaturan-pelanggan.png") });
  await page.goto(`${base}/arsip`);
  await page.getByRole("button", { name: "Toko uji", exact: true }).click();
  await page
    .getByLabel("Berkas pesanan (maksimal 10 MB)")
    .setInputFiles(path.join(root, "packages/core/test/fixtures/orders/shopee.csv"));
  await page.getByText("1 baris pesanan tersimpan.", { exact: false }).waitFor();
  await page.screenshot({ path: path.join(out, "T-impor-pesanan.png"), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: path.join(out, "T-impor-pesanan-mobile.png"), fullPage: true });
  assert(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    "Mobile orders overflow horizontally",
  );
  assert.equal(core.queryOrders(db, "toko-uji")[0].gross, 50000);
  assert.equal(sent.length, 1);
  assert.deepEqual(errors, []);
  console.log(
    "Browser PASS: inbox desktop/mobile, owner edit/approve, exact simulated send, connector setup, CSV import; no external API calls.",
  );
} catch (error) {
  if (page) {
    console.error(await page.locator("body").innerText());
    await page.screenshot({ path: "/tmp/claudia-inbox-browser-failure.png", fullPage: true });
  }
  throw error;
} finally {
  await browser?.close();
  web?.kill("SIGTERM");
  await app.close();
  db.close();
  fs.rmSync(home, { recursive: true, force: true });
}
