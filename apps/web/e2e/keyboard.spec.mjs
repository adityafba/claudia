import { createRequire } from "node:module";
import { existsSync, realpathSync } from "node:fs";
import { delimiter, join } from "node:path";

// Ambil runner dari instalasi sementara `npx -y playwright@1 test`, bukan package.json aplikasi.
const cli = process.env.PATH.split(delimiter).map(p => join(p, "playwright")).find(existsSync);
if (!cli) throw new Error("Jalankan dengan npx -y playwright@1 test");
const { test, expect } = createRequire(realpathSync(cli))("playwright/test");

async function tabTo(page, locator) {
  for (let i = 0; i < 120; i++) {
    if (await locator.evaluate(el => el === document.activeElement)) {
      await expect(locator).toBeVisible();
      expect(await locator.evaluate(el => getComputedStyle(el).outlineStyle)).not.toBe("none");
      const box = await locator.boundingBox();
      expect(box.y + box.height).toBeGreaterThan(0);
      expect(box.y).toBeLessThan(page.viewportSize().height);
      return;
    }
    await page.keyboard.press("Tab");
  }
  throw new Error("Fokus keyboard tidak mencapai " + await locator.textContent());
}

for (const [device, viewport] of [["desktop", {width:1440,height:900}], ["hp", {width:390,height:844}]]) {
  test(`Keyboard judul → peta → planet → keputusan → pengaturan (${device})`, async ({ page, context }) => {
    await page.setViewportSize(viewport);
    const response = await context.request.post("/api/auth/login", {data:{pin:process.env.CLAUDIA_TEST_PIN || "2468"}});
    expect(response.ok()).toBeTruthy();
    await page.goto("/");
    await page.getByRole("link", {name:/Keputusan menunggu/}).waitFor();
    await page.keyboard.press("Space"); // lewati intro
    await tabTo(page, page.getByRole("link", {name:/Keputusan menunggu/}));
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("link", {name:"Lanjutkan",exact:true})).toBeFocused();
    await page.keyboard.press("Enter");
    await page.waitForURL("/peta");
    const list = page.getByRole("button", {name:"Tampilan daftar",exact:true});
    await list.waitFor();
    await tabTo(page, list);
    if (await list.getAttribute("aria-pressed") !== "true") await page.keyboard.press("Space");
    const planet = page.getByRole("link", {name:process.env.CLAUDIA_TEST_PERSONA_NAME || "Dosen",exact:true});
    await tabTo(page, planet);
    await page.keyboard.press("Enter");
    await page.waitForURL(/\/planet\//);
    const missions = page.getByRole("tab", {name:"Misi",exact:true});
    await tabTo(page, missions);
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("tab", {name:"Kru",exact:true})).toBeFocused();
    await page.keyboard.press("End");
    await expect(page.getByRole("tab", {name:"Aturan",exact:true})).toHaveAttribute("aria-selected","true");
    await tabTo(page, page.getByRole("link", {name:"← Peta",exact:true}));
    await page.keyboard.press("Enter");
    await page.waitForURL("/peta");
    const decision = page.locator('main a[href^="/keputusan/"]').first();
    await decision.waitFor();
    await tabTo(page, decision);
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog");
    await dialog.waitFor();
    await expect(dialog.getByRole("heading", {level:1})).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(dialog.getByRole("button", {name:/^Tolak/})).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(dialog.getByRole("button", {name:"Nanti saja"})).toBeFocused();
    await page.keyboard.press("Escape");
    await page.waitForURL("/peta");
    // Tunggu HUD terhidrasi melalui fokus kontrolnya sebelum menguji pintasan global.
    const pauseButton = page.getByRole("button", {name:"Jeda (Esc)",exact:true});
    await pauseButton.waitFor();
    await tabTo(page, pauseButton);
    await page.keyboard.press("Escape");
    const pause = page.getByRole("dialog", {name:"Jeda"});
    await pause.waitFor();
    await page.keyboard.press("ArrowDown");
    await expect(pause.getByRole("button", {name:"Pengaturan",exact:true})).toBeFocused();
    await page.keyboard.press("Enter");
    await page.waitForURL("/pengaturan");
    await tabTo(page, page.getByRole("link", {name:"Tampilan",exact:true}));
    await page.keyboard.press("Enter");
    const reduce = page.getByRole("switch", {name:"Kurangi gerakan",exact:true});
    await tabTo(page, reduce);
    await page.keyboard.press("Space");
    await expect(reduce).toHaveAttribute("aria-checked","true");
    await expect(page.locator("html")).toHaveAttribute("data-reduced-motion","true");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
  });
}

test("Preferensi sistem dan sakelar menghentikan gerakan di seluruh Rasi", async ({page,context}) => {
  await context.request.post("/api/auth/login",{data:{pin:process.env.CLAUDIA_TEST_PIN || "2468"}});
  await page.goto("/login");
  await page.evaluate(()=>localStorage.removeItem("claudia.prefs"));
  await page.emulateMedia({reducedMotion:"reduce"});
  for(const route of ["/","/peta","/planet/dosen","/keputusan/1","/persona-baru","/kru","/arsip","/log","/log/1","/pengaturan"]) {
    await page.goto(route);
    await expect(page.locator("html")).toHaveAttribute("data-reduced-motion","true");
    expect(await page.locator(".rasi").evaluate(el=>el.getAnimations({subtree:true}).filter(a=>a.playState==="running").length)).toBe(0);
  }
  // Tanpa pilihan tersimpan, perubahan preferensi sistem juga berlaku saat tab tetap terbuka.
  await page.emulateMedia({reducedMotion:"no-preference"});
  await expect(page.locator("html")).toHaveAttribute("data-reduced-motion","false");
  const toggle=page.getByRole("switch",{name:"Kurangi gerakan",exact:true});
  await tabTo(page,toggle);
  await page.keyboard.press("Space");
  await expect(page.locator("html")).toHaveAttribute("data-reduced-motion","true");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-reduced-motion","true");
});
