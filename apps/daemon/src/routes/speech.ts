import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  transcribe, audioMime, MAX_AUDIO_BYTES, SPEECH_MODELS, speechModelStatus, downloadSpeechModel,
  deleteSpeechModel, updateConfig, kvGet, kvSet, SpeechError, requireSpeech, type SpeechDownload,
} from "@claudia/core";
import type { Ctx } from "../context.js";

export interface SpeechRouteDeps { transcribe?: typeof transcribe; download?: typeof downloadSpeechModel }
const modelBody = z.object({ name: z.enum(SPEECH_MODELS) });

export function registerSpeechRoutes(app: FastifyInstance, ctx: Ctx): void {
  // Encapsulation keeps binary parsing limited to speech routes.
  void app.register(async (speech) => {
    let active: string | null = null;
    const progressKey = "speech.download";
    speech.addContentTypeParser(/^audio\//, { parseAs: "buffer", bodyLimit: MAX_AUDIO_BYTES }, (_req, body, done) => done(null, body));
    speech.post("/api/transcribe", {
      bodyLimit: MAX_AUDIO_BYTES,
      onRequest: async (req) => { audioMime(req.headers["content-type"] ?? ""); },
    }, async (req) => {
      if (!Buffer.isBuffer(req.body)) throw new SpeechError(415, "Kirim rekaman suara sebagai berkas audio.");
      requireSpeech(ctx.config());
      return (ctx.speechDeps?.transcribe ?? transcribe)(req.body, req.headers["content-type"]!, { lang: "id", config: ctx.config() });
    });
    speech.get("/api/speech/status", async () => {
      const cfg = ctx.config().speech;
      const raw = kvGet(ctx.db, progressKey);
      let download: SpeechDownload | null = raw ? JSON.parse(raw) as SpeechDownload : null;
      if (download && !active && ["downloading", "checking"].includes(download.state)) {
        download = { ...download, state: "error", error: "Unduhan terputus. Klik unduh untuk melanjutkan." };
      }
      return { engine: cfg.engine, model: cfg.model, ...speechModelStatus(cfg.model), models: SPEECH_MODELS.map(speechModelStatus), download };
    });
    speech.put("/api/speech", async (req) => {
      const parsed = z.object({ engine: z.enum(["off", "whisper-local"]), model: z.enum(SPEECH_MODELS) }).safeParse(req.body);
      if (!parsed.success) throw new SpeechError(400, "Pengaturan suara tidak valid.");
      updateConfig((cfg) => { cfg.speech = parsed.data; });
      return { ok: true };
    });
    speech.post("/api/speech/model", async (req, reply) => {
      const parsed = modelBody.safeParse(req.body);
      if (!parsed.success) throw new SpeechError(400, "Model suara tidak valid.");
      if (active) throw new SpeechError(409, "Tunggu unduhan model yang sedang berjalan.");
      const name = parsed.data.name;
      active = name;
      const save = (p: SpeechDownload) => kvSet(ctx.db, progressKey, JSON.stringify(p));
      save({ name, state: "downloading", received: 0, total: 0 });
      void (ctx.speechDeps?.download ?? downloadSpeechModel)(name, save).catch(() => {
        const current = JSON.parse(kvGet(ctx.db, progressKey)!) as SpeechDownload;
        save({ ...current, state: "error", error: "Unduhan belum berhasil. Coba lagi untuk melanjutkan." });
      }).finally(() => { active = null; });
      return reply.code(202).send({ ok: true });
    });
    speech.delete("/api/speech/model", async (req) => {
      const parsed = modelBody.safeParse(req.body ?? { name: ctx.config().speech.model });
      if (!parsed.success) throw new SpeechError(400, "Model suara tidak valid.");
      if (active === parsed.data.name) throw new SpeechError(409, "Tunggu unduhan selesai sebelum menghapus model.");
      deleteSpeechModel(parsed.data.name);
      const raw = kvGet(ctx.db, progressKey);
      if (raw && (JSON.parse(raw) as SpeechDownload).name === parsed.data.name) kvSet(ctx.db, progressKey, "");
      return { ok: true };
    });
  });
}
