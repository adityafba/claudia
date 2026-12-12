import { z } from "zod";
import type { OrcaCall } from "./cli.js";

/** Semua nama tulis diblokir walau job approval:none; daftar ini juga untuk add-on mendatang. */
export const ORCA_WRITE_TOOLS = ["slack_post", "slack_react", "gmail_send", "bot_send"] as const;
const ref = z.string().trim().min(1).max(1000).refine((v) => !v.startsWith("-") && !/[\x00-\x1f]/.test(v), "Referensi sambungan tidak valid.");
export const ConnectorSchema = z.discriminatedUnion("tool", [
  z.object({ tool: z.literal("gmail_search"), query: ref, limit: z.number().int().min(1).max(50).default(20) }).strict(),
  z.object({ tool: z.literal("gmail_read"), ref, offset: z.number().int().min(0).default(0) }).strict(),
  z.object({ tool: z.literal("slack_read"), ref, limit: z.number().int().min(1).max(100).default(20) }).strict(),
  z.object({ tool: z.literal("slack_post"), ref, text: z.string().trim().min(1).max(12000), approvalId: z.number().int().positive() }).strict(),
]);
export type ConnectorInput = z.infer<typeof ConnectorSchema>;
export async function orcaConnector(call: OrcaCall, input: ConnectorInput): Promise<unknown> {
  const data = ConnectorSchema.parse(input);
  switch (data.tool) {
    case "gmail_search": return call(["gmail", "search", data.query, "--limit", String(data.limit)]);
    case "gmail_read": return call(["gmail", "read", data.ref, "--offset", String(data.offset)]);
    case "slack_read": return call(["slack", "read", data.ref, "--limit", String(data.limit)]);
    // stdin menjaga pesan multibaris dari shell/argv. Tidak pernah retry otomatis.
    case "slack_post": return call(["slack", "post", data.ref, "--text-file", "-"], data.text);
  }
}
