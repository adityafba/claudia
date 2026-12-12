import { Bot, InlineKeyboard, InputFile } from "grammy";
import {
  registerChannel, unregisterChannel, secrets, secretKeys, logger, clip, decideApproval, addKnowledge,
  type Channel, type ApprovalNotice, customerApprovalParts,
} from "@claudia/core";
import { handleMessage, personaForSender, type ChatDeps } from "./commands.js";
import { handleVoice, readVoiceResponse } from "./voice.js";

/**
 * Kanal Telegram (Bot API resmi, long polling — tidak perlu port terbuka).
 * Hanya chat id di allowlist yang dilayani; pesan lain diabaikan dan dicatat.
 */
export async function startTelegram(deps: ChatDeps): Promise<() => Promise<void>> {
  const cfg = deps.config();
  const token = secrets().get(secretKeys.telegramBotToken);
  if (!cfg.channels.telegram.enabled || !token) return async () => {};
  const bot = new Bot(token);
  const allowed = () => new Set(deps.config().channels.telegram.allowlist);
  const log = logger().child({ channel: "telegram" });

  bot.use(async (ctx, next) => {
    const id = String(ctx.chat?.id ?? ctx.from?.id ?? "");
    if (!allowed().has(id)) {
      log.warn({ chat: id, user: ctx.from?.username }, "pesan dari pengirim tidak diizinkan diabaikan");
      if (ctx.message?.text === "/start") {
        await ctx.reply(`Chat id kamu: ${id}. Tambahkan id ini di Claudia → Pengaturan → Telegram agar bisa memakai bot ini.`);
      }
      return;
    }
    await next();
  });

  bot.on("message:text", async (ctx) => {
    const reply = handleMessage(deps, "telegram", String(ctx.chat.id), ctx.message.text);
    await ctx.reply(clip(reply));
  });

  bot.on("message:document", async (ctx) => {
    const pid = personaForSender(deps, "telegram", String(ctx.chat.id));
    if (!pid) return void (await ctx.reply("Belum ada persona."));
    const doc = ctx.message.document;
    if ((doc.file_size ?? 0) > 20 * 1024 * 1024) return void (await ctx.reply("File terlalu besar untuk Telegram bot (maks 20 MB)."));
    const file = await ctx.getFile();
    const res = await fetch(`https://api.telegram.org/file/bot${token}/${file.file_path}`);
    const buf = Buffer.from(await res.arrayBuffer());
    const r = addKnowledge(deps.db, pid, doc.file_name ?? `dokumen-${Date.now()}`, buf, ctx.message.caption);
    await ctx.reply(`📚 Disimpan ke knowledge persona ${pid}${r.indexed ? " dan diindeks" : " (isi tidak bisa dibaca otomatis)"}.`);
  });

  bot.on("message:voice", async (ctx) => {
    const voice = ctx.message.voice;
    await handleVoice(deps, "telegram", String(ctx.chat.id), {
      mime: voice.mime_type ?? "audio/ogg", size: voice.file_size, duration: voice.duration,
      download: async () => {
        const file = await ctx.getFile();
        if (!file.file_path) throw new Error("Berkas suara tidak tersedia.");
        const response = await fetch(`https://api.telegram.org/file/bot${token}/${file.file_path}`, { signal: AbortSignal.timeout(60_000) });
        return readVoiceResponse(response);
      },
    }, (text) => ctx.reply(text));
  });

  bot.on("callback_query:data", async (ctx) => {
    const m = ctx.callbackQuery.data.match(/^ap:(\d+):(y|n)$/);
    if (!m) return void (await ctx.answerCallbackQuery());
    const id = Number(m[1]);
    const decision = m[2] === "y" ? "approved" : "rejected";
    try {
      const r = decideApproval(deps.db, id, decision, `telegram:${ctx.chat?.id}`);
      await ctx.answerCallbackQuery({ text: decision === "approved" ? "Disetujui" : "Ditolak" });
      await ctx.editMessageReplyMarkup({ reply_markup: undefined });
      await ctx.reply(decision === "approved" ? `✅ Keputusan #${id} disetujui${r.resumeRunId ? `, dikerjakan sebagai misi #${r.resumeRunId}` : ""}.` : `🚫 Keputusan #${id} ditolak.`);
    } catch (e) {
      await ctx.answerCallbackQuery({ text: (e as Error).message.slice(0, 180), show_alert: true });
    }
  });

  bot.catch((err) => log.error({ err: err.message }, "error bot Telegram"));

  const channel: Channel = {
    name: "telegram",
    async notifyOwner(text) {
      for (const id of allowed()) await bot.api.sendMessage(id, clip(text));
    },
    async reply(sender, text) {
      await bot.api.sendMessage(sender, clip(text));
    },
    async sendFile(f) {
      for (const id of allowed()) await bot.api.sendDocument(id, new InputFile(f.data, f.name), f.caption ? { caption: f.caption } : {});
    },
    async approval(n: ApprovalNotice) {
      const kb = new InlineKeyboard().text("✅ Setujui", `ap:${n.id}:y`).text("🚫 Tolak", `ap:${n.id}:n`);
      const parts = customerApprovalParts(n);
      if (parts) {
        for (const id of allowed()) {
          for (const [index, part] of parts.entries()) {
            await bot.api.sendMessage(id, part, index === parts.length - 1 ? { reply_markup: kb } : {});
          }
        }
        return;
      }
      const body = [
        `🔐 Keputusan #${n.id} — persona ${n.personaId}`,
        `Aksi: ${n.action}`,
        "",
        n.summary,
        n.preview ? `\nPratinjau:\n${n.preview}` : "",
        "",
        `Berlaku sampai ${new Date(n.expiresAt).toLocaleString("id-ID")}. Untuk menyetujui dengan catatan: /approve ${n.id} <catatan>`,
      ].join("\n");
      for (const id of allowed()) await bot.api.sendMessage(id, clip(body), { reply_markup: kb });
    },
  };
  registerChannel(channel);
  await bot.api.setMyCommands([
    { command: "status", description: "Ringkasan" },
    { command: "persona", description: "Lihat/ganti persona" },
    { command: "jobs", description: "Daftar otomasi" },
    { command: "run", description: "Jalankan misi" },
    { command: "approve", description: "Setujui keputusan" },
    { command: "reject", description: "Tolak keputusan" },
    { command: "baru", description: "Percakapan baru" },
    { command: "help", description: "Bantuan" },
  ]).catch(() => undefined);
  void bot.start({ drop_pending_updates: false, onStart: () => log.info("Telegram aktif") }).catch((e) => log.error({ err: e.message }, "Telegram berhenti"));
  return async () => {
    unregisterChannel("telegram");
    await bot.stop();
  };
}
