/**
 * Pemetaan murni data galaksi → posisi dan properti visual (`docs/05-galaksi-teknis.md`).
 * Tidak boleh mengimpor React/Three.js dan tidak boleh memanggil `Date.now()`.
 */

import type {
  ClassColorKey,
  Galaxy,
  GalaxyJob,
  RunPhase,
  StationSession,
} from "./types";

const TWO_PI = Math.PI * 2;

export const PLANET_ORBIT_RADIUS_DESKTOP = 14;
export const PLANET_ORBIT_RADIUS_MOBILE = 9;
export const STATION_ORBIT_RADIUS = 24;
export const BEACON_CENTER_RADIUS = 2.4;
export const MANUAL_SATELLITE_ANGLE = -Math.PI / 2;
export const EVENT_SATELLITE_ANGLE = Math.PI / 2;
export const COMET_PROGRESS_CAP = 0.95;
export const DEFAULT_MEDIAN_DURATION_MS = 60_000;
export const APPROVAL_PULSE_MS = 1800;

/** Warna kelas persona dari `docs/design-tokens.json` (`color.class`). */
export const CLASS_COLORS: Readonly<Record<ClassColorKey, string>> = {
  dosen: "#7c9cff",
  bisnis: "#f2a65a",
  developer: "#3ed6c4",
  umum: "#c084fc",
};

export type Vec3 = readonly [number, number, number];

export interface LayoutOptions {
  now: Date | number;
  mobile?: boolean;
}

export interface SatelliteLayout {
  id: string;
  personaId: string;
  title: string;
  enabled: boolean;
  manual: boolean;
  antenna: boolean;
  cron: string | null;
  label: string;
  lastStatus: string | null;
  lastEventAt: string | null;
  failed: boolean;
  orbitIndex: number;
  orbitRadius: number;
  angle: number;
  position: Vec3;
}

export interface PlanetLayout {
  id: string;
  name: string;
  rolePack: string;
  colorKey: ClassColorKey;
  color: string;
  ok: boolean;
  error?: string;
  index: number;
  angle: number;
  orbitRadius: number;
  radius: number;
  position: Vec3;
  activeJobCount: number;
  knowledgeCount: number;
  agentCount: number;
  satellites: SatelliteLayout[];
}

export interface StationLayout {
  id: string;
  label: string;
  session: StationSession;
  expired: boolean;
  foggy: boolean;
  personaIds: string[];
  angle: number;
  orbitRadius: number;
  position: Vec3;
}

export interface CometLayout {
  id: number;
  personaId: string;
  jobId: string | null;
  agent: string | null;
  phase: RunPhase;
  stationIds: string[];
  targetStationId: string | null;
  startedAt: string;
  progress: number;
  from: Vec3;
  control: Vec3;
  to: Vec3;
  position: Vec3;
}

export interface BeaconLayout {
  id: number;
  personaId: string;
  action: string;
  expiresAt: string;
  from: Vec3;
  to: Vec3;
  position: Vec3;
  progress: number;
  pulsing: boolean;
  pulseMs: number;
}

export interface GalaxyLayout {
  nowMs: number;
  mobile: boolean;
  planetOrbitRadius: number;
  stationOrbitRadius: number;
  planets: PlanetLayout[];
  satellites: SatelliteLayout[];
  stations: StationLayout[];
  comets: CometLayout[];
  beacons: BeaconLayout[];
}

function cleanZero(value: number): number {
  return value === 0 ? 0 : value;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function toMs(input: Date | number | string | null | undefined): number {
  if (input == null) return Number.NaN;
  if (typeof input === "number") return Number.isFinite(input) ? input : Number.NaN;
  if (input instanceof Date) {
    const t = input.getTime();
    return Number.isFinite(t) ? t : Number.NaN;
  }
  if (typeof input === "string") {
    if (input.trim() === "") return Number.NaN;
    const t = Date.parse(input);
    return Number.isFinite(t) ? t : Number.NaN;
  }
  return Number.NaN;
}

/** Hash FNV-1a 32-bit deterministik untuk string id. */
function fnv1a32(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** Mengembalikan kunci warna kelas yang valid (fallback ke `"umum"`). */
export function resolveColorKey(rolePack: string): ClassColorKey {
  if (rolePack in CLASS_COLORS) {
    return rolePack as ClassColorKey;
  }
  return "umum";
}

/**
 * Offset sudut stabil berdasarkan hash `id` pada rentang `[0, 2π / n)`.
 * Mengembalikan `0` bila `n <= 0` atau tidak hingga.
 */
export function hashOffset(id: string, n: number): number {
  if (!Number.isFinite(n) || n <= 0) return 0;
  const unit = fnv1a32(id) / 0x1_0000_0000; // [0, 1)
  return unit * (TWO_PI / n);
}

/**
 * Sudut planet ke-`i` dari `n` persona:
 * `θᵢ = 2π·i/n + hashOffset(id, n)`
 */
export function planetAngle(i: number, n: number, id: string): number {
  if (!Number.isFinite(n) || n <= 0) return 0;
  const safeIndex = Number.isFinite(i) ? i : 0;
  return (TWO_PI * safeIndex) / n + hashOffset(id, n);
}

/**
 * Posisi planet pada bidang XZ (`y = 0`) dengan radius `R = 14` (desktop) atau `R = 9` (HP).
 */
export function planetPosition(
  i: number,
  n: number,
  id: string,
  mobile = false,
): Vec3 {
  const radius = mobile ? PLANET_ORBIT_RADIUS_MOBILE : PLANET_ORBIT_RADIUS_DESKTOP;
  const angle = planetAngle(i, n, id);
  return [
    cleanZero(radius * Math.cos(angle)),
    0,
    cleanZero(radius * Math.sin(angle)),
  ];
}

/**
 * Ukuran (radius) planet berdasarkan jumlah job aktif:
 * `r = 0.9 + 0.12 · min(activeJobs, 8)`
 */
export function planetRadius(activeJobs: number): number {
  const safeCount = Number.isFinite(activeJobs) ? Math.max(0, activeJobs) : 0;
  return 0.9 + 0.12 * Math.min(safeCount, 8);
}

function isEventJob(job: Pick<GalaxyJob, "trigger">): boolean {
  return job.trigger === "event";
}

function isManualJob(job: Pick<GalaxyJob, "trigger" | "cron" | "nextAt">): boolean {
  if (isEventJob(job)) return false;
  const hasCron = typeof job.cron === "string" && job.cron.trim().length > 0;
  const hasNextAt = typeof job.nextAt === "string" && job.nextAt.trim().length > 0;
  return !hasCron || !hasNextAt;
}

/**
 * Sudut satelit terhadap planetnya:
 * - Job pemicu kejadian (`trigger: "event"`): tetap `+π/2` (dermaga antena terpisah).
 * - Job manual (tanpa `cron` atau tanpa `nextAt`): tetap `-π/2` (di dermaga).
 * - Job terjadwal: `2π · clamp((now - prevAt) / (nextAt - prevAt), 0, 1)`.
 * - Menjaga tanggal tidak valid atau `nextAt <= prevAt` agar tidak pernah menghasilkan `NaN`.
 */
export function satelliteAngle(
  job: Pick<GalaxyJob, "trigger" | "cron" | "prevAt" | "nextAt">,
  now: Date | number,
): number {
  if (isEventJob(job)) return EVENT_SATELLITE_ANGLE;
  if (isManualJob(job)) return MANUAL_SATELLITE_ANGLE;

  const nowMs = toMs(now);
  const prevMs = toMs(job.prevAt);
  const nextMs = toMs(job.nextAt);

  if (
    !Number.isFinite(nowMs) ||
    !Number.isFinite(prevMs) ||
    !Number.isFinite(nextMs) ||
    nextMs <= prevMs
  ) {
    return MANUAL_SATELLITE_ANGLE;
  }

  const ratio = clamp((nowMs - prevMs) / (nextMs - prevMs), 0, 1);
  return TWO_PI * ratio;
}

/**
 * Radius orbit satelit ke-`k` mengelilingi planetnya:
 * `r + 1.2 + 0.35 · k`
 */
export function satelliteOrbitRadius(planetR: number, k: number): number {
  const safeR = Number.isFinite(planetR) && planetR > 0 ? planetR : 0.9;
  const safeK = Number.isFinite(k) && k >= 0 ? k : 0;
  return safeR + 1.2 + 0.35 * safeK;
}

/**
 * Rata-rata melingkar (circular mean) dari kumpulan sudut dalam radian
 * menggunakan `atan2(Σ sin, Σ cos)` sehingga 350° dan 10° menghasilkan 0°.
 */
export function circularMeanAngle(
  angles: readonly number[],
  fallbackAngle = 0,
): number {
  const valid = angles.filter((a) => Number.isFinite(a));
  if (valid.length === 0) {
    return Number.isFinite(fallbackAngle) ? fallbackAngle : 0;
  }

  let sumSin = 0;
  let sumCos = 0;
  for (const angle of valid) {
    sumSin += Math.sin(angle);
    sumCos += Math.cos(angle);
  }

  // Bila vektor saling meniadakan (mis. 0 dan π), pilih sudut tegak lurus secara deterministik.
  if (Math.hypot(sumSin, sumCos) < 1e-9) {
    return cleanZero(Math.atan2(Math.sin(valid[0] + Math.PI / 2), Math.cos(valid[0] + Math.PI / 2)));
  }

  return cleanZero(Math.atan2(sumSin, sumCos));
}

/**
 * Posisi stasiun pada lingkar luar (`R_out = 24`, bidang XZ `y = 0`)
 * dengan sudut = rata-rata melingkar sudut planet-planet pemakainya.
 */
export function stationPosition(
  planetAngles: readonly number[],
  orbitRadius = STATION_ORBIT_RADIUS,
  fallbackAngle = 0,
): Vec3 {
  const r = Number.isFinite(orbitRadius) && orbitRadius > 0 ? orbitRadius : STATION_ORBIT_RADIUS;
  const angle = circularMeanAngle(planetAngles, fallbackAngle);
  return [
    cleanZero(r * Math.cos(angle)),
    0,
    cleanZero(r * Math.sin(angle)),
  ];
}

/**
 * Kemajuan komet dari planet menuju tujuan:
 * `min(0.95, max(0, now - startedAt) / medianDurationMs)`.
 * Memakai `DEFAULT_MEDIAN_DURATION_MS` bila `medianDurationMs` tidak ada atau tidak valid.
 */
export function cometProgress(
  startedAt: Date | number | string,
  now: Date | number,
  medianDurationMs?: number | null,
): number {
  const startMs = toMs(startedAt);
  const nowMs = toMs(now);
  if (!Number.isFinite(startMs) || !Number.isFinite(nowMs)) return 0;

  const elapsed = Math.max(0, nowMs - startMs);
  const median =
    typeof medianDurationMs === "number" &&
    Number.isFinite(medianDurationMs) &&
    medianDurationMs > 0
      ? medianDurationMs
      : DEFAULT_MEDIAN_DURATION_MS;

  return Math.min(COMET_PROGRESS_CAP, elapsed / median);
}

function evalQuadraticBezier(from: Vec3, control: Vec3, to: Vec3, t: number): Vec3 {
  const u = 1 - t;
  const uu = u * u;
  const tt = t * t;
  const twoUt = 2 * u * t;
  return [
    cleanZero(uu * from[0] + twoUt * control[0] + tt * to[0]),
    cleanZero(uu * from[1] + twoUt * control[1] + tt * to[1]),
    cleanZero(uu * from[2] + twoUt * control[2] + tt * to[2]),
  ];
}

function lerpVec3(from: Vec3, to: Vec3, t: number): Vec3 {
  return [
    cleanZero(from[0] + (to[0] - from[0]) * t),
    cleanZero(from[1] + (to[1] - from[1]) * t),
    cleanZero(from[2] + (to[2] - from[2]) * t),
  ];
}

const SESSION_SEVERITY: Readonly<Record<StationSession, number>> = {
  expired: 3,
  error: 2,
  unknown: 1,
  active: 0,
};

function mergeStationSession(a: StationSession, b: StationSession): StationSession {
  return SESSION_SEVERITY[b] > SESSION_SEVERITY[a] ? b : a;
}

/**
 * Menghitung deskripsi scene galaksi yang dapat diserialisasi (JSON-safe)
 * untuk dipakai oleh scene Three.js dan tampilan daftar.
 */
export function computeLayout(galaxy: Galaxy, opts: LayoutOptions): GalaxyLayout {
  const mobile = Boolean(opts.mobile);
  const rawNowMs = toMs(opts.now);
  const fallbackNowMs = toMs(galaxy.now);
  const nowMs = Number.isFinite(rawNowMs)
    ? rawNowMs
    : Number.isFinite(fallbackNowMs)
      ? fallbackNowMs
      : 0;

  const planetOrbitRadius = mobile
    ? PLANET_ORBIT_RADIUS_MOBILE
    : PLANET_ORBIT_RADIUS_DESKTOP;

  const personas = galaxy.personas;
  const n = personas.length;

  const planets: PlanetLayout[] = [];
  const satellites: SatelliteLayout[] = [];
  const planetById = new Map<string, PlanetLayout>();
  const jobByKey = new Map<string, GalaxyJob>();

  const stationAcc = new Map<
    string,
    {
      id: string;
      label: string;
      session: StationSession;
      personaIds: string[];
      planetAngles: number[];
    }
  >();

  for (let i = 0; i < n; i++) {
    const persona = personas[i];
    const angle = planetAngle(i, n, persona.id);
    const position = planetPosition(i, n, persona.id, mobile);
    const activeJobCount = persona.jobs.filter((job) => job.enabled).length;
    const radius = planetRadius(activeJobCount);
    const colorKey = resolveColorKey(persona.rolePack);
    const color = CLASS_COLORS[colorKey];

    const planetSatellites: SatelliteLayout[] = persona.jobs.map((job, k) => {
      jobByKey.set(`${persona.id}:${job.id}`, job);
      const orbitR = satelliteOrbitRadius(radius, k);
      const satAngle = satelliteAngle(job, nowMs);
      const satPos: Vec3 = [
        cleanZero(position[0] + orbitR * Math.cos(satAngle)),
        0,
        cleanZero(position[2] + orbitR * Math.sin(satAngle)),
      ];

      const sat: SatelliteLayout = {
        id: job.id,
        personaId: persona.id,
        title: job.title,
        enabled: job.enabled,
        manual: isManualJob(job),
        antenna: isEventJob(job),
        cron: job.cron ?? null,
        label: job.label,
        lastStatus: job.lastStatus ?? null,
        lastEventAt: job.lastEventAt ?? null,
        failed: job.lastStatus === "failed",
        orbitIndex: k,
        orbitRadius: orbitR,
        angle: satAngle,
        position: satPos,
      };
      satellites.push(sat);
      return sat;
    });

    const planet: PlanetLayout = {
      id: persona.id,
      name: persona.name,
      rolePack: persona.rolePack,
      colorKey,
      color,
      ok: persona.ok,
      ...(persona.error !== undefined ? { error: persona.error } : {}),
      index: i,
      angle,
      orbitRadius: planetOrbitRadius,
      radius,
      position,
      activeJobCount,
      knowledgeCount: persona.knowledgeCount,
      agentCount: persona.agents.length,
      satellites: planetSatellites,
    };

    planets.push(planet);
    planetById.set(persona.id, planet);

    for (const st of persona.stations) {
      const existing = stationAcc.get(st.id);
      if (existing) {
        existing.session = mergeStationSession(existing.session, st.session);
        if (!existing.personaIds.includes(persona.id)) {
          existing.personaIds.push(persona.id);
          existing.planetAngles.push(angle);
        }
      } else {
        stationAcc.set(st.id, {
          id: st.id,
          label: st.label,
          session: st.session,
          personaIds: [persona.id],
          planetAngles: [angle],
        });
      }
    }
  }

  const stations: StationLayout[] = [];
  const stationById = new Map<string, StationLayout>();
  for (const acc of stationAcc.values()) {
    const angle = circularMeanAngle(acc.planetAngles);
    const position = stationPosition(acc.planetAngles, STATION_ORBIT_RADIUS);
    const station: StationLayout = {
      id: acc.id,
      label: acc.label,
      session: acc.session,
      expired: acc.session === "expired",
      foggy: acc.session === "unknown",
      personaIds: acc.personaIds,
      angle,
      orbitRadius: STATION_ORBIT_RADIUS,
      position,
    };
    stations.push(station);
    stationById.set(station.id, station);
  }

  const comets: CometLayout[] = galaxy.activeRuns.map((run) => {
    const planet = planetById.get(run.personaId);
    const from: Vec3 = planet ? planet.position : [0, 0, 0];
    const baseAngle = planet ? planet.angle : 0;

    let targetStation: StationLayout | undefined;
    for (const sid of run.stationIds) {
      const found = stationById.get(sid);
      if (found) {
        targetStation = found;
        break;
      }
    }

    // Bila run tidak memakai stasiun, komet meluncur keluar menuju lingkar luar.
    const to: Vec3 = targetStation
      ? targetStation.position
      : [
          cleanZero(STATION_ORBIT_RADIUS * Math.cos(baseAngle)),
          0,
          cleanZero(STATION_ORBIT_RADIUS * Math.sin(baseAngle)),
        ];

    const dist = Math.hypot(to[0] - from[0], to[2] - from[2]);
    const control: Vec3 = [
      cleanZero((from[0] + to[0]) / 2),
      cleanZero(Math.max(1.5, dist * 0.2)),
      cleanZero((from[2] + to[2]) / 2),
    ];

    const job = run.jobId ? jobByKey.get(`${run.personaId}:${run.jobId}`) : undefined;
    const medianMs = run.medianDurationMs ?? job?.medianDurationMs ?? null;
    const progress = cometProgress(run.startedAt, nowMs, medianMs);
    const position = evalQuadraticBezier(from, control, to, progress);

    return {
      id: run.id,
      personaId: run.personaId,
      jobId: run.jobId ?? null,
      agent: run.agent ?? null,
      phase: run.phase,
      stationIds: [...run.stationIds],
      targetStationId: targetStation ? targetStation.id : null,
      startedAt: run.startedAt,
      progress,
      from,
      control,
      to,
      position,
    };
  });

  const beacons: BeaconLayout[] = galaxy.pendingApprovals.map((approval) => {
    const planet = planetById.get(approval.personaId);
    const from: Vec3 = planet ? planet.position : [0, 0, 0];
    const to: Vec3 = planet
      ? [
          cleanZero(BEACON_CENTER_RADIUS * Math.cos(planet.angle)),
          0,
          cleanZero(BEACON_CENTER_RADIUS * Math.sin(planet.angle)),
        ]
      : [0, 0, 0];

    const createdMs = toMs(approval.createdAt);
    const progress = Number.isFinite(createdMs)
      ? clamp((nowMs - createdMs) / APPROVAL_PULSE_MS, 0, 1)
      : 1;
    const position = lerpVec3(from, to, progress);

    return {
      id: approval.id,
      personaId: approval.personaId,
      action: approval.action,
      expiresAt: approval.expiresAt,
      from,
      to,
      position,
      progress,
      pulsing: progress >= 1,
      pulseMs: APPROVAL_PULSE_MS,
    };
  });

  return {
    nowMs,
    mobile,
    planetOrbitRadius,
    stationOrbitRadius: STATION_ORBIT_RADIUS,
    planets,
    satellites,
    stations,
    comets,
    beacons,
  };
}
