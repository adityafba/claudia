import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { type DB, audit, nowIso, tx } from "../db.js";
import { loadPersona } from "../persona/store.js";
import { writePersona } from "../gen/generate.js";
import { enabledAddonsFor, configureAddon } from "../addons.js";
import { enqueueRun, getRun } from "../runs/repo.js";
import { getApproval, requestApproval, markExecuting, markExecuted } from "../approvals.js";
import { customerContext, customerPrompt } from "./context.js";
import {
  inboxSecretKey,
  readInboxSecret,
  writeInboxSecret,
  type CustomerConnection,
  type CustomerConnector,
  type CustomerDelivery,
} from "./connectors.js";
export * from "./context.js";
export * from "./connectors.js";
export * from "./cleanup.js";

export const CustomerSetupSchema = z
  .object({
    enabled: z.boolean(),
    phoneNumberId: z.string().regex(/^\d+$/).max(40).optional(),
    token: z.string().min(1).max(4000).optional(),
    appSecret: z.string().min(8).max(1000).optional(),
    verifyToken: z.string().min(16).max(200).optional(),
  })
  .strict();
export interface CustomerConversation {
  id: number;
  persona_id: string;
  connection_id: string;
  channel: CustomerConnection["channel"];
  customer_hash: string;
  customer_mask: string;
  status: "open" | "closed";
  updated_at: string;
}
export interface CustomerDraft {
  id: number;
  conversation_id: number;
  message_id: number;
  run_id: number;
  text: string;
  approval_id: number | null;
  status: string;
}
export function getCustomerConnection(db: DB, id: string): CustomerConnection | undefined {
  return db.prepare("SELECT * FROM customer_connections WHERE id = ?").get(id) as CustomerConnection | undefined;
}
export function inboxEnabled(db: DB, personaId: string): boolean {
  return (
    enabledAddonsFor(db, personaId).includes("kotak-masuk") && loadPersona(personaId).addons.includes("kotak-masuk")
  );
}
export function enableInboxForPersona(db: DB, personaId: string): void {
  const spec = loadPersona(personaId);
  if (!spec.addons.includes("kotak-masuk")) {
    spec.addons.push("kotak-masuk");
    writePersona(db, spec, { message: "Aktifkan data kotak masuk dan pesanan" });
  }
  const row = db.prepare("SELECT persona_ids FROM addons WHERE id='kotak-masuk'").get() as
    | { persona_ids: string }
    | undefined;
  configureAddon(db, "kotak-masuk", {}, [...new Set<string>([...JSON.parse(row?.persona_ids ?? "[]"), personaId])]);
}
export function configureCustomerConnection(db: DB, personaId: string, input: z.infer<typeof CustomerSetupSchema>) {
  const spec = loadPersona(personaId);
  const old = db
    .prepare("SELECT * FROM customer_connections WHERE persona_id = ? AND channel = 'whatsapp-cloud'")
    .get(personaId) as CustomerConnection | undefined;
  const id = old?.id ?? randomUUID();
  const phone = input.phoneNumberId ?? old?.phone_number_id;
  if (
    input.enabled &&
    (!phone ||
      ["token", "appSecret", "verifyToken"].some(
        (key) => !input[key as "token"] && !readInboxSecret(inboxSecretKey(id, key)),
      ))
  )
    throw new Error("Lengkapi nomor bisnis dan tiga kunci dari Meta terlebih dahulu.");
  // A saved destination may not silently change while a draft is waiting for approval.
  if (old && input.phoneNumberId && input.phoneNumberId !== old.phone_number_id)
    throw new Error("Nomor bisnis tidak dapat diganti pada sambungan ini. Gunakan persona lain.");
  // Record a disabled connection before writing keys so failed setup can still be cleaned up.
  if (!old)
    db.prepare(
      "INSERT INTO customer_connections(id,persona_id,channel,enabled,phone_number_id,created_at) VALUES (?,?,'whatsapp-cloud',0,?,?)",
    ).run(id, personaId, phone ?? null, nowIso());
  for (const key of ["token", "appSecret", "verifyToken"] as const)
    if (input[key]) writeInboxSecret(inboxSecretKey(id, key), input[key]!);
  if (!readInboxSecret(inboxSecretKey(id, "salt")))
    writeInboxSecret(inboxSecretKey(id, "salt"), randomBytes(32).toString("hex"));
  if (input.enabled && !spec.addons.includes("kotak-masuk")) {
    spec.addons.push("kotak-masuk");
    writePersona(db, spec, { message: "Aktifkan kotak masuk pelanggan" });
  }
  const addon = db.prepare("SELECT persona_ids FROM addons WHERE id='kotak-masuk'").get() as
    | { persona_ids: string }
    | undefined;
  const ids = new Set<string>(JSON.parse(addon?.persona_ids ?? "[]"));
  // Disabling the channel must preserve the persona's independently imported order tools.
  if (input.enabled) ids.add(personaId);
  configureAddon(db, "kotak-masuk", {}, [...ids]);
  db.prepare("UPDATE customer_connections SET enabled=? WHERE id=?").run(input.enabled ? 1 : 0, id);
  audit(db, "owner", "inbox.configure", id, { enabled: input.enabled });
  return { id, enabled: input.enabled, channel: "whatsapp-cloud", ready: !!phone };
}

export function customerStatus(db: DB, personaId: string) {
  return db.prepare("SELECT id,channel,enabled FROM customer_connections WHERE persona_id = ?").all(personaId);
}
export function listCustomerConversations(db: DB, personaId: string): CustomerConversation[] {
  return db
    .prepare("SELECT * FROM customer_conversations WHERE persona_id = ? ORDER BY updated_at DESC LIMIT 100")
    .all(personaId) as unknown as CustomerConversation[];
}
export function customerConversation(db: DB, id: number, personaId?: string) {
  const c = db.prepare("SELECT * FROM customer_conversations WHERE id = ?").get(id) as CustomerConversation | undefined;
  if (!c || (personaId && c.persona_id !== personaId)) throw new Error("Percakapan tidak ditemukan.");
  const messages = db
    .prepare(
      "SELECT id,direction,channel,text,created_at FROM customer_messages WHERE conversation_id = ? ORDER BY id LIMIT 500",
    )
    .all(id);
  const drafts = db
    .prepare(
      `SELECT d.*,a.status AS approval_status,a.expires_at FROM customer_drafts d LEFT JOIN approvals a ON a.id=d.approval_id WHERE d.conversation_id = ? ORDER BY d.id DESC LIMIT 100`,
    )
    .all(id);
  return { conversation: c, messages, drafts };
}

export function receiveCustomerMessage(
  db: DB,
  connection: CustomerConnection,
  delivery: CustomerDelivery,
  now = Date.now(),
) {
  if (!connection.enabled || !inboxEnabled(db, connection.persona_id))
    throw new Error("Kotak masuk persona ini belum aktif.");
  if (
    !/^\d{5,30}$/.test(delivery.handle) ||
    !delivery.externalId ||
    delivery.externalId.length > 300 ||
    !delivery.text.trim() ||
    delivery.text.length > 12000
  )
    throw new Error("Pesan pelanggan tidak valid.");
  // Meta signs only the body, not a delivery timestamp: validate its signed message timestamp and persist IDs forever.
  if (
    !Number.isFinite(delivery.timestamp) ||
    delivery.timestamp > now / 1000 + 300 ||
    delivery.timestamp < now / 1000 - 86400
  )
    throw new Error("Pesan pelanggan sudah terlalu lama atau waktunya tidak valid.");
  const salt = readInboxSecret(inboxSecretKey(connection.id, "salt"));
  if (!salt) throw new Error("Kunci sambungan belum tersedia.");
  const hash = createHmac("sha256", salt).update(delivery.handle).digest("hex");
  const mask = `••••${delivery.handle.slice(-4)}`;
  // The real handle is never passed to Claude, returned through API, or logged.
  const safeText = delivery.text.replaceAll(delivery.handle, mask);
  const result = tx(db, () => {
    const c = db
      .prepare(
        `INSERT INTO customer_conversations(persona_id,connection_id,channel,customer_hash,customer_mask,updated_at)
      VALUES (?,?,?,?,?,?) ON CONFLICT(connection_id,customer_hash) DO UPDATE SET updated_at=excluded.updated_at,status='open' RETURNING id`,
      )
      .get(connection.persona_id, connection.id, connection.channel, hash, mask, nowIso()) as { id: number };
    const existing = db
      .prepare("SELECT id FROM customer_messages WHERE conversation_id=? AND direction='inbound' AND external_id=?")
      .get(c.id, delivery.externalId);
    if (existing) return { duplicate: true, conversationId: c.id };
    const recent = db
      .prepare(
        "SELECT count(*) AS n FROM customer_messages m JOIN customer_conversations c ON c.id=m.conversation_id WHERE c.connection_id=? AND m.direction='inbound' AND m.received_at>?",
      )
      .get(connection.id, new Date(now - 3600000).toISOString()) as { n: number };
    if (recent.n >= 60) throw new Error("Batas 60 pesan per jam tercapai. Coba lagi nanti.");
    const m = db
      .prepare(
        "INSERT INTO customer_messages(conversation_id,direction,channel,external_id,text,created_at) VALUES (?,'inbound',?,?,?,?) RETURNING id",
      )
      .get(
        c.id,
        connection.channel,
        delivery.externalId,
        safeText,
        new Date(delivery.timestamp * 1000).toISOString(),
      ) as { id: number };
    const instructions = loadPersona(connection.persona_id).agents.find(
      (agent) => agent.id === "layanan-pelanggan",
    )?.instructions;
    const run = enqueueRun(db, {
      personaId: connection.persona_id,
      source: "customer",
      prompt: [
        instructions ? `Peran layanan pelanggan dari pemilik:\n${instructions}` : "",
        customerPrompt(safeText, `customer_${randomBytes(16).toString("hex")}`),
      ]
        .filter(Boolean)
        .join("\n\n"),
      maxRetries: 0,
    });
    db.prepare("INSERT INTO customer_runs(run_id,conversation_id,message_id) VALUES (?,?,?)").run(run.id, c.id, m.id);
    audit(db, "customer", "inbox.received", String(c.id), { customer: mask, runId: run.id });
    return { duplicate: false, conversationId: c.id, runId: run.id };
  });
  // Persist the cleanup ledger before Keychain: a failed transaction must not leave an untracked destination.
  writeInboxSecret(inboxSecretKey(connection.id, `customer.${hash}`), delivery.handle);
  return result;
}

export async function createCustomerDraft(db: DB, runId: number, text: string, ttlHours = 24): Promise<CustomerDraft> {
  const run = getRun(db, runId);
  const context = customerContext(db, runId);
  if (!run || run.status !== "running" || run.phase !== "normal" || !context)
    throw new Error("Draf hanya dibuat oleh misi pelanggan yang sedang berjalan.");
  if (!inboxEnabled(db, run.persona_id)) throw new Error("Kotak masuk belum aktif.");
  text = z.string().trim().min(1).max(4000).parse(text);
  const existing = db.prepare("SELECT * FROM customer_drafts WHERE run_id=?").get(runId) as CustomerDraft | undefined;
  if (existing) return existing;
  const c = customerConversation(db, context.conversation_id).conversation;
  const draft = db
    .prepare(
      "INSERT INTO customer_drafts(conversation_id,message_id,run_id,text,created_at) VALUES (?,?,?,?,?) RETURNING *",
    )
    .get(c.id, context.message_id, runId, text, nowIso()) as unknown as CustomerDraft;
  const message = db.prepare("SELECT text FROM customer_messages WHERE id=?").get(context.message_id) as {
    text: string;
  };
  const approval = await requestApproval(db, {
    runId,
    action: "Kirim balasan pelanggan",
    summary: `${c.customer_mask} · ${c.channel === "whatsapp-cloud" ? "WhatsApp Business" : "Kanal uji"}. Periksa pesan pelanggan dan draf balasan sebelum memberi izin.`,
    ttlHours,
    preview: {
      tool: "customer_reply",
      draftId: draft.id,
      conversationId: c.id,
      customer: c.customer_mask,
      customerMessage: message.text,
      text,
    },
  });
  db.prepare("UPDATE customer_drafts SET approval_id=?,status='pending' WHERE id=?").run(approval.id, draft.id);
  return db.prepare("SELECT * FROM customer_drafts WHERE id=?").get(draft.id) as unknown as CustomerDraft;
}

/** Owner edits replace the exact preview before approval; they never change an approved message. */
export function editCustomerDraft(db: DB, approvalId: number, text: string): void {
  text = z.string().trim().min(1).max(4000).parse(text);
  tx(db, () => {
    const a = getApproval(db, approvalId);
    const d = db.prepare("SELECT * FROM customer_drafts WHERE approval_id=?").get(approvalId) as
      | CustomerDraft
      | undefined;
    if (!a || !d || a.status !== "pending" || !(Date.parse(a.expires_at) > Date.now()))
      throw new Error("Draf sudah diputuskan atau kedaluwarsa.");
    const preview = JSON.parse(a.preview_json!);
    db.prepare("UPDATE customer_drafts SET text=? WHERE id=?").run(text, d.id);
    db.prepare("UPDATE approvals SET preview_json=? WHERE id=?").run(JSON.stringify({ ...preview, text }), approvalId);
    audit(db, "owner", "inbox.draft-edited", String(d.id));
  });
}

export async function sendCustomerReply(
  db: DB,
  input: { runId: number; approvalId: number; draftId: number; text: string },
  connectors: CustomerConnector[],
): Promise<void> {
  const { runId, approvalId, draftId, text } = input;
  const run = getRun(db, runId);
  const a = getApproval(db, approvalId);
  const d = db.prepare("SELECT * FROM customer_drafts WHERE id=?").get(draftId) as CustomerDraft | undefined;
  if (
    !run ||
    run.status !== "running" ||
    run.phase !== "approved" ||
    !a ||
    a.status !== "approved" ||
    a.run_id !== run.parent_run_id ||
    a.persona_id !== run.persona_id ||
    !(Date.parse(a.expires_at) > Date.now()) ||
    !d ||
    d.approval_id !== approvalId ||
    d.run_id !== a.run_id
  )
    throw new Error("Balasan hanya dikirim dengan izin pemilik yang masih berlaku pada fase disetujui.");
  let preview;
  try {
    preview = JSON.parse(a.preview_json ?? "null");
  } catch {
    /* fail closed */
  }
  if (
    preview?.tool !== "customer_reply" ||
    preview?.draftId !== draftId ||
    preview?.conversationId !== d.conversation_id ||
    preview?.text !== text ||
    d.text !== text
  )
    throw new Error("Tujuan dan isi balasan harus sama persis dengan draf yang disetujui.");
  const c = customerConversation(db, d.conversation_id, run.persona_id).conversation;
  const connection = getCustomerConnection(db, c.connection_id);
  const connector = connectors.find((item) => item.channel === connection?.channel);
  if (!connection?.enabled || !inboxEnabled(db, run.persona_id) || !connector)
    throw new Error("Sambungan pelanggan tidak aktif.");
  const handle = readInboxSecret(inboxSecretKey(connection.id, `customer.${c.customer_hash}`));
  if (!handle) throw new Error("Tujuan pelanggan tidak tersedia.");
  // WhatsApp text replies are only supported inside the 24-hour service window.
  const latest = db
    .prepare(
      "SELECT created_at FROM customer_messages WHERE conversation_id=? AND direction='inbound' ORDER BY created_at DESC LIMIT 1",
    )
    .get(c.id) as { created_at: string };
  if (connection.channel === "whatsapp-cloud" && Date.parse(latest.created_at) < Date.now() - 86400000)
    throw new Error("Pelanggan perlu mengirim pesan baru; batas balasan 24 jam telah lewat.");
  tx(db, () => {
    markExecuting(db, approvalId);
    db.prepare("UPDATE customer_drafts SET status='uncertain' WHERE id=?").run(draftId);
  });
  try {
    await connector.send(connection, handle, text);
    tx(db, () => {
      markExecuted(db, approvalId);
      db.prepare("UPDATE customer_drafts SET status='sent' WHERE id=?").run(draftId);
      db.prepare(
        "INSERT INTO customer_messages(conversation_id,direction,channel,external_id,text,created_at) VALUES (?,'outbound',?,?,?,?)",
      ).run(c.id, c.channel, `approval:${approvalId}`, text, nowIso());
      audit(db, `run:${runId}`, "inbox.sent", String(c.id), { customer: c.customer_mask, draftId });
    });
  } catch {
    audit(db, `run:${runId}`, "inbox.uncertain", String(c.id));
    throw new Error(
      "Hasil kirim belum pasti. Periksa WhatsApp Business sebelum membuat balasan baru; jangan kirim ulang.",
    );
  }
}
