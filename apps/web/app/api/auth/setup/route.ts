import { NextResponse } from "next/server";
import { daemon, daemonConfig, makeSession, pinIsSet, SESSION_COOKIE } from "@/lib/server";

/** Setel PIN pertama kali. Ditolak bila PIN sudah ada (ganti PIN lewat Pengaturan). */
export async function POST(req: Request) {
  if (pinIsSet()) return NextResponse.json({ error: "PIN sudah disetel. Masuk dengan PIN." }, { status: 409 });
  const { pin } = (await req.json().catch(() => ({}))) as { pin?: string };
  if (!pin || !/^\d{4,12}$/.test(pin)) return NextResponse.json({ error: "PIN harus 4–12 digit angka." }, { status: 400 });
  try {
    await daemon("POST", "/api/auth/set-pin", { pin });
    const s = makeSession(daemonConfig().web.sessionSecret);
    const res = NextResponse.json({ ok: true });
    res.cookies.set(SESSION_COOKIE, s.value, { httpOnly: true, sameSite: "strict", path: "/", maxAge: s.maxAge });
    return res;
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
