"use client";
import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import {
  AdditiveBlending,
  BufferGeometry,
  Float32BufferAttribute,
  Line,
  LineBasicMaterial,
  LineDashedMaterial,
  type Mesh,
} from "three";
import type { CometLayout } from "../layout";
import { SCENE_COLORS } from "./colors";
import { bezierPath, bezierPoint, liveCometProgress } from "./math";

const SEGMENTS = 32;

/**
 * Komet = misi berjalan (teal). Kepala bergerak di jalur bezier planet → stasiun sesuai waktu berjalan.
 * Kurangi gerakan: jalur putus-putus statis dengan kepala di posisi saat ini. 2 draw call.
 */
export function Comet({ comet, medianMs, still }: { comet: CometLayout; medianMs: number | null; still: boolean }) {
  const head = useRef<Mesh>(null);

  const line = useMemo(() => {
    const pts = bezierPath(comet.from, comet.control, comet.to, 1, SEGMENTS);
    const g = new BufferGeometry();
    g.setAttribute("position", new Float32BufferAttribute(pts.flat(), 3));
    const material = still
      ? new LineDashedMaterial({ color: SCENE_COLORS.teal500, dashSize: 0.5, gapSize: 0.4, transparent: true, opacity: 0.7 })
      : new LineBasicMaterial({
          color: SCENE_COLORS.teal300,
          transparent: true,
          opacity: 0.55,
          blending: AdditiveBlending,
          depthWrite: false,
        });
    const l = new Line(g, material);
    if (still) l.computeLineDistances();
    else g.setDrawRange(0, Math.max(2, Math.ceil(comet.progress * SEGMENTS) + 1));
    l.frustumCulled = false;
    return l;
  }, [comet.from, comet.control, comet.to, comet.progress, still]);

  useEffect(
    () => () => {
      line.geometry.dispose();
      (line.material as LineBasicMaterial).dispose();
    },
    [line],
  );

  useFrame(() => {
    if (still || !head.current) return;
    const t = liveCometProgress(comet, Date.now(), medianMs);
    const p = bezierPoint(comet.from, comet.control, comet.to, t);
    head.current.position.set(p[0], p[1], p[2]);
    line.geometry.setDrawRange(0, Math.max(2, Math.ceil(t * SEGMENTS) + 1));
  });

  return (
    <group>
      <primitive object={line} />
      <mesh ref={head} position={comet.position as [number, number, number]}>
        <sphereGeometry args={[0.32, 16, 16]} />
        <meshBasicMaterial color={SCENE_COLORS.teal300} toneMapped={false} />
      </mesh>
    </group>
  );
}
