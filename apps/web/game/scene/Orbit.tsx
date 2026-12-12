"use client";
import { useEffect, useMemo } from "react";
import { BufferGeometry, Float32BufferAttribute } from "three";
import type { GalaxyLayout, Vec3 } from "../layout";
import { SCENE_COLORS } from "./colors";

function pushCircle(out: number[], cx: number, cz: number, r: number, segments: number) {
  for (let i = 0; i < segments; i++) {
    const a0 = (i / segments) * Math.PI * 2;
    const a1 = ((i + 1) / segments) * Math.PI * 2;
    out.push(cx + r * Math.cos(a0), 0, cz + r * Math.sin(a0), cx + r * Math.cos(a1), 0, cz + r * Math.sin(a1));
  }
}

function segmentsGeometry(points: number[]): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(points, 3));
  return g;
}

/**
 * Semua garis orbit dalam 3 draw call: (1) orbit planet + orbit satelit, (2) lingkar stasiun,
 * (3) garis tipis planet → stasiun pemakainya.
 */
export function Orbits({ layout }: { layout: GalaxyLayout }) {
  const { orbits, ring, links } = useMemo(() => {
    const o: number[] = [];
    if (layout.planets.length) pushCircle(o, 0, 0, layout.planetOrbitRadius, 128);
    for (const p of layout.planets) {
      const seen = new Set<number>();
      for (const s of p.satellites) {
        if (seen.has(s.orbitRadius)) continue;
        seen.add(s.orbitRadius);
        pushCircle(o, p.position[0], p.position[2], s.orbitRadius, 48);
      }
    }
    const r: number[] = [];
    if (layout.stations.length) pushCircle(r, 0, 0, layout.stationOrbitRadius, 160);
    const l: number[] = [];
    const planetPos = new Map<string, Vec3>(layout.planets.map((p) => [p.id, p.position]));
    for (const st of layout.stations) {
      for (const pid of st.personaIds) {
        const from = planetPos.get(pid);
        if (from) l.push(from[0], 0, from[2], st.position[0], 0, st.position[2]);
      }
    }
    return { orbits: segmentsGeometry(o), ring: segmentsGeometry(r), links: segmentsGeometry(l) };
  }, [layout]);

  useEffect(
    () => () => {
      orbits.dispose();
      ring.dispose();
      links.dispose();
    },
    [orbits, ring, links],
  );

  return (
    <group>
      <lineSegments geometry={orbits}>
        <lineBasicMaterial color={SCENE_COLORS.textSecondary} transparent opacity={0.16} depthWrite={false} />
      </lineSegments>
      {layout.stations.length > 0 && (
        <lineSegments geometry={ring}>
          <lineBasicMaterial color={SCENE_COLORS.textSecondary} transparent opacity={0.08} depthWrite={false} />
        </lineSegments>
      )}
      {links.getAttribute("position").count > 0 && (
        <lineSegments geometry={links}>
          <lineBasicMaterial color={SCENE_COLORS.textSecondary} transparent opacity={0.1} depthWrite={false} />
        </lineSegments>
      )}
    </group>
  );
}
