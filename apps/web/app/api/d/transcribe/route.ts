import { NextResponse } from "next/server";
import { daemonConfig, isAuthed } from "@/lib/server";

/** Binary streaming proxy; API credentials remain on the server (invariant 6). */
export async function POST(req: Request) {
  if (!(await isAuthed())) return NextResponse.json({ error: "Sesi habis. Masuk lagi." }, { status: 401 });
  const mime = req.headers.get("content-type") ?? "";
  if (!/^audio\/(webm|ogg|mp4|mpeg|wav)(;|$)/i.test(mime)) return NextResponse.json({ error: "Format suara belum didukung." }, { status: 415 });
  if (Number(req.headers.get("content-length")) > 25 * 1024 * 1024) return NextResponse.json({ error: "Ukuran suara maksimal 25 MB." }, { status: 413 });
  const cfg = daemonConfig();
  try {
    const response = await fetch(`http://${cfg.apiHost}:${cfg.apiPort}/api/transcribe`, {
      method: "POST", headers: { authorization: `Bearer ${cfg.apiToken}`, "content-type": mime },
      body: req.body, duplex: "half", signal: req.signal, cache: "no-store",
    } as RequestInit & { duplex: "half" });
    return new NextResponse(response.body, { status: response.status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Transkripsi belum tersambung. Pastikan layanan Claudia berjalan." }, { status: 503 });
  }
}
export const dynamic = "force-dynamic";
