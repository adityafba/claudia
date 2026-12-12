/**
 * Klien SSE untuk satu run (`GET /api/d/runs/:id/stream`).
 * Mengikuti pola ketahanan `game/sse.ts`: backoff eksponensial, watchdog heartbeat,
 * dan berhenti otomatis begitu event `finished` diterima.
 */
import { backoffDelay, HEARTBEAT_TIMEOUT_MS, type EventSourceLike } from "../sse";
import type { RunStepDto } from "./types";

export type RunStreamState = "menyambung" | "langsung" | "terputus" | "selesai";

export interface RunStreamHandlers {
  onState?: (state: RunStreamState) => void;
  onReset?: () => void;
  onStep: (step: RunStepDto) => void;
  onStarted?: (data: { id?: number; personaId?: string }) => void;
  onFinished: (data: { id?: number; status?: string; personaId?: string }) => void;
  onHeartbeat?: (now: string) => void;
}

type Timer = ReturnType<typeof setTimeout>;

export interface RunStreamDeps {
  createEventSource?: (url: string) => EventSourceLike;
  setTimeout?: (fn: () => void, ms: number) => Timer;
  clearTimeout?: (t: Timer) => void;
}

export function connectRunStream(
  runId: number,
  handlers: RunStreamHandlers,
  deps: RunStreamDeps = {},
): () => void {
  const url = `/api/d/runs/${runId}/stream`;
  const createEs = deps.createEventSource ?? ((u: string) => new EventSource(u));
  const setT = deps.setTimeout ?? ((fn, ms) => setTimeout(fn, ms));
  const clearT = deps.clearTimeout ?? ((t) => clearTimeout(t));

  let es: EventSourceLike | null = null;
  let reconnectTimer: Timer | null = null;
  let watchdog: Timer | null = null;
  let attempt = 0;
  let stopped = false;

  const clearWatchdog = () => {
    if (watchdog !== null) clearT(watchdog);
    watchdog = null;
  };

  const closeEs = () => {
    if (!es) return;
    es.onopen = null;
    es.onerror = null;
    es.close();
    es = null;
  };

  const stopAll = () => {
    stopped = true;
    closeEs();
    clearWatchdog();
    if (reconnectTimer !== null) clearT(reconnectTimer);
    reconnectTimer = null;
  };

  const armWatchdog = () => {
    clearWatchdog();
    watchdog = setT(() => {
      watchdog = null;
      drop();
    }, HEARTBEAT_TIMEOUT_MS);
  };

  const scheduleReconnect = () => {
    if (stopped || reconnectTimer !== null) return;
    const delay = backoffDelay(attempt);
    attempt += 1;
    reconnectTimer = setT(() => {
      reconnectTimer = null;
      open();
    }, delay);
  };

  function drop() {
    if (stopped) return;
    closeEs();
    clearWatchdog();
    handlers.onState?.("terputus");
    scheduleReconnect();
  }

  function open() {
    if (stopped) return;
    let source: EventSourceLike;
    try {
      source = createEs(url);
    } catch {
      drop();
      return;
    }
    es = source;
    source.onopen = () => {
      attempt = 0;
      handlers.onReset?.();
      handlers.onState?.("langsung");
      armWatchdog();
    };
    source.onerror = () => drop();

    source.addEventListener("step", (ev) => {
      if (es !== source || stopped) return;
      armWatchdog();
      try {
        const step = JSON.parse(String(ev.data)) as RunStepDto;
        if (step && typeof step.kind === "string" && typeof step.text === "string") {
          handlers.onStep(step);
        }
      } catch {
        // Lewati payload rusak.
      }
    });

    source.addEventListener("started", (ev) => {
      if (es !== source || stopped) return;
      armWatchdog();
      try {
        const data = ev.data ? (JSON.parse(String(ev.data)) as { id?: number; personaId?: string }) : {};
        handlers.onStarted?.(data);
      } catch {
        handlers.onStarted?.({});
      }
    });

    source.addEventListener("heartbeat", (ev) => {
      if (es !== source || stopped) return;
      armWatchdog();
      try {
        const data = ev.data ? (JSON.parse(String(ev.data)) as { now?: string }) : {};
        handlers.onHeartbeat?.(data.now ?? new Date().toISOString());
      } catch {
        handlers.onHeartbeat?.(new Date().toISOString());
      }
    });

    source.addEventListener("finished", (ev) => {
      if (es !== source || stopped) return;
      let data: { id?: number; status?: string; personaId?: string } = {};
      try {
        data = ev.data ? (JSON.parse(String(ev.data)) as { id?: number; status?: string; personaId?: string }) : {};
      } catch {
        data = {};
      }
      stopAll();
      handlers.onState?.("selesai");
      handlers.onFinished(data);
    });
  }

  handlers.onState?.("menyambung");
  open();

  return stopAll;
}
