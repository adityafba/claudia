/**
 * Fungsi murni untuk layar Kru (L6: `/kru`).
 * Deterministik, tanpa React/DOM — mudah diuji di Vitest.
 */
import { resolveColorKey } from "../layout";
import type {
  CrewMemberCard,
  CrewPortraitSpec,
  PersonaDetailDto,
  PortraitSatellite,
} from "./types";

/** Hash FNV-1a 32-bit deterministik untuk id kru. */
export function hashId(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Generator PRNG deterministik (Mulberry32) berbasis seed hash. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function regularPolygonPoints(cx: number, cy: number, radius: number, sides: number, offsetRad: number): string {
  const pts: string[] = [];
  for (let i = 0; i < sides; i++) {
    const a = offsetRad + (Math.PI * 2 * i) / sides;
    pts.push(`${round2(cx + Math.cos(a) * radius)},${round2(cy + Math.sin(a) * radius)}`);
  }
  return pts.join(" ");
}

/**
 * Bangun spesifikasi potret geometris abstrak dari hash `id` (tanpa wajah manusia).
 * Output sepenuhnya deterministik untuk id yang sama dan berbeda untuk id berbeda.
 */
export function buildCrewPortraitSpec(id: string): CrewPortraitSpec {
  const normalized = id.trim() || "kru";
  const seed = hashId(normalized);
  const rand = mulberry32(seed);

  const variant = (seed % 4) as 0 | 1 | 2 | 3;
  const rotationDeg = Math.round((rand() * 90 - 45) * 10) / 10;
  const orbitTiltA = Math.round((rand() * 70 - 35) * 10) / 10;
  const orbitTiltB = Math.round((orbitTiltA + 55 + rand() * 50) * 10) / 10;

  const ringCount = 2 + (seed % 2); // 2 atau 3 cincin halus
  const ringRadii: number[] = [];
  for (let i = 0; i < ringCount; i++) {
    ringRadii.push(round2(24 + i * 9 + rand() * 3));
  }
  const ringDash = rand() > 0.45 ? `${Math.round(3 + rand() * 4)} ${Math.round(4 + rand() * 5)}` : null;

  const sideChoices = [3, 4, 6, 8] as const;
  const coreSides = sideChoices[Math.floor(rand() * sideChoices.length)] ?? 4;
  const coreRadius = round2(11 + rand() * 4);
  const corePoints = regularPolygonPoints(48, 48, coreRadius, coreSides, (rotationDeg * Math.PI) / 180);

  const spokeCount = variant === 3 ? 6 : variant === 1 ? 4 : 0;
  const spokes: { x1: number; y1: number; x2: number; y2: number }[] = [];
  for (let i = 0; i < spokeCount; i++) {
    const a = ((rotationDeg * Math.PI) / 180) + (Math.PI * 2 * i) / spokeCount;
    spokes.push({
      x1: round2(48 + Math.cos(a) * 16),
      y1: round2(48 + Math.sin(a) * 16),
      x2: round2(48 + Math.cos(a) * 38),
      y2: round2(48 + Math.sin(a) * 38),
    });
  }

  const satCount = 2 + Math.floor(rand() * 3); // 2..4 bulan kecil
  const satellites: PortraitSatellite[] = [];
  for (let i = 0; i < satCount; i++) {
    const orbitR = ringRadii[i % ringRadii.length] ?? 32;
    const angle = rand() * Math.PI * 2;
    satellites.push({
      cx: round2(48 + Math.cos(angle) * orbitR),
      cy: round2(48 + Math.sin(angle) * orbitR),
      r: round2(2.1 + rand() * 1.6),
      bright: i === 0 || rand() > 0.55,
    });
  }

  return {
    seed,
    variant,
    rotationDeg,
    orbitTiltA,
    orbitTiltB,
    ringRadii,
    ringDash,
    corePoints,
    coreRadius,
    spokes,
    satellites,
  };
}

/** Nama variabel CSS warna kelas persona dari `styles/tokens.css`. */
export function classColorVar(rolePack: string): string {
  return `var(--color-class-${resolveColorKey(rolePack)})`;
}

/**
 * Rangkum seluruh kru dari daftar detail persona:
 * menggabungkan stasiun yang diizinkan (`agent.profiles`) dan misi yang memakai kru (`job.agent === agent.id`).
 */
export function extractCrewFromPersonas(details: readonly PersonaDetailDto[]): CrewMemberCard[] {
  const cards: CrewMemberCard[] = [];
  for (const d of details) {
    const spec = d.spec;
    if (!spec) continue;
    const rolePack = spec.role_pack || "umum";
    const colorKey = resolveColorKey(rolePack);
    const profileLabelById = new Map<string, string>();
    for (const p of spec.browser_profiles ?? []) {
      profileLabelById.set(p.id, p.label || p.id);
    }

    const jobs = spec.jobs ?? [];
    for (const agent of spec.agents ?? []) {
      const stations = (agent.profiles ?? []).map((pid) => ({
        id: pid,
        label: profileLabelById.get(pid) ?? pid,
      }));
      const missions = jobs
        .filter((j) => j.agent === agent.id)
        .map((j) => ({
          id: j.id,
          title: j.title || j.id,
          enabled: j.enabled !== false,
          schedule: j.schedule ?? null,
        }));

      cards.push({
        key: `${spec.id}:${agent.id}`,
        id: agent.id,
        name: agent.name || agent.id,
        description: agent.description || "Kru khusus pada persona ini.",
        personaId: spec.id,
        personaName: spec.name || spec.id,
        rolePack,
        colorKey,
        stations,
        missions,
      });
    }
  }
  return cards;
}
