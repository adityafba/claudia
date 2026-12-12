import { NextResponse } from "next/server";
import { daemon, isAuthed } from "@/lib/server";

export async function POST(req: Request) {
  if (!(await isAuthed())) return NextResponse.json({ error: "Sesi habis." }, { status: 401 });
  const { oldPin, pin } = (await req.json().catch(() => ({}))) as { oldPin?: string; pin?: string };
  if (!oldPin || !pin) return NextResponse.json({ error: "PIN lama dan baru wajib diisi." }, { status: 400 });
  try {
    await daemon("POST", "/api/auth/set-pin", { oldPin, pin });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
