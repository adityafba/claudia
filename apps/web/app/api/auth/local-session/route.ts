import os from "node:os";
import path from "node:path";
import { NextResponse } from "next/server";
import { daemonConfig, makeSession, SESSION_COOKIE } from "@/lib/server";
import { consumeLocalSessionToken } from "@/lib/localSession";

/**
 * Sesi untuk Claudia.app (WKWebView) tanpa PIN: aplikasi lokal menulis token sekali pakai ke
 * `$CLAUDIA_HOME/.local-session`, lalu mengirimnya ke sini. Lihat docs/06-mac-app.md "Jendela utama".
 * JSON `{token}` → `{ok}`; form `token=…` (navigasi WKWebView) → redirect 303 ke `/`.
 */
export async function POST(req: Request) {
  const type = req.headers.get("content-type") ?? "";
  const isForm = type.includes("application/x-www-form-urlencoded");
  let token = "";
  if (isForm) token = String(new URLSearchParams(await req.text()).get("token") ?? "");
  else token = String(((await req.json().catch(() => ({}))) as { token?: unknown }).token ?? "");

  const home = process.env.CLAUDIA_HOME || path.join(os.homedir(), "claudia");
  const result = token ? consumeLocalSessionToken(home, token) : "missing";
  if (result !== "ok") {
    return NextResponse.json({ error: "Token aplikasi tidak valid atau kedaluwarsa. Buka ulang Claudia." }, { status: 401 });
  }
  let secret = "";
  try {
    secret = daemonConfig().web.sessionSecret;
  } catch {
    /* config belum ada */
  }
  if (!secret) return NextResponse.json({ error: "PIN web belum disetel.", needsSetup: true }, { status: 409 });

  const s = makeSession(secret);
  const res = isForm ? NextResponse.redirect(new URL("/", req.url), 303) : NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, s.value, { httpOnly: true, sameSite: "strict", path: "/", maxAge: s.maxAge });
  return res;
}

export const dynamic = "force-dynamic";
