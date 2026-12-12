import { describe, expect, it, vi } from "vitest";
import { watchWhatsapp, whatsappPanel } from "./whatsapp";
import type { WhatsAppDto } from "./types";

const view = (v: Partial<WhatsAppDto>): WhatsAppDto => ({ status: "mati", message: "", paired: false, ...v });

describe("panel WhatsApp", () => {
  it("menawarkan Sambungkan saat mati/galat, QR saat menunggu, Putuskan saat ada sesi", () => {
    expect(whatsappPanel(view({}))).toEqual({ tone: "muted", label: "Belum tersambung", showQr: false, canConnect: true, canDisconnect: false });
    expect(whatsappPanel(view({ status: "menunggu-scan" }))).toMatchObject({ label: "Menyiapkan", showQr: false, canConnect: false });
    expect(whatsappPanel(view({ status: "menunggu-scan", qrDataUrl: "data:image/png;base64,AA" }))).toMatchObject({ label: "Menunggu dipindai", showQr: true });
    expect(whatsappPanel(view({ status: "tersambung", paired: true }))).toMatchObject({ tone: "ok", canConnect: false, canDisconnect: true });
    expect(whatsappPanel(view({ status: "galat", paired: true }))).toMatchObject({ tone: "bad", canConnect: true, canDisconnect: true });
  });

  it("memuat ulang pada event channel.whatsapp dan saat sambungan pulih, lalu menutup", () => {
    const listeners = new Map<string, (ev: MessageEvent) => void>();
    const source = { onopen: null as ((ev: Event) => unknown) | null, onerror: null, addEventListener: (t: string, l: (ev: MessageEvent) => void) => void listeners.set(t, l), close: vi.fn() };
    const create = vi.fn(() => source);
    const reload = vi.fn();
    const stop = watchWhatsapp(reload, create);
    expect(create).toHaveBeenCalledWith("/api/d/events");
    source.onopen!(new Event("open"));
    listeners.get("channel.whatsapp")!({} as MessageEvent);
    expect(reload).toHaveBeenCalledTimes(2);
    stop();
    expect(source.close).toHaveBeenCalledOnce();
  });
});
