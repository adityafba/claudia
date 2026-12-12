import { EventEmitter } from "node:events";
import { logger } from "./log.js";

export type StepKind = "teks" | "tool" | "hasil" | "error" | "sistem";

/** Semua event yang dipancarkan core untuk UI (SSE `GET /api/events`). Lihat docs/02-api.md. */
export type ClaudiaEvent =
  | { type: "run.started"; data: { id: number; personaId: string; jobId: string | null; stationIds: string[]; source: string; phase: string; title: string } }
  | { type: "run.step"; data: { id: number; kind: StepKind; text: string } }
  | { type: "run.finished"; data: { id: number; status: string; personaId: string } }
  | { type: "approval.created"; data: { id: number; personaId: string; action: string; expiresAt: string } }
  | { type: "approval.decided"; data: { id: number; status: string } }
  | { type: "profile.session"; data: { id: string; status: string } }
  | { type: "channel.whatsapp"; data: { status: string } }
  | { type: "worker.paused"; data: { reason?: string } }
  | { type: "worker.resumed"; data: { reason?: string } };

export type ClaudiaEventType = ClaudiaEvent["type"];
export type ClaudiaListener = (ev: ClaudiaEvent) => void;

class ClaudiaBus {
  private ee = new EventEmitter();

  constructor() {
    // Setiap koneksi SSE menambah satu listener; jangan peringatkan "memory leak" palsu.
    this.ee.setMaxListeners(0);
  }

  /** Pancarkan event. Listener yang gagal dicatat dan tidak pernah mengganggu core. */
  emit(ev: ClaudiaEvent): void {
    for (const l of this.ee.listeners("event") as ClaudiaListener[]) {
      try {
        l(ev);
      } catch (e) {
        logger().warn({ err: (e as Error).message, type: ev.type }, "listener event gagal");
      }
    }
  }

  /** Daftarkan listener; kembalikan fungsi untuk melepasnya. */
  on(listener: ClaudiaListener): () => void {
    this.ee.on("event", listener);
    return () => this.ee.off("event", listener);
  }

  listenerCount(): number {
    return this.ee.listenerCount("event");
  }
}

export const events = new ClaudiaBus();

/**
 * Pembatas `run.step`: paling banyak satu event per `intervalMs` per run. Langkah yang tertahan
 * disimpan (hanya yang terbaru) dan dikirim di akhir jendela, atau dibuang saat `stop()`.
 */
export function stepThrottle(runId: number, intervalMs = 1000) {
  let last = 0;
  let pending: { kind: StepKind; text: string } | undefined;
  let timer: NodeJS.Timeout | undefined;
  const flush = () => {
    timer = undefined;
    if (!pending) return;
    last = Date.now();
    const s = pending;
    pending = undefined;
    events.emit({ type: "run.step", data: { id: runId, ...s } });
  };
  return {
    push(step: { kind: StepKind; text: string }): void {
      pending = { kind: step.kind, text: step.text.slice(0, 600) };
      const wait = last + intervalMs - Date.now();
      if (wait <= 0 && !timer) flush();
      else if (!timer) timer = setTimeout(flush, Math.max(0, wait));
    },
    stop(): void {
      if (timer) clearTimeout(timer);
      timer = undefined;
      pending = undefined;
    },
  };
}
