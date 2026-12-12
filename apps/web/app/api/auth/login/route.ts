import { NextResponse } from "next/server";
import { daemon, makeSession, SESSION_COOKIE } from "@/lib/server";

// Batas percobaan sederhana per proses: 5 kali gagal → tunggu 60 detik.
let failures = 0;
let lockedUntil = 0;

export async function POST(req: Request) {
  if (Date.now() < lockedUntil) {
    return NextResponse.json({ error: "Terlalu banyak percobaan. Coba lagi dalam satu menit." }, { status: 429 });
  }
  const { pin } = (await req.json().catch(() => ({}))) as { pin?: string };
  if (!pin) return NextResponse.json({ error: "PIN wajib diisi." }, { status: 400 });
  try {
    const r = await daemon<{ ok: boolean; sessionSecret?: string; needsSetup?: boolean }>("POST", "/api/auth/verify-pin", { pin });
    if (r.needsSetup) return NextResponse.json({ needsSetup: true }, { status: 409 });
    if (!r.ok || !r.sessionSecret) {
      failures++;
      if (failures >= 5) {
        lockedUntil = Date.now() + 60_000;
        failures = 0;
      }
      return NextResponse.json({ error: "PIN salah." }, { status: 401 });
    }
    failures = 0;
    const s = makeSession(r.sessionSecret);
    const res = NextResponse.json({ ok: true });
    res.cookies.set(SESSION_COOKIE, s.value, { httpOnly: true, sameSite: "strict", path: "/", maxAge: s.maxAge });
    return res;
  } catch (e) {
    return NextResponse.json({ error: `Daemon tidak bisa dihubungi: ${(e as Error).message}` }, { status: 503 });
  }
}
