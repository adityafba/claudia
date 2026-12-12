import { audit, kvSet, nowIso, updateConfig } from "@claudia/core";
import type { FastifyInstance } from "fastify";
import type { Ctx } from "../context.js";
import { removeWhatsAppAuth, setWhatsAppState, unlinkWhatsApp, whatsAppView } from "../gateway/whatsapp.js";

/** Penyambungan WhatsApp dari Pengaturan. Bearer token diperiksa hook global di server.ts. */
export function registerChannelRoutes(app: FastifyInstance, ctx: Ctx): void {
  const view = () => whatsAppView(ctx.db, ctx.config().channels.whatsapp.enabled);

  app.get("/api/channels/whatsapp/qr", async (_req, reply) => {
    reply.header("cache-control", "no-store");
    return view();
  });

  /** Aktifkan kanal dan mulai ulang sambungan supaya kode QR baru muncul sekarang. */
  app.post("/api/channels/whatsapp/connect", async () => {
    updateConfig((c) => {
      c.channels.whatsapp.enabled = true;
    });
    kvSet(ctx.db, "channels.restart", nowIso());
    setWhatsAppState(ctx.db, { status: "menunggu-scan", message: "Menyiapkan kode…" });
    audit(ctx.db, "owner", "whatsapp.connect");
    void ctx.syncChannels?.();
    return view();
  });

  /** Putuskan: lepas perangkat di HP, matikan kanal, hapus folder sesi. */
  app.post("/api/channels/whatsapp/logout", async () => {
    const { paired } = view();
    const unlinked = await unlinkWhatsApp();
    updateConfig((c) => {
      c.channels.whatsapp.enabled = false;
    });
    // tunggu kanal benar-benar berhenti sebelum foldernya dihapus
    await ctx.syncChannels?.();
    removeWhatsAppAuth();
    setWhatsAppState(ctx.db, { status: "mati", message: "WhatsApp sudah diputus." });
    audit(ctx.db, "owner", "whatsapp.logout");
    return { ok: true, unlinked: !paired || unlinked };
  });
}
