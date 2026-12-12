"use client";
import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState } from "react";
import { planetSummary, sceneGalaxy, selectVisiblePersonas } from "../derive";
import { mockGalaxy } from "./mock";

const GalaxyScene = dynamic(() => import("./Galaxy"), { ssr: false, loading: () => null });

declare global {
  interface Window { __claudiaPerf?: { max: number; frames: number; calls: number } }
}

/**
 * Uji performa (hanya mode pengembangan): 7 persona × 6 misi data tiruan, mencatat draw call per frame
 * (`gl.info.render.calls`, semua pass termasuk bloom) ke konsol dan ke `data-calls`.
 */
export function PerfHarness({ all, mobile, still }: { all: boolean; mobile: boolean; still: boolean }) {
  const galaxy = useMemo(() => mockGalaxy(Date.now()), []);
  const scene = useMemo(() => {
    if (all) return galaxy;
    return sceneGalaxy(galaxy, selectVisiblePersonas(galaxy).visible);
  }, [galaxy, all]);
  const summaries = useMemo(
    () => Object.fromEntries(galaxy.personas.map((p) => [p.id, planetSummary(p, galaxy)])),
    [galaxy],
  );
  const [stats, setStats] = useState({ calls: 0, max: 0, frames: 0 });
  const acc = useRef({ max: 0, frames: 0, calls: 0 });
  useEffect(() => {
    window.__claudiaPerf = acc.current;
    return () => { delete window.__claudiaPerf; };
  }, []);

  const onStats = (calls: number) => {
    acc.current.frames += 1;
    acc.current.calls = calls;
    acc.current.max = Math.max(acc.current.max, calls);
    if (acc.current.frames % 30 === 1) {
      console.log(`[claudia-perf] render.calls=${calls} max=${acc.current.max} planets=${scene.personas.length}`);
      setStats({ calls, max: acc.current.max, frames: acc.current.frames });
    }
  };

  return (
    <>
      <GalaxyScene
        galaxy={scene}
        summaries={summaries}
        mobile={mobile}
        reducedMotion={still}
        onPlanet={() => undefined}
        onBeacon={() => undefined}
        onStats={onStats}
      />
      <output
        id="perf"
        data-calls={stats.calls}
        data-max={stats.max}
        data-frames={stats.frames}
        style={{
          position: "fixed",
          left: 16,
          bottom: 16,
          zIndex: 10,
          padding: "6px 12px",
          borderRadius: 999,
          background: "var(--panel-background)",
          color: "var(--color-text-primary)",
          font: "12px var(--font-mono)",
        }}
      >
        Draw call: {stats.calls} (maks {stats.max}) · planet {scene.personas.length}
      </output>
    </>
  );
}
