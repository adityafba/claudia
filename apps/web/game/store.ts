/**
 * Store zustand `useGalaxy`: snapshot galaksi, status sambungan, langkah run, transmisi, dan preferensi.
 * Diisi dari `GET /api/d/galaxy` lalu diperbarui event SSE (`game/sse.ts`). Lihat `docs/05-galaksi-teknis.md`.
 */
import { create } from "zustand";
import { createStore, type StateCreator, type StoreApi } from "zustand/vanilla";
import { api } from "../lib/client";
import { applyEvent, describeEvent, type GalaxyEvent, type TransmissionDraft, type TransmissionKind } from "./reducer";
import type { Galaxy } from "./types";

export { applyEvent, describeEvent } from "./reducer";
export type { GalaxyEvent, TransmissionKind } from "./reducer";

/** `motion.transmissionLifeMs` di `docs/design-tokens.json` (dicek oleh tes agar tidak menyimpang). */
export const TRANSMISSION_LIFE_MS = 8000;
export const MAX_TRANSMISSIONS = 3;
export const MAX_STEPS_PER_RUN = 50;
/** Batas jumlah run yang langkahnya disimpan; run tertua dibuang lebih dulu. */
export const MAX_RUNS_WITH_STEPS = 20;
export const PREFS_KEY = "claudia.prefs";

export type Connection = "menyambung" | "tersambung" | "terputus";

export interface RunStep {
  kind: string;
  text: string;
  /** Waktu diterima (epoch ms). */
  at: number;
}

export interface Transmission {
  id: string;
  text: string;
  kind: TransmissionKind;
  pinned: boolean;
  createdAt: number;
}

export interface Prefs {
  reducedMotion: boolean;
  sound: boolean;
  /** Tingkat suara 0..1; amplitudo sebenarnya dibatasi oleh penjadwal. */
  volume: number;
  listView: boolean;
}

export interface GalaxyState {
  galaxy: Galaxy | null;
  /** Pesan galat terakhir saat memuat galaksi (Bahasa Indonesia), atau null. */
  galaxyError: string | null;
  connection: Connection;
  lastHeartbeatAt: number | null;
  /** Langkah terbaru per run (maks 50 per run). */
  steps: Record<number, RunStep[]>;
  /** Transmisi yang tampil, terlama di depan (maks 3). */
  transmissions: Transmission[];
  prefs: Prefs;
  /** True selama momen keputusan (L4) terbuka: peta/adegan wajib menghentikan semua gerak dan meredup. */
  decisionOpen: boolean;

  setDecisionOpen(open: boolean): void;
  setGalaxy(galaxy: Galaxy): void;
  refreshGalaxy(): Promise<void>;
  setConnection(connection: Connection): void;
  heartbeat(at?: number): void;
  /** Terapkan event SSE: snapshot, langkah run, dan transmisi. */
  ingest(event: GalaxyEvent): void;
  transmit(draft: TransmissionDraft): string;
  pinTransmission(id: string, pinned?: boolean): void;
  dismissTransmission(id: string): void;
  setPref<K extends keyof Prefs>(key: K, value: Prefs[K]): void;
  /** Baca preferensi dari localStorage / `prefers-reduced-motion`. Dipanggil sekali di klien setelah mount. */
  loadPrefs(): void;
}

type Timer = ReturnType<typeof setTimeout>;

export interface StoreDeps {
  fetchGalaxy?: () => Promise<Galaxy>;
  setTimeout?: (fn: () => void, ms: number) => Timer;
  clearTimeout?: (t: Timer) => void;
  now?: () => number;
  storage?: Pick<Storage, "getItem" | "setItem"> | null;
  prefersReducedMotion?: () => boolean;
  transmissionLifeMs?: number;
}

const DEFAULT_PREFS: Prefs = { reducedMotion: false, sound: false, volume: 0.35, listView: false };

function browserStorage(): Pick<Storage, "getItem" | "setItem"> | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

function browserPrefersReducedMotion(): boolean {
  try {
    return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

/** Lama transmisi dari token CSS `--motion-transmission-life-ms` bila tersedia. */
function tokenTransmissionLifeMs(): number {
  try {
    if (typeof window === "undefined") return TRANSMISSION_LIFE_MS;
    const raw = getComputedStyle(document.documentElement).getPropertyValue("--motion-transmission-life-ms");
    const ms = Number.parseFloat(raw);
    return Number.isFinite(ms) && ms > 0 ? ms : TRANSMISSION_LIFE_MS;
  } catch {
    return TRANSMISSION_LIFE_MS;
  }
}

function initializer(deps: StoreDeps = {}): StateCreator<GalaxyState> {
  const fetchGalaxy = deps.fetchGalaxy ?? (() => api<Galaxy>("GET", "/galaxy"));
  const setT = deps.setTimeout ?? ((fn, ms) => setTimeout(fn, ms));
  const clearT = deps.clearTimeout ?? ((t) => clearTimeout(t));
  const now = deps.now ?? (() => Date.now());
  const storage = () => (deps.storage !== undefined ? deps.storage : browserStorage());
  const prefersReduced = deps.prefersReducedMotion ?? browserPrefersReducedMotion;
  const lifeMs = () => deps.transmissionLifeMs ?? tokenTransmissionLifeMs();

  const expiry = new Map<string, Timer>();
  /** runId → jobId, untuk run yang sudah keluar dari `activeRuns` (mis. menunggu keputusan). */
  const runJobs = new Map<number, string | null>();
  const runTitles = new Map<number, string>();
  /** personaId\0jobId → ISO waktu kejadian webhook terakhir pada sesi ini (dipertahankan saat refresh galaxy). */
  const lastEvents = new Map<string, string>();
  let seq = 0;
  let inflight: Promise<void> | null = null;

  return (set, get) => {
    const rememberRuns = (g: Galaxy) => {
      for (const r of g.activeRuns) {
        runJobs.set(r.id, r.jobId ?? null);
        if (r.title) runTitles.set(r.id, r.title);
      }
      while (runJobs.size > 200) runJobs.delete(runJobs.keys().next().value as number);
      while (runTitles.size > 200) runTitles.delete(runTitles.keys().next().value as number);
    };

    const mergeLastEvents = (g: Galaxy): Galaxy => {
      if (lastEvents.size === 0) return g;
      let changed = false;
      const personas = g.personas.map((p) => {
        let pChanged = false;
        const jobs = p.jobs.map((j) => {
          const remembered = lastEvents.get(`${p.id}\u0000${j.id}`);
          if (remembered && !j.lastEventAt) {
            pChanged = true;
            return { ...j, lastEventAt: remembered };
          }
          return j;
        });
        if (!pChanged) return p;
        changed = true;
        return { ...p, jobs };
      });
      return changed ? { ...g, personas } : g;
    };

    const armExpiry = (id: string) => {
      const old = expiry.get(id);
      if (old !== undefined) clearT(old);
      expiry.set(
        id,
        setT(() => {
          expiry.delete(id);
          const t = get().transmissions.find((x) => x.id === id);
          if (t && !t.pinned) get().dismissTransmission(id);
        }, lifeMs()),
      );
    };

    const savePrefs = (prefs: Prefs) => {
      try {
        storage()?.setItem(PREFS_KEY, JSON.stringify(prefs));
      } catch {
        // localStorage penuh atau diblokir: preferensi hanya berlaku sampai halaman ditutup.
      }
    };

    return {
      galaxy: null,
      galaxyError: null,
      connection: "menyambung",
      lastHeartbeatAt: null,
      steps: {},
      transmissions: [],
      prefs: { ...DEFAULT_PREFS },
      decisionOpen: false,

      setDecisionOpen(open) {
        if (get().decisionOpen !== open) set({ decisionOpen: open });
      },

      setGalaxy(galaxy) {
        rememberRuns(galaxy);
        set({ galaxy: mergeLastEvents(galaxy), galaxyError: null });
      },

      refreshGalaxy() {
        if (inflight) return inflight;
        inflight = fetchGalaxy()
          .then((g) => get().setGalaxy(g))
          .catch((e: unknown) => {
            set({ galaxyError: e instanceof Error && e.message ? e.message : "Peta belum bisa dimuat." });
          })
          .finally(() => {
            inflight = null;
          });
        return inflight;
      },

      setConnection(connection) {
        if (get().connection !== connection) set({ connection });
      },

      heartbeat(at) {
        set({ lastHeartbeatAt: at ?? now() });
      },

      ingest(event) {
        const ctx = {
          now: new Date(now()).toISOString(),
          jobIdForRun: (id: number) => runJobs.get(id),
          titleForRun: (id: number) => runTitles.get(id),
        };
        const before = get().galaxy;
        const draft = describeEvent(before, event, ctx);

        if (event.type === "run.started") {
          runJobs.set(event.data.id, event.data.jobId ?? null);
          if (event.data.title) runTitles.set(event.data.id, event.data.title);
          while (runTitles.size > 200) runTitles.delete(runTitles.keys().next().value as number);
          if (event.data.source === "event" && event.data.jobId) {
            lastEvents.set(`${event.data.personaId}\u0000${event.data.jobId}`, ctx.now);
          }
        }

        const patch: Partial<GalaxyState> = {};
        const galaxy = applyEvent(before, event, ctx);
        if (galaxy !== before) patch.galaxy = galaxy;

        if (event.type === "heartbeat") patch.lastHeartbeatAt = now();

        if (event.type === "run.step") {
          const { id, kind, text } = event.data;
          const steps = { ...get().steps };
          steps[id] = [...(steps[id] ?? []), { kind, text, at: now() }].slice(-MAX_STEPS_PER_RUN);
          const ids = Object.keys(steps);
          // Objek berkunci angka diurutkan menaik: buang run dengan id terkecil (tertua).
          for (const old of ids.slice(0, Math.max(0, ids.length - MAX_RUNS_WITH_STEPS))) delete steps[Number(old)];
          patch.steps = steps;
        }

        if (Object.keys(patch).length) set(patch);
        if (draft) get().transmit(draft);
      },

      transmit(draft) {
        const id = `t${now()}-${++seq}`;
        const t: Transmission = { id, text: draft.text, kind: draft.kind, pinned: false, createdAt: now() };
        let list = [...get().transmissions, t];
        while (list.length > MAX_TRANSMISSIONS) {
          // Buang transmisi terlama yang tidak disematkan; bila semua disematkan, buang yang terlama.
          const idx = list.findIndex((x) => !x.pinned);
          const drop = list[idx >= 0 && idx < list.length - 1 ? idx : 0]!;
          const timer = expiry.get(drop.id);
          if (timer !== undefined) clearT(timer);
          expiry.delete(drop.id);
          list = list.filter((x) => x !== drop);
        }
        set({ transmissions: list });
        armExpiry(id);
        return id;
      },

      pinTransmission(id, pinned) {
        const t = get().transmissions.find((x) => x.id === id);
        if (!t) return;
        const next = pinned ?? !t.pinned;
        set({ transmissions: get().transmissions.map((x) => (x.id === id ? { ...x, pinned: next } : x)) });
        if (next) {
          const timer = expiry.get(id);
          if (timer !== undefined) clearT(timer);
          expiry.delete(id);
        } else {
          armExpiry(id);
        }
      },

      dismissTransmission(id) {
        const timer = expiry.get(id);
        if (timer !== undefined) clearT(timer);
        expiry.delete(id);
        if (get().transmissions.some((x) => x.id === id)) {
          set({ transmissions: get().transmissions.filter((x) => x.id !== id) });
        }
      },

      setPref(key, value) {
        const prefs = { ...get().prefs, [key]: value };
        set({ prefs });
        savePrefs(prefs);
      },

      loadPrefs() {
        let stored: Partial<Prefs> = {};
        try {
          const raw = storage()?.getItem(PREFS_KEY);
          if (raw) stored = JSON.parse(raw) as Partial<Prefs>;
        } catch {
          stored = {};
        }
        const pick = (k: "reducedMotion" | "sound" | "listView", fallback: boolean) => (typeof stored[k] === "boolean" ? stored[k] : fallback);
        set({
          prefs: {
            reducedMotion: pick("reducedMotion", prefersReduced()),
            sound: pick("sound", DEFAULT_PREFS.sound),
            volume: typeof stored.volume === "number" && Number.isFinite(stored.volume) ? Math.min(1, Math.max(0, stored.volume)) : DEFAULT_PREFS.volume,
            listView: pick("listView", DEFAULT_PREFS.listView),
          },
        });
      },
    };
  };
}

export type GalaxyStore = StoreApi<GalaxyState>;

/** Store terpisah (untuk tes atau penggunaan tanpa React). */
export function createGalaxyStore(deps?: StoreDeps): GalaxyStore {
  return createStore<GalaxyState>()(initializer(deps));
}

/** Store tunggal aplikasi. `useGalaxy(selector)` di komponen; `useGalaxy.getState()` di luar React. */
export const useGalaxy = create<GalaxyState>()(initializer());

/** Transmisi yang tampil (sudah dibatasi 3 oleh store). */
export const selectTransmissions = (s: GalaxyState) => s.transmissions;
