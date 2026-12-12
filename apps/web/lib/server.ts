import "server-only";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { cookies } from "next/headers";

interface DaemonConfig {
  apiHost: string;
  apiPort: number;
  apiToken: string;
  web: { pinHash: string; sessionSecret: string };
}

function home(): string {
  return process.env.CLAUDIA_HOME || path.join(os.homedir(), "claudia");
}

/** Baca config.json langsung (token API tidak pernah dikirim ke browser). */
export function daemonConfig(): DaemonConfig {
  const raw = JSON.parse(fs.readFileSync(path.join(home(), "config.json"), "utf8"));
  return raw as DaemonConfig;
}

export async function daemon<T = unknown>(method: string, p: string, body?: unknown, raw = false): Promise<T> {
  const cfg = daemonConfig();
  const res = await fetch(`http://${cfg.apiHost}:${cfg.apiPort}${p}`, {
    method,
    headers: { authorization: `Bearer ${cfg.apiToken}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  });
  if (raw) return res as unknown as T;
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data;
}

export const SESSION_COOKIE = "claudia_session";
const SESSION_DAYS = 14;

function sign(secret: string, payload: string): string {
  return crypto.createHmac("sha256", secret).update(payload).digest("hex");
}

export function makeSession(secret: string): { value: string; maxAge: number } {
  const exp = Date.now() + SESSION_DAYS * 86_400_000;
  return { value: `${exp}.${sign(secret, String(exp))}`, maxAge: SESSION_DAYS * 86_400 };
}

export function validSession(value: string | undefined): boolean {
  if (!value) return false;
  const [exp, mac] = value.split(".");
  if (!exp || !mac || Number(exp) < Date.now()) return false;
  let secret: string;
  try {
    secret = daemonConfig().web.sessionSecret;
  } catch {
    return false;
  }
  if (!secret) return false;
  const expected = sign(secret, exp);
  return expected.length === mac.length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(mac));
}

export async function isAuthed(): Promise<boolean> {
  const c = await cookies();
  return validSession(c.get(SESSION_COOKIE)?.value);
}

export function pinIsSet(): boolean {
  try {
    return !!daemonConfig().web.pinHash;
  } catch {
    return false;
  }
}
