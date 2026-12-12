"use client";
import { useMemo } from "react";
import { SCENE_COLORS } from "./colors";
import { glowTexture } from "./Glow";

/** Bintang latar: satu `Points` (1 draw call). Posisi deterministik di kulit bola r 140–260 (jauh di luar kamera). */
export function Starfield({ count }: { count: number }) {
  const positions = useMemo(() => {
    let s = 1234567;
    const rnd = () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 0x1_0000_0000;
    };
    const arr = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const u = rnd() * 2 - 1;
      const theta = rnd() * Math.PI * 2;
      const r = 140 + rnd() * 120;
      const k = Math.sqrt(1 - u * u);
      arr[i * 3] = r * k * Math.cos(theta);
      arr[i * 3 + 1] = r * u;
      arr[i * 3 + 2] = r * k * Math.sin(theta);
    }
    return arr;
  }, [count]);

  return (
    <points frustumCulled={false}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[positions, 3]} />
      </bufferGeometry>
      <pointsMaterial
        color={SCENE_COLORS.textPrimary}
        size={1.1}
        sizeAttenuation
        map={glowTexture()}
        alphaTest={0.02}
        transparent
        opacity={0.7}
        depthWrite={false}
      />
    </points>
  );
}
