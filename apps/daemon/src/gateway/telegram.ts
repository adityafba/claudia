import { Bot, InlineKeyboard, InputFile } from "grammy";
import {
  registerChannel, unregisterChannel, secrets, secretKeys, logger, clip, addKnowledge, customerApprovalParts, kartuKeputusan,
  namaPeran, MENU_TELEGRAM, K, P, F, type Channel, type ApprovalNotice, type Choice,
} from "@claudia/core";
import { handleMessage, personaForSender, type ChatDeps } from "./commands.js";
import { handleVoice, readVoiceResponse } from "./voice.js";
import { handlePhoto, readPhotoResponse } from "./foto.js";
import { askApprove, confirmApprove, rejectFromChat, dropConfirm } from "./keputusan.js";

/** Bagian Bot API yang dipakai kanal. Tes memberi tiruan; tidak pernah menghubungi Telegram sungguhan. */
export interface TelegramApi {
  sendMessage(chatId: string, text: string, other?: { reply_markup?: InlineKeyboard }): Promise<unknown>;
  sendDocument(chatId: string, doc: InputFile, other?: { caption?: string }): Promise<unknown>;
}

/** Perintah yang boleh dijalankan dari tombol pilihan (callback `cmd:`); sama dengan mengetiknya sendiri. */
const BUTTON_COMMANDS = /^\/(siapkan|simpan|kerjakan|keputusan|status)(\s+\d+)?$/;

export function choicesKeyboard(choices?: Choice[]): InlineKeyboard | undefined {
  if (!choices?.length) return undefined;
  const kb = new InlineKeyboard();
  for (const c of choices) kb.text(c.label, `cmd:${c.command}`);
  return kb;
}

/** Kartu keputusan untuk Telegram: tanpa tombol Setujui bila isinya tidak muat utuh (E4). */
export function telegramApprovalMessages(deps: ChatDeps, n: ApprovalNotice): { text: string; keyboard?: InlineKeyboard }[] {
  const cfg = deps.config();
  const peran = namaPeran(deps.db, n.personaId);
  const parts = customerApprovalParts(n, { peran, tz: cfg.timezone });
  if (parts) {
    const kb = new InlineKeyboard().text("✅ Setujui", `ap:${n.id}:y`).text("🚫 Tolak", `ap:${n.id}:n`);
    return parts.map((text, i) => ({ text, keyboard: i === parts.length - 1 ? kb : undefined }));
  }
  const card = kartuKeputusan({ ...n, peran }, { channel: "telegram", tz: cfg.timezone, webUrl: cfg.daily.webUrl, reminder: n.reminder });
  const kb = new InlineKeyboard();
  if (card.canApprove) kb.text("✅ Setujui", `ap:${n.id}:y`);
  kb.text("🚫 Tolak", `ap:${n.id}:n`);
  if (card.link?.startsWith("https://")) kb.row().url("Lihat lengkap di Claudia", card.link);
  return [{ text: clip(card.text), keyboard: kb }];
}

export function buildTelegramChannel(api: TelegramApi, deps: ChatDeps, allowed: () => Set<string>): Channel {
  return {
    name: "telegram",
    async notifyOwner(text, choices) {
      const kb = choicesKeyboard(choices);
      for (const id of allowed()) await api.sendMessage(id, clip(text), kb ? { reply_markup: kb } : {});
    },
    async reply(sender, text, choices) {
      const kb = choicesKeyboard(choices);
      await api.sendMessage(sender, clip(text), kb ? { reply_markup: kb } : {});
    },
    async sendFile(f) {
      for (const id of allowed()) await api.sendDocument(id, new InputFile(f.data, f.name), f.caption ? { caption: f.caption } : {});
    },
    async approval(n: ApprovalNotice) {
      const msgs = telegramApprovalMessages(deps, n);
      for (const id of allowed()) {
        for (const m of msgs) await api.sendMessage(id, m.text, m.keyboard ? { reply_markup: m.keyboard } : {});
      }
    },
  };
}

/** Jawaban atas tombol yang ditekan. `clear` = hapus tombol di pesan asal; `alert` = teks singkat di layar. */
export interface CallbackAnswer {
  text?: string;
  keyboard?: InlineKeyboard;
  alert?: string;
  toast?: string;
  clear?: boolean;
}

/**
 * Tombol Telegram. Setujui dua langkah (E4): `ap:<id>:y` hanya meminta kepastian dan menerbitkan kode; hanya
 * `ak:<id>:<kode>` dengan kode yang masih berlaku dari chat yang sama yang benar-benar menyetujui.
 */
export function telegramCallback(deps: ChatDeps, chatId: string, data: string): CallbackAnswer {
  const ask = data.match(/^ap:(\d+):(y|n)$/);
  if (ask) {
    const id = Number(ask[1]);
    if (ask[2] === "n") return { text: rejectFromChat(deps, "telegram", chatId, id), clear: true, toast: "Ditolak" };
    const r = askApprove(deps, "telegram", chatId, id);
    if (!r.ok) return { alert: r.text.slice(0, 190), text: r.text };
    const kb = new InlineKeyboard().text("✅ Ya, setujui", `ak:${id}:${r.token}`).text("Batal", `ab:${id}`);
    return { text: r.text, keyboard: kb };
  }
  const confirm = data.match(/^ak:(\d+):(\d{6})$/);
  if (confirm) {
    const text = confirmApprove(deps, "telegram", chatId, confirm[2]!, Number(confirm[1]));
    return { text, clear: true, toast: text === K.disetujui(Number(confirm[1])) ? "Disetujui" : undefined };
  }
  const cancel = data.match(/^ab:(\d+)$/);
  if (cancel) {
    dropConfirm(`telegram:${chatId}`, Number(cancel[1]));
    return { text: K.batal(Number(cancel[1])), clear: true };
  }
  const cmd = data.match(/^cmd:(.+)$/);
  if (cmd && BUTTON_COMMANDS.test(cmd[1]!)) return { text: handleMessage(deps, "telegram", chatId, cmd[1]!), clear: true };
  return {};
}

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
  const fileUrl = (filePath: string) => `https://api.telegram.org/file/bot${token}/${filePath}`;

  bot.use(async (ctx, next) => {
    const id = String(ctx.chat?.id ?? ctx.from?.id ?? "");
    if (!allowed().has(id)) {
      log.warn({ chat: id, user: ctx.from?.username }, "pesan dari pengirim tidak diizinkan diabaikan");
      if (ctx.message?.text === "/start") {
        await ctx.reply(P.bukanPengguna(id));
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
    if (!pid) return void (await ctx.reply(P.belumAdaPeran));
    const doc = ctx.message.document;
    if ((doc.file_size ?? 0) > 20 * 1024 * 1024) return void (await ctx.reply(F.dokumenTerlaluBesar));
    const file = await ctx.getFile();
    const res = await fetch(fileUrl(file.file_path ?? ""));
    const buf = Buffer.from(await res.arrayBuffer());
    const r = addKnowledge(deps.db, pid, doc.file_name ?? `dokumen-${Date.now()}`, buf, ctx.message.caption);
    await ctx.reply(F.dokumenDisimpan(namaPeran(deps.db, pid), r.indexed));
  });

  bot.on("message:photo", async (ctx) => {
    const sizes = ctx.message.photo;
    const largest = sizes[sizes.length - 1];
    await handlePhoto(deps, "telegram", String(ctx.chat.id), {
      mime: "image/jpeg",
      size: largest?.file_size,
      caption: ctx.message.caption,
      download: async () => {
        const file = await ctx.getFile();
        if (!file.file_path) throw new Error("Foto tidak tersedia.");
        return readPhotoResponse(await fetch(fileUrl(file.file_path), { signal: AbortSignal.timeout(60_000) }));
      },
    }, (text, choices) => {
      const kb = choicesKeyboard(choices);
      return ctx.reply(clip(text), kb ? { reply_markup: kb } : {});
    });
  });

  bot.on("message:voice", async (ctx) => {
    const voice = ctx.message.voice;
    await handleVoice(deps, "telegram", String(ctx.chat.id), {
      mime: voice.mime_type ?? "audio/ogg", size: voice.file_size, duration: voice.duration,
      download: async () => {
        const file = await ctx.getFile();
        if (!file.file_path) throw new Error("Berkas suara tidak tersedia.");
        const response = await fetch(fileUrl(file.file_path), { signal: AbortSignal.timeout(60_000) });
        return readVoiceResponse(response);
      },
    }, (text) => ctx.reply(text));
  });

  bot.on("callback_query:data", async (ctx) => {
    const chatId = String(ctx.chat?.id ?? "");
    const a = telegramCallback(deps, chatId, ctx.callbackQuery.data);
    await ctx.answerCallbackQuery(a.alert ? { text: a.alert, show_alert: true } : a.toast ? { text: a.toast } : {});
    if (a.clear) await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => undefined);
    if (a.text && !a.alert) await ctx.reply(clip(a.text), a.keyboard ? { reply_markup: a.keyboard } : {});
  });

  bot.catch((err) => log.error({ err: err.message }, "error bot Telegram"));

  registerChannel(buildTelegramChannel(bot.api as unknown as TelegramApi, deps, allowed));
  await bot.api.setMyCommands(MENU_TELEGRAM).catch(() => undefined);
  void bot.start({ drop_pending_updates: false, onStart: () => log.info("Telegram aktif") }).catch((e) => log.error({ err: e.message }, "Telegram berhenti"));
  return async () => {
    unregisterChannel("telegram");
    await bot.stop();
  };
}
