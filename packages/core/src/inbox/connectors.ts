import { createHmac, timingSafeEqual } from "node:crypto";
import { secrets } from "../secrets.js";

export interface CustomerConnection {
  id: string;
  persona_id: string;
  channel: "whatsapp-cloud" | "telegram-customer" | "test";
  enabled: number;
  phone_number_id: string | null;
}
export interface CustomerDelivery {
  externalId: string;
  handle: string;
  text: string;
  timestamp: number;
}
export interface CustomerConnector {
  readonly channel: CustomerConnection["channel"];
  send(connection: CustomerConnection, handle: string, text: string): Promise<void>;
}
export const inboxSecretKey = (id: string, field: string) => `inbox.${id}.${field}`;
export function readInboxSecret(key: string): string | undefined {
  try {
    return secrets().get(key);
  } catch {
    throw new Error("Kunci sambungan belum dapat dibaca. Periksa penyimpanan rahasia Mac.");
  }
}
export function writeInboxSecret(key: string, value: string): void {
  try {
    secrets().set(key, value);
  } catch {
    throw new Error("Kunci sambungan belum dapat disimpan. Periksa penyimpanan rahasia Mac.");
  }
}

export function verifyCustomerSignature(secret: string, body: Buffer, signature: string | undefined): boolean {
  if (!signature || !/^sha256=[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = createHmac("sha256", secret).update(body).digest();
  return timingSafeEqual(expected, Buffer.from(signature.slice(7), "hex"));
}

/** Neither credentials nor provider error bodies leave this adapter. Never automatically retry a send. */
export function whatsappCloudConnector(fetchImpl: typeof fetch = fetch): CustomerConnector {
  return {
    channel: "whatsapp-cloud",
    async send(connection, handle, text) {
      const token = readInboxSecret(inboxSecretKey(connection.id, "token"));
      if (!token || !connection.phone_number_id || !/^\d+$/.test(connection.phone_number_id))
        throw new Error("Sambungan pelanggan belum lengkap.");
      const response = await fetchImpl(`https://graph.facebook.com/v22.0/${connection.phone_number_id}/messages`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: handle,
          type: "text",
          text: { body: text },
        }),
        signal: AbortSignal.timeout(30000),
        redirect: "error",
      });
      if (!response.ok) throw new Error("Pengiriman belum dapat dipastikan. Periksa riwayat WhatsApp Business.");
    },
  };
}

/** An entirely local connector for tests and development; no provider calls. */
export function testCustomerConnector(
  sent: { connectionId: string; handle: string; text: string }[] = [],
): CustomerConnector {
  return {
    channel: "test",
    async send(connection, handle, text) {
      sent.push({ connectionId: connection.id, handle, text });
    },
  };
}
