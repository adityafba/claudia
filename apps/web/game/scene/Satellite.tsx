"use client";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import {
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Float32BufferAttribute,
  OctahedronGeometry,
  Object3D,
  type InstancedMesh,
} from "three";
import type { SatelliteLayout } from "../layout";
import { SCENE_COLORS } from "./colors";

/** Lama nyala teal pada satelit antena ketika kejadian webhook masuk. */
export const ANTENNA_FLASH_MS = 6_000;

const dummy = new Object3D();
const tint = new Color();
const baseColor = new Color();
const flashColor = new Color();

/**
 * Intensitas nyala teal (0..1) untuk satelit antena berdasarkan waktu kejadian terakhir.
 * Mode kurangi gerakan → sorotan statis penuh (1) tanpa denyut hingga jendela selesai.
 */
export function antennaFlashIntensity(
  lastEventAt: string | null | undefined,
  nowMs: number,
  reducedMotion: boolean,
): number {
  if (!lastEventAt) return 0;
  const atMs = Date.parse(lastEventAt);
  if (!Number.isFinite(atMs) || !Number.isFinite(nowMs)) return 0;
  const elapsed = nowMs - atMs;
  if (elapsed < 0 || elapsed >= ANTENNA_FLASH_MS) return 0;
  if (reducedMotion) return 1;
  const decay = 1 - elapsed / ANTENNA_FLASH_MS;
  const pulse = 0.78 + 0.22 * Math.cos((elapsed / 420) * Math.PI);
  return Math.max(0, Math.min(1, decay * pulse));
}

/** Sisa waktu nyala antena terlama (ms) dari kumpulan satelit; 0 bila tidak ada yang sedang menyala. */
export function maxAntennaFlashRemainingMs(satellites: readonly SatelliteLayout[], nowMs: number): number {
  let max = 0;
  for (const s of satellites) {
    if (!s.antenna || !s.lastEventAt) continue;
    const atMs = Date.parse(s.lastEventAt);
    if (!Number.isFinite(atMs)) continue;
    const rem = atMs + ANTENNA_FLASH_MS - nowMs;
    if (rem > max) max = rem;
  }
  return max;
}

/** Gabungkan beberapa geometri menjadi satu BufferGeometry non-indexed (1 draw call untuk semua antena). */
function mergeGeometries(parts: BufferGeometry[]): BufferGeometry {
  const nonIndexed = parts.map((g) => (g.index ? g.toNonIndexed() : g));
  let totalVerts = 0;
  for (const g of nonIndexed) totalVerts += g.getAttribute("position").count;

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  let offset = 0;

  for (const g of nonIndexed) {
    if (!g.getAttribute("normal")) g.computeVertexNormals();
    const pos = g.getAttribute("position");
    const norm = g.getAttribute("normal");
    for (let i = 0; i < pos.count; i++) {
      const dst = (offset + i) * 3;
      positions[dst] = pos.getX(i);
      positions[dst + 1] = pos.getY(i);
      positions[dst + 2] = pos.getZ(i);
      normals[dst] = norm.getX(i);
      normals[dst + 1] = norm.getY(i);
      normals[dst + 2] = norm.getZ(i);
    }
    offset += pos.count;
  }
  for (let i = 0; i < parts.length; i++) {
    if (nonIndexed[i] !== parts[i]) nonIndexed[i]!.dispose();
    parts[i]!.dispose();
  }

  const merged = new BufferGeometry();
  merged.setAttribute("position", new Float32BufferAttribute(positions, 3));
  merged.setAttribute("normal", new Float32BufferAttribute(normals, 3));
  merged.computeBoundingSphere();
  return merged;
}

/** Geometri glif antena (piringan + tiang + pemancar puncak) dalam satu BufferGeometry. */
function createAntennaGeometry(): BufferGeometry {
  const dish = new ConeGeometry(0.24, 0.16, 8);
  dish.rotateX(Math.PI);
  dish.translate(0, 0.04, 0);

  const mast = new CylinderGeometry(0.032, 0.032, 0.44, 6);
  mast.translate(0, 0.24, 0);

  const tip = new OctahedronGeometry(0.12, 0);
  tip.translate(0, 0.48, 0);

  return mergeGeometries([dish, mast, tip]);
}

function restingColor(s: SatelliteLayout): string {
  if (s.failed) return SCENE_COLORS.bad;
  if (!s.enabled) return SCENE_COLORS.textMuted;
  return SCENE_COLORS.textPrimary;
}

/** Semua satelit (misi) dalam InstancedMesh: reguler (1 draw call) + antena bot (1 draw call hanya bila ada). */
export function Satellites({
  satellites,
  reducedMotion = false,
}: {
  satellites: readonly SatelliteLayout[];
  reducedMotion?: boolean;
}) {
  const { regular, antennas } = useMemo(() => {
    const reg: SatelliteLayout[] = [];
    const ant: SatelliteLayout[] = [];
    for (const s of satellites) {
      if (s.antenna) ant.push(s);
      else reg.push(s);
    }
    return { regular: reg, antennas: ant };
  }, [satellites]);

  return (
    <>
      {regular.length > 0 && <RegularSatellites satellites={regular} />}
      {antennas.length > 0 && <AntennaSatellites satellites={antennas} reducedMotion={reducedMotion} />}
    </>
  );
}

function RegularSatellites({ satellites }: { satellites: readonly SatelliteLayout[] }) {
  const ref = useRef<InstancedMesh>(null);
  const invalidate = useThree((s) => s.invalidate);
  const capacity = Math.max(1, satellites.length);

  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    satellites.forEach((s, i) => {
      dummy.position.set(s.position[0], s.position[1], s.position[2]);
      dummy.rotation.set(0.6, s.angle, 0.3);
      dummy.scale.setScalar(s.manual ? 0.85 : 1);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      tint.set(restingColor(s));
      mesh.setColorAt(i, tint);
    });
    mesh.count = satellites.length;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    invalidate();
  }, [satellites, invalidate]);

  return (
    <instancedMesh key={capacity} ref={ref} args={[undefined, undefined, capacity]}>
      <octahedronGeometry args={[0.22, 0]} />
      <meshStandardMaterial roughness={0.4} metalness={0.3} emissive={SCENE_COLORS.textSecondary} emissiveIntensity={0.25} />
    </instancedMesh>
  );
}

function AntennaSatellites({
  satellites,
  reducedMotion,
}: {
  satellites: readonly SatelliteLayout[];
  reducedMotion: boolean;
}) {
  const ref = useRef<InstancedMesh>(null);
  const invalidate = useThree((s) => s.invalidate);
  const capacity = Math.max(1, satellites.length);
  const geometry = useMemo(() => createAntennaGeometry(), []);

  useEffect(() => () => geometry.dispose(), [geometry]);

  const applyFrame = (nowMs: number) => {
    const mesh = ref.current;
    if (!mesh) return;
    satellites.forEach((s, i) => {
      const intensity = antennaFlashIntensity(s.lastEventAt, nowMs, reducedMotion);
      dummy.position.set(s.position[0], s.position[1], s.position[2]);
      dummy.rotation.set(0.12, s.angle, 0);
      dummy.scale.setScalar(reducedMotion ? 1 : 1 + 0.32 * intensity);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);

      baseColor.set(restingColor(s));
      if (intensity > 0) {
        flashColor.set(reducedMotion ? SCENE_COLORS.teal300 : SCENE_COLORS.teal500);
        tint.copy(baseColor).lerp(flashColor, intensity);
        if (!reducedMotion) tint.multiplyScalar(1 + 0.45 * intensity);
      } else {
        tint.copy(baseColor);
      }
      mesh.setColorAt(i, tint);
    });
    mesh.count = satellites.length;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  };

  useLayoutEffect(() => {
    applyFrame(Date.now());
    invalidate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [satellites, reducedMotion, invalidate]);

  useFrame(() => {
    if (reducedMotion) return;
    const nowMs = Date.now();
    if (maxAntennaFlashRemainingMs(satellites, nowMs) <= 0) return;
    applyFrame(nowMs);
  });

  return (
    <instancedMesh key={capacity} ref={ref} args={[geometry, undefined, capacity]}>
      <meshBasicMaterial toneMapped={false} />
    </instancedMesh>
  );
}
