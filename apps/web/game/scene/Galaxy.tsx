"use client";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import { OrthographicCamera, type Group } from "three";
import { computeLayout, type Vec3 } from "../layout";
import type { Galaxy as GalaxyData } from "../types";
import { Beacon } from "./Beacon";
import { SCENE_COLORS, STARFIELD_COUNT } from "./colors";
import { Comet } from "./Comet";
import { fitDistance, fitLayout, stationLabelBudget } from "./math";
import { Orbits } from "./Orbit";
import { Planet } from "./Planet";
import { maxAntennaFlashRemainingMs, Satellites } from "./Satellite";
import styles from "./scene.module.css";
import { Star } from "./Star";
import { Starfield } from "./Starfield";
import { Station } from "./Station";

const Effects = lazy(() => import("./Effects"));

/** Layout dihitung ulang tiap 30 detik agar satelit maju menuju jadwalnya walau tidak ada event. */
const RELAYOUT_MS = 30_000;
const FOV = 45;

export interface GalaxyProps {
  /** Galaksi untuk scene (sudah dibatasi maks 6 planet oleh pemanggil). */
  galaxy: GalaxyData;
  /** Ringkasan satu baris per persona id. */
  summaries: Record<string, string>;
  mobile: boolean;
  reducedMotion: boolean;
  onPlanet(id: string): void;
  onBeacon(id: number): void;
  /** Hanya uji performa: jumlah draw call per frame (termasuk pass bloom). */
  onStats?(calls: number): void;
}

/** Peta galaksi 3D. Semua posisi berasal dari `computeLayout()`; scene hanya menggambar. */
export default function Galaxy(props: GalaxyProps) {
  const { mobile, reducedMotion } = props;
  const [hidden, setHidden] = useState(false);
  const [focused, setFocused] = useState<string | null>(null);

  useEffect(() => {
    const update = () => setHidden(document.visibilityState === "hidden");
    update();
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);

  return (
    <div className={styles.canvas} role="group" aria-label="Peta galaksi">
      <Canvas
        key={mobile ? "hp" : "desktop"}
        orthographic={mobile}
        frameloop={hidden ? "never" : "demand"}
        dpr={mobile ? [1, 1.5] : [1, 2]}
        gl={{ antialias: !mobile, powerPreference: mobile ? "low-power" : "high-performance" }}
        camera={{ fov: FOV, near: 0.1, far: 600, position: [0, 30, 34] }}
        onCreated={({ gl }) => gl.setClearColor(SCENE_COLORS.space0)}
        onPointerMissed={() => setFocused(null)}
      >
        <Scene {...props} hidden={hidden} focused={focused} setFocused={setFocused} />
        {!mobile && !reducedMotion && (
          <Suspense fallback={null}>
            <Effects />
          </Suspense>
        )}
      </Canvas>
    </div>
  );
}

function Scene({
  galaxy,
  summaries,
  mobile,
  reducedMotion,
  hidden,
  focused,
  setFocused,
  onPlanet,
  onBeacon,
  onStats,
}: GalaxyProps & { hidden: boolean; focused: string | null; setFocused(id: string | null): void }) {
  const invalidate = useThree((s) => s.invalidate);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), RELAYOUT_MS);
    return () => clearInterval(t);
  }, []);

  // `tick` sengaja ikut sebagai dependensi: memicu hitung ulang waktu layout.
  const layoutAt = useMemo(() => Date.now(), [galaxy, tick]);
  const layout = useMemo(() => fitLayout(computeLayout(galaxy, { now: layoutAt, mobile })), [galaxy, layoutAt, mobile]);

  const medians = useMemo(() => {
    const m = new Map<number, number | null>();
    for (const r of galaxy.activeRuns) {
      const job = galaxy.personas.find((p) => p.id === r.personaId)?.jobs.find((j) => j.id === r.jobId);
      m.set(r.id, r.medianDurationMs ?? job?.medianDurationMs ?? null);
    }
    return m;
  }, [galaxy]);

  const flashRemaining = maxAntennaFlashRemainingMs(layout.satellites, layoutAt);
  // Jadwalkan satu render ulang tepat saat nyala antena selesai agar Ticker kembali diam (atau sorotan statis padam).
  useEffect(() => {
    if (flashRemaining <= 0) return;
    const t = setTimeout(() => setTick((n) => n + 1), flashRemaining + 60);
    return () => clearTimeout(t);
  }, [flashRemaining]);

  // Setiap perubahan data / fokus → satu frame baru (frameloop "demand").
  useEffect(() => {
    invalidate();
  }, [layout, focused, reducedMotion, invalidate]);

  const animating = !reducedMotion && (layout.comets.length > 0 || layout.beacons.length > 0 || flashRemaining > 0);
  // HP: label stasiun disembunyikan (bertabrakan dengan label planet di layar sempit); tetap ada di tampilan daftar.
  const stationLabels = mobile
    ? 0
    : stationLabelBudget(layout.planets.length, layout.beacons.length ? 1 : 0, layout.stations.length);
  // HP: label beacon pendek agar tidak menutupi planet di sekitar pusat.
  const beaconLabel =
    mobile && layout.beacons.length
      ? `Keputusan (${layout.beacons.length})`
      : layout.beacons.length > 1
      ? `Keputusan menunggu (${layout.beacons.length})`
      : layout.beacons[0]
        ? `Keputusan: ${layout.beacons[0].action}`
        : undefined;

  const activate = (id: string, pointerType: string) => {
    if (pointerType === "touch" && focused !== id) setFocused(id);
    else onPlanet(id);
  };

  return (
    <>
      <CameraRig
        mobile={mobile}
        radius={(layout.stations.length ? layout.stationOrbitRadius : layout.planetOrbitRadius + 2) + (mobile ? 4 : 4)}
      />
      <Ticker active={!hidden && (animating || Boolean(onStats))} fps={mobile ? 30 : 60} />
      {onStats && <Stats onStats={onStats} />}
      <ambientLight intensity={0.35} />
      <Parallax enabled={!mobile && !reducedMotion}>
        <Starfield count={mobile ? STARFIELD_COUNT.mobile : STARFIELD_COUNT.desktop} />
      </Parallax>
      <Star ownerName={galaxy.owner.name} />
      <Orbits layout={layout} />
      {layout.planets.map((p) => (
        <Planet
          key={p.id}
          planet={p}
          summary={summaries[p.id] ?? ""}
          focused={focused === p.id}
          onFocus={setFocused}
          onActivate={activate}
        />
      ))}
      <Satellites satellites={layout.satellites} reducedMotion={reducedMotion} />
      {layout.stations.map((s, i) => (
        <Station key={s.id} station={s} showLabel={i < stationLabels} simple={mobile} />
      ))}
      {layout.comets.map((c) => (
        <Comet key={c.id} comet={c} medianMs={medians.get(c.id) ?? null} still={reducedMotion} />
      ))}
      {layout.beacons.map((b, i) => (
        <Beacon
          key={b.id}
          beacon={b}
          offset={beaconOffset(i)}
          layoutAt={layoutAt}
          still={reducedMotion}
          label={i === 0 ? beaconLabel : undefined}
          onOpen={onBeacon}
        />
      ))}
    </>
  );
}

function beaconOffset(i: number): Vec3 {
  if (i === 0) return [0, 0, 0];
  const a = i * 2.4;
  return [0.9 * Math.cos(a), 0.15 * i, 0.9 * Math.sin(a)];
}

/** Kamera menatap pusat; jarak dihitung agar lingkar terluar muat. HP: lebih tegak (hampir 2D). */
function CameraRig({ mobile, radius }: { mobile: boolean; radius: number }) {
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    const aspect = size.width / Math.max(1, size.height);
    if (mobile && camera instanceof OrthographicCamera) {
      // Proyeksi 2D dari atas: tanpa perspektif/parallax dan seluruh lingkar tetap muat di potret.
      const halfHeight = Math.max(radius, radius / aspect);
      camera.left = -halfHeight * aspect;
      camera.right = halfHeight * aspect;
      camera.top = halfHeight;
      camera.bottom = -halfHeight;
      camera.zoom = 1;
      camera.position.set(0, 60, 0);
      camera.up.set(0, 0, -1);
      camera.lookAt(0, 0, 0);
      camera.updateProjectionMatrix();
      invalidate();
      return;
    }
    const elevation = ((mobile ? 72 : 52) * Math.PI) / 180;
    // Bidang miring tampak lebih pendek secara vertikal, jadi tinggi yang perlu muat ≈ r·sin(elevasi).
    const d = Math.max(
      fitDistance(radius, FOV, aspect) * (mobile ? 1 : 0.92),
      (radius * Math.sin(elevation)) / Math.tan(((FOV / 2) * Math.PI) / 180) + radius * Math.cos(elevation),
    );
    camera.position.set(0, d * Math.sin(elevation), d * Math.cos(elevation));
    // Target sedikit ke depan: bagian bawah lingkar luar tidak tertutup konsol HUD.
    camera.lookAt(0, 0, mobile ? 1.5 : 4);
    camera.updateProjectionMatrix();
    invalidate();
  }, [camera, size.width, size.height, mobile, radius, invalidate]);
  return null;
}

/** Saat ada yang bergerak, minta frame baru dengan batas fps (60 desktop / 30 HP); selain itu diam. */
function Ticker({ active, fps }: { active: boolean; fps: number }) {
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    if (!active) return;
    let raf = 0;
    let nextFrame = 0;
    const interval = 1000 / fps;
    const step = (t: number) => {
      if (t >= nextFrame - 2) {
        // Pertahankan tenggat agar jitter rAF tidak membuat batas 30 fps perlahan turun.
        nextFrame = Math.max(nextFrame + interval, t);
        invalidate();
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [active, fps, invalidate]);
  return null;
}

/** Parallax ringan: lapisan bintang mengikuti penunjuk sedikit. Hanya desktop, tidak saat kurangi gerakan. */
function Parallax({ enabled, children }: { enabled: boolean; children: React.ReactNode }) {
  const ref = useRef<Group>(null);
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    if (!enabled) {
      ref.current?.rotation.set(0, 0, 0);
      return;
    }
    const move = (e: PointerEvent) => {
      const x = e.clientX / window.innerWidth - 0.5;
      const y = e.clientY / window.innerHeight - 0.5;
      ref.current?.rotation.set(y * 0.04, x * 0.06, 0);
      invalidate();
    };
    window.addEventListener("pointermove", move, { passive: true });
    return () => window.removeEventListener("pointermove", move);
  }, [enabled, invalidate]);
  return <group ref={ref}>{children}</group>;
}

/** Hitung draw call per frame penuh (semua pass), lalu reset. Hanya dipasang oleh halaman uji performa. */
function Stats({ onStats }: { onStats(calls: number): void }) {
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    gl.info.autoReset = false;
    return () => {
      gl.info.autoReset = true;
    };
  }, [gl]);
  useFrame(() => {
    if (gl.info.render.frame > 0) onStats(gl.info.render.calls);
    gl.info.reset();
  });
  return null;
}
