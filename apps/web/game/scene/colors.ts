/**
 * Warna scene three.js dari `docs/design-tokens.json` (dicek oleh `scene.test.ts` agar tidak menyimpang).
 * Emas hanya untuk beacon keputusan; teal untuk komet (Claudia sedang bekerja).
 */
export const SCENE_COLORS = {
  space0: "#05070d",
  space3: "#1a2238",
  textPrimary: "#e8ecf6",
  textSecondary: "#9aa6c2",
  textMuted: "#66728f",
  star: "#fff6e0",
  gold500: "#f2b544",
  gold300: "#f7d58c",
  teal500: "#3ed6c4",
  teal300: "#8ee9de",
  bad: "#f05252",
} as const;

/** Jumlah bintang latar (Points, 1 draw call). */
export const STARFIELD_COUNT = { desktop: 4000, mobile: 1200 } as const;

/** Radius lingkar stasiun di HP: lingkar luar dipadatkan agar muat di layar potret (posisi tetap dari layout). */
export const MOBILE_STATION_RADIUS = 14;

/** Batas label DOM sekaligus (`docs/05-galaksi-teknis.md`). */
export const MAX_LABELS = 30;
