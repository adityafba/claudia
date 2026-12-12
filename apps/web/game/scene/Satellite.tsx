"use client";
import { useThree } from "@react-three/fiber";
import { useLayoutEffect, useRef } from "react";
import { Color, Object3D, type InstancedMesh } from "three";
import type { SatelliteLayout } from "../layout";
import { SCENE_COLORS } from "./colors";

const dummy = new Object3D();
const tint = new Color();

/** Semua satelit (misi) dalam satu InstancedMesh = 1 draw call. Gagal = merah; nonaktif = redup. */
export function Satellites({ satellites }: { satellites: readonly SatelliteLayout[] }) {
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
      tint.set(s.failed ? SCENE_COLORS.bad : s.enabled ? SCENE_COLORS.textPrimary : SCENE_COLORS.textMuted);
      mesh.setColorAt(i, tint);
    });
    mesh.count = satellites.length;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    invalidate();
  }, [satellites, invalidate]);

  if (satellites.length === 0) return null;
  return (
    <instancedMesh key={capacity} ref={ref} args={[undefined, undefined, capacity]}>
      <octahedronGeometry args={[0.22, 0]} />
      <meshStandardMaterial roughness={0.4} metalness={0.3} emissive={SCENE_COLORS.textSecondary} emissiveIntensity={0.25} />
    </instancedMesh>
  );
}
