/**
 * Klien SSE `GET /api/d/events` (proxy web → daemon; token tidak pernah sampai ke browser).
 * Reconnect eksponensial 1 s → 30 s, watchdog heartbeat 45 s, dan muat ulang `/api/d/galaxy`
 * setiap kali (kembali) tersambung. Lihat `docs/05-galaksi-teknis.md` bagian "SSE: ketahanan".
 */
import { GALAXY_EVENT_TYPES, type GalaxyEvent } from "./reducer";
import type { GalaxyStore } from "./store";

export const EVENTS_URL = "/api/d/events";
export const BACKOFF_MIN_MS = 1_000;
export const BACKOFF_MAX_MS = 30_000;
export const HEARTBEAT_TIMEOUT_MS = 45_000;

/** Bagian `EventSource` yang dipakai; bisa diganti di tes. */
export interface EventSourceLike {
  onopen: ((ev: Event) => unknown) | null;
  onerror: ((ev: Event) => unknown) | null;
  addEventListener(type: string, listener: (ev: MessageEvent) => void): void;
  close(): void;
}

type Timer = ReturnType<typeof setTimeout>;

export interface SseDeps {
  url?: string;
  createEventSource?: (url: string) => EventSourceLike;
  setTimeout?: (fn: () => void, ms: number) => Timer;
  clearTimeout?: (t: Timer) => void;
}

/** Jeda sebelum percobaan ke-`attempt` (0 = percobaan pertama setelah putus): 1, 2, 4, 8, 16, 30, 30 … detik. */
export function backoffDelay(attempt: number): number {
  return Math.min(BACKOFF_MIN_MS * 2 ** Math.max(0, attempt), BACKOFF_MAX_MS);
}

/**
 * Mulai mendengarkan event daemon dan salurkan ke store. Mengembalikan fungsi untuk berhenti
 * (menutup sambungan dan semua timer).
 */
export function connectEvents(store: GalaxyStore, deps: SseDeps = {}): () => void {
  const url = deps.url ?? EVENTS_URL;
  const createEs = deps.createEventSource ?? ((u: string) => new EventSource(u));
  const setT = deps.setTimeout ?? ((fn, ms) => setTimeout(fn, ms));
  const clearT = deps.clearTimeout ?? ((t) => clearTimeout(t));

  let es: EventSourceLike | null = null;
  let reconnectTimer: Timer | null = null;
  let watchdog: Timer | null = null;
  let attempt = 0;
  let stopped = false;

  const state = () => store.getState();

  const clearWatchdog = () => {
    if (watchdog !== null) clearT(watchdog);
    watchdog = null;
  };

  const armWatchdog = () => {
    clearWatchdog();
    watchdog = setT(() => {
      watchdog = null;
      drop();
    }, HEARTBEAT_TIMEOUT_MS);
  };

  const closeEs = () => {
    if (!es) return;
    es.onopen = null;
    es.onerror = null;
    es.close();
    es = null;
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

  /** Sambungan gagal atau sunyi: tandai putus, tutup, coba lagi dengan jeda yang makin panjang. */
  function drop() {
    if (stopped) return;
    closeEs();
    clearWatchdog();
    state().setConnection("terputus");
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
      state().setConnection("tersambung");
      state().heartbeat();
      armWatchdog();
      void state().refreshGalaxy();
    };
    // EventSource bawaan juga mencoba ulang sendiri; kita tutup dan atur jedanya sendiri.
    source.onerror = () => drop();
    for (const type of GALAXY_EVENT_TYPES) {
      source.addEventListener(type, (ev) => {
        if (es !== source) return;
        let data: unknown;
        try {
          data = ev.data ? JSON.parse(String(ev.data)) : {};
        } catch {
          return;
        }
        // Setiap event (bukan hanya heartbeat) membuktikan sambungan hidup.
        armWatchdog();
        state().ingest({ type, data } as GalaxyEvent);
      });
    }
  }

  state().setConnection("menyambung");
  void state().refreshGalaxy();
  open();

  return () => {
    stopped = true;
    closeEs();
    clearWatchdog();
    if (reconnectTimer !== null) clearT(reconnectTimer);
    reconnectTimer = null;
  };
}
