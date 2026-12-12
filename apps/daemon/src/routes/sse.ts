import fs from "node:fs";
import path from "node:path";
import { events, getRun, logger, paths, stepsFromLog, TERMINAL } from "@claudia/core";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Ctx } from "../context.js";

export interface SseOptions {
  heartbeatMs?: number;
  pollMs?: number;
}

export function registerSse(app: FastifyInstance, ctx: Ctx, options: SseOptions = {}): void {
  const connections = new Set<() => void>();
  // Respons yang diambil alih harus ditutup sebelum Fastify menunggu koneksi selesai.
  app.addHook("preClose", async () => {
    for (const close of connections) close();
  });

  function connect(req: FastifyRequest, reply: FastifyReply) {
    reply.hijack();
    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    let closed = false;
    const disposers: (() => void)[] = [];
    const close = () => {
      if (closed) return;
      closed = true;
      for (const dispose of disposers) dispose();
      connections.delete(close);
      req.raw.off("close", close);
      reply.raw.off("close", close);
      reply.raw.off("error", close);
      reply.raw.end();
    };
    const send = (event: string, data: unknown) => {
      if (!closed) reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    connections.add(close);
    req.raw.on("close", close);
    reply.raw.on("close", close);
    reply.raw.on("error", close);
    const heartbeat = () => send("heartbeat", { now: new Date().toISOString() });
    const timer = setInterval(heartbeat, options.heartbeatMs ?? 15_000);
    timer.unref();
    disposers.push(() => clearInterval(timer));
    heartbeat();
    return { send, close, dispose: (fn: () => void) => disposers.push(fn) };
  }

  app.get("/api/events", (req, reply) => {
    const stream = connect(req, reply);
    stream.dispose(events.on((event) => stream.send(event.type, event.data)));
  });

  app.get<{ Params: { id: string } }>("/api/runs/:id/stream", (req, reply) => {
    const id = Number(req.params.id);
    const run = Number.isSafeInteger(id) ? getRun(ctx.db, id) : undefined;
    if (!run) return reply.status(404).send({ error: "Run tidak ditemukan." });
    const stream = connect(req, reply);
    let logPath = "";
    let offset = 0;
    let pending = Buffer.alloc(0);
    let identity = "";

    const tail = (final = false) => {
      const current = getRun(ctx.db, id)!;
      // Core menyimpan log_path setelah proses selesai; sebelumnya pakai lokasi baku.
      const target = current.log_path ?? path.join(paths().runs, `${id}.jsonl`);
      let fd: number;
      try {
        fd = fs.openSync(target, "r");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
        throw error;
      }
      try {
        const stat = fs.fstatSync(fd);
        const nextIdentity = `${stat.dev}:${stat.ino}`;
        if (target !== logPath || nextIdentity !== identity || stat.size < offset) {
          logPath = target;
          identity = nextIdentity;
          offset = 0;
          pending = Buffer.alloc(0);
        }
        const chunk = Buffer.alloc(64 * 1024);
        while (offset < stat.size) {
          const read = fs.readSync(fd, chunk, 0, Math.min(chunk.length, stat.size - offset), offset);
          if (!read) break;
          offset += read;
          const content = Buffer.concat([pending, chunk.subarray(0, read)]);
          const end = content.lastIndexOf(10);
          if (end >= 0) {
            for (const step of stepsFromLog(content.subarray(0, end).toString("utf8"))) stream.send("step", step);
          }
          pending = Buffer.from(content.subarray(end + 1));
        }
        if (final && pending.length) {
          for (const step of stepsFromLog(pending.toString("utf8"))) stream.send("step", step);
          pending = Buffer.alloc(0);
        }
      } finally {
        fs.closeSync(fd);
      }
    };
    const readLog = (final = false) => {
      try {
        tail(final);
      } catch (error) {
        logger().warn({ err: String(error), run: id }, "Log run gagal dibaca");
        stream.close();
      }
    };
    stream.dispose(events.on((event) => {
      if (!event.type.startsWith("run.") || !("id" in event.data) || event.data.id !== id) return;
      if (event.type === "run.finished") {
        readLog(true);
        stream.send("finished", event.data);
        stream.close();
      } else if (event.type === "run.started") {
        stream.send("started", event.data);
      } else if (event.type === "run.step") {
        readLog();
      }
      // run.step memicu pembacaan log lengkap, bukan menambah salinan langkah yang sama.
      // Poll berikutnya mengambil baris yang masih menunggu buffer penulis log.
    }));
    const timer = setInterval(() => readLog(), options.pollMs ?? 500);
    timer.unref();
    stream.dispose(() => clearInterval(timer));
    readLog(TERMINAL.has(run.status));
    if (TERMINAL.has(run.status)) {
      stream.send("finished", { id, status: run.status, personaId: run.persona_id });
      stream.close();
    }
  });
}
