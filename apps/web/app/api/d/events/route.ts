import { NextResponse } from "next/server";
import { daemonConfig, isAuthed } from "@/lib/server";

export async function GET(req: Request) {
  if (!(await isAuthed())) return NextResponse.json({ error: "Sesi habis. Masuk lagi." }, { status: 401 });
  const cfg = daemonConfig();
  try {
    const res = await fetch(`http://${cfg.apiHost}:${cfg.apiPort}/api/events`, {
      headers: { authorization: `Bearer ${cfg.apiToken}` },
      cache: "no-store",
      signal: req.signal,
    });
    return new NextResponse(res.body, {
      status: res.status,
      headers: {
        "Content-Type": res.headers.get("content-type") ?? "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
      },
    });
  } catch {
    return NextResponse.json({ error: "Daemon Claudia tidak berjalan. Jalankan: claudia service restart" }, { status: 503 });
  }
}

export const dynamic = "force-dynamic";
