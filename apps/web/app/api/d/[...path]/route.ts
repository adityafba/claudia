import { NextResponse } from "next/server";
import { daemonConfig, isAuthed } from "@/lib/server";

/**
 * Proxy ke API daemon. Token API ditambahkan di sisi server; browser tidak pernah melihatnya.
 * Hanya rute /api/* daemon yang diteruskan (rute /internal/* tertutup untuk browser).
 */
async function forward(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  if (!(await isAuthed())) return NextResponse.json({ error: "Sesi habis. Masuk lagi." }, { status: 401 });
  const { path } = await ctx.params;
  if (path.some((p) => p === ".." || p.includes("/"))) return NextResponse.json({ error: "Path tidak valid." }, { status: 400 });
  if (path[0] === "auth") return NextResponse.json({ error: "Tidak diizinkan." }, { status: 403 });
  if (req.method !== "GET" && !(req.headers.get("content-type") ?? "").includes("application/json")) {
    return NextResponse.json({ error: "Content-Type harus application/json." }, { status: 415 });
  }
  const url = new URL(req.url);
  const cfg = daemonConfig();
  const target = `http://${cfg.apiHost}:${cfg.apiPort}/api/${path.map(encodeURIComponent).join("/")}${url.search}`;
  const body = req.method === "GET" || req.method === "HEAD" ? undefined : await req.text();
  try {
    const res = await fetch(target, {
      method: req.method,
      headers: { authorization: `Bearer ${cfg.apiToken}`, ...(body ? { "content-type": "application/json" } : {}) },
      body: body || undefined,
      cache: "no-store",
      signal: req.signal,
    });
    const headers = new Headers();
    for (const h of ["content-type", "content-disposition", "cache-control"]) {
      const v = res.headers.get(h);
      if (v) headers.set(h, v);
    }
    if (res.headers.get("content-type")?.startsWith("text/event-stream")) {
      headers.set("Cache-Control", "no-cache, no-transform");
    }
    return new NextResponse(res.body, { status: res.status, headers });
  } catch {
    return NextResponse.json({ error: "Daemon Claudia tidak berjalan. Jalankan: claudia service restart" }, { status: 503 });
  }
}

export const GET = forward;
export const POST = forward;
export const PUT = forward;
export const DELETE = forward;
export const PATCH = forward;
export const dynamic = "force-dynamic";
