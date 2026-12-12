import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { teamCapError, teamStatusText, type TeamStatus } from "./team";
import { AlwaysReadyCrew } from "../planet/AlwaysReadyCrew";
import { googleLoginLink } from "./GmailConnection";

const status: TeamStatus = { installed: true, settings: { enabled: false, manageRuntime: true, dailyCap: 5, personaCaps: {} },
  runtime: { running: false, owned: false, message: "Menyiapkan tim bantuan…" }, bots: [], links: {}, botError: null };
describe("tim bantuan untuk pemilik awam", () => {
  it("batas valid termasuk nol; menolak kosong, pecahan, eksponen dan melebihi batas", () => {
    for (const cap of ["0", "5", "100"]) expect(teamCapError(cap)).toBeNull();
    for (const cap of ["", "-1", "1.5", "1e1", "101", "abc"]) expect(teamCapError(cap)).toContain("0–100");
  });
  it("status opsional tidak mengklaim siap sebelum runtime terkonfirmasi", () => {
    expect(teamStatusText(status)).toContain("belum diaktifkan");
    expect(teamStatusText({ ...status, installed: false })).toContain("Misi Claudia tetap berjalan");
    expect(teamStatusText({ ...status, settings: { ...status.settings, enabled: true } })).toContain("Menyiapkan");
  });
  it("Kru selalu siaga menjelaskan kemampuan native tanpa merek mesin atau langkah aplikasi lain", () => {
    const html = renderToStaticMarkup(createElement(AlwaysReadyCrew, { scheduled: 2, events: 1 }));
    expect(html).toContain("Kru selalu siaga"); expect(html).toContain("2 misi terjadwal"); expect(html).toContain("1 pemicu kejadian");
    expect(html).toContain("/pengaturan#pemicu"); expect(html).toContain("persetujuanmu"); expect(html).not.toMatch(/Orca|SOUL|MCP|CLI/);
  });
  it("tautan login hanya menuju Google lewat HTTPS", () => {
    expect(googleLoginLink("https://accounts.google.com/o/oauth2/v2/auth?state=fake")).toContain("accounts.google.com");
    for (const value of [undefined, "javascript:alert(1)", "https://evil.example", "http://accounts.google.com", "https://accounts.google.com@evil.example"])
      expect(googleLoginLink(value)).toBeNull();
  });
});
