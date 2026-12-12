/**
 * Matematika kecil scene (murni, tanpa three.js): titik bezier, gerak komet/beacon menurut waktu,
 * penyesuaian lingkar stasiun di HP, dan pembatasan label. Semua masukan berasal dari `computeLayout()`.
 */
import {
  APPROVAL_PULSE_MS,
  cometProgress,
  type BeaconLayout,
  type CometLayout,
  type GalaxyLayout,
  type StationLayout,
  type Vec3,
} from "../layout";
import { MAX_LABELS, MOBILE_STATION_RADIUS } from "./colors";

export function bezierPoint(from: Vec3, control: Vec3, to: Vec3, t: number): Vec3 {
  const u = 1 - t;
  return [
    u * u * from[0] + 2 * u * t * control[0] + t * t * to[0],
    u * u * from[1] + 2 * u * t * control[1] + t * t * to[1],
    u * u * from[2] + 2 * u * t * control[2] + t * t * to[2],
  ];
}

/** Titik-titik jalur bezier dari 0 sampai `upTo` (untuk jejak komet). Minimal 2 titik. */
export function bezierPath(from: Vec3, control: Vec3, to: Vec3, upTo = 1, segments = 24): Vec3[] {
  const end = Math.min(1, Math.max(0, upTo));
  const n = Math.max(1, Math.ceil(segments * Math.max(end, 0.05)));
  const pts: Vec3[] = [];
  for (let i = 0; i <= n; i++) pts.push(bezierPoint(from, control, to, (end * i) / n));
  return pts;
}

/** Kemajuan komet saat ini (dihitung ulang tiap frame dari `startedAt`). */
export function liveCometProgress(comet: Pick<CometLayout, "startedAt" | "progress">, nowMs: number, medianMs?: number | null): number {
  const p = cometProgress(comet.startedAt, nowMs, medianMs);
  return Number.isFinite(p) ? p : comet.progress;
}

/** Posisi beacon: bergerak dari planet ke dekat pusat selama `APPROVAL_PULSE_MS` lalu diam. */
export function beaconPosition(b: Pick<BeaconLayout, "from" | "to" | "progress">, elapsedSinceLayoutMs: number): Vec3 {
  const t = Math.min(1, b.progress + Math.max(0, elapsedSinceLayoutMs) / APPROVAL_PULSE_MS);
  return [b.from[0] + (b.to[0] - b.from[0]) * t, b.from[1] + (b.to[1] - b.from[1]) * t, b.from[2] + (b.to[2] - b.from[2]) * t];
}

/** Denyut beacon 0..1 (sinus halus, periode `APPROVAL_PULSE_MS`). */
export function pulse(nowMs: number, periodMs = APPROVAL_PULSE_MS): number {
  return 0.5 - 0.5 * Math.cos(((nowMs % periodMs) / periodMs) * Math.PI * 2);
}

function scaleXZ(v: Vec3, k: number): Vec3 {
  return [v[0] * k, v[1], v[2] * k];
}

/**
 * Di HP, lingkar stasiun (R_out = 24) dipadatkan ke `MOBILE_STATION_RADIUS` agar muat di layar potret.
 * Sudut tetap sama; ujung komet yang menuju lingkar luar ikut dipadatkan. Desktop: layout tidak diubah.
 */
export function fitLayout(layout: GalaxyLayout): GalaxyLayout {
  if (!layout.mobile) return layout;
  const k = MOBILE_STATION_RADIUS / layout.stationOrbitRadius;
  const stations: StationLayout[] = layout.stations.map((s) => ({
    ...s,
    orbitRadius: MOBILE_STATION_RADIUS,
    position: scaleXZ(s.position, k),
  }));
  const comets: CometLayout[] = layout.comets.map((c) => {
    const to = scaleXZ(c.to, k);
    const control: Vec3 = [(c.from[0] + to[0]) / 2, c.control[1], (c.from[2] + to[2]) / 2];
    return { ...c, to, control, position: bezierPoint(c.from, control, to, c.progress) };
  });
  return { ...layout, stationOrbitRadius: MOBILE_STATION_RADIUS, stations, comets };
}

/**
 * Bagi jatah label DOM (≤ 30): pemilik 1, planet, beacon, lalu stasiun dengan sisa jatah.
 * Mengembalikan jumlah label stasiun yang boleh tampil.
 */
export function stationLabelBudget(planets: number, beacons: number, stations: number, max = MAX_LABELS): number {
  return Math.max(0, Math.min(stations, max - 1 - planets - beacons));
}

/** Jarak kamera agar lingkaran berjari-jari `radius` muat di layar (fov vertikal dalam derajat). */
export function fitDistance(radius: number, fovDeg: number, aspect: number): number {
  const half = Math.tan(((fovDeg / 2) * Math.PI) / 180);
  const byHeight = radius / half;
  const byWidth = radius / (half * Math.max(0.1, aspect));
  return Math.max(byHeight, byWidth);
}
