"use client";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { planetSummary, sceneGalaxy, selectVisiblePersonas } from "./derive";
import { Hud } from "./hud/Hud";
import { ListView } from "./hud/ListView";
import styles from "./hud/hud.module.css";
import { useGalaxy } from "./store";
import type { Galaxy } from "./types";
import { Panel } from "./ui";

/** Scene 3D hanya di klien (three.js tidak pernah jalan di server). */
const GalaxyScene = dynamic(() => import("./scene/Galaxy"), { ssr: false, loading: () => null });

const PHONE_QUERY = "(max-width: 640px)";

/** Lebar ≤ 640 px = versi HP (planet R = 9, tanpa parallax/bloom). */
export function useIsPhone(): boolean {
  const [phone, setPhone] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia(PHONE_QUERY);
    const update = () => setPhone(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return phone;
}

/** Waktu sekarang yang diperbarui tiap `ms` (untuk label energi dan "berjalan N menit"). */
export function useNow(ms = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

/** L2 — Peta galaksi + HUD, atau tampilan daftar bila dipilih. */
export function MapScreen() {
  const galaxy = useGalaxy((s) => s.galaxy);
  const galaxyError = useGalaxy((s) => s.galaxyError);
  const listView = useGalaxy((s) => s.prefs.listView);
  const reducedMotion = useGalaxy((s) => s.prefs.reducedMotion);
  const phone = useIsPhone();
  const now = useNow();
  const router = useRouter();

  if (!galaxy) {
    return (
      <main className={styles.listView}>
        <Panel className={styles.listPanel} role="status">
          <p className={styles.listEmpty}>{galaxyError ? `Peta belum bisa dimuat: ${galaxyError}` : "Memuat peta…"}</p>
        </Panel>
      </main>
    );
  }

  return (
    <MapLoaded
      galaxy={galaxy}
      listView={listView}
      reducedMotion={reducedMotion}
      phone={phone}
      now={now}
      onPlanet={(id) => router.push(`/planet/${encodeURIComponent(id)}`)}
      onBeacon={(id) => router.push(`/keputusan/${id}`)}
    />
  );
}

function MapLoaded({
  galaxy,
  listView,
  reducedMotion,
  phone,
  now,
  onPlanet,
  onBeacon,
}: {
  galaxy: Galaxy;
  listView: boolean;
  reducedMotion: boolean;
  phone: boolean;
  now: number;
  onPlanet(id: string): void;
  onBeacon(id: number): void;
}) {
  const { visible, belt } = useMemo(() => selectVisiblePersonas(galaxy), [galaxy]);
  const scene = useMemo(() => sceneGalaxy(galaxy, visible), [galaxy, visible]);
  const summaries = useMemo(
    () => Object.fromEntries(galaxy.personas.map((p) => [p.id, planetSummary(p, galaxy)])),
    [galaxy],
  );

  return (
    <>
      {listView ? (
        <ListView galaxy={galaxy} nowMs={now} />
      ) : (
        <main aria-label="Peta galaksi">
          {galaxy.personas.length > 0 && <h1 className={styles.srOnly}>Peta galaksi</h1>}
          <GalaxyScene
            galaxy={scene}
            summaries={summaries}
            mobile={phone}
            reducedMotion={reducedMotion}
            onPlanet={onPlanet}
            onBeacon={onBeacon}
          />
          {galaxy.personas.length === 0 && <EmptyGalaxy />}
        </main>
      )}
      <Hud galaxy={galaxy} belt={belt} nowMs={now} />
    </>
  );
}

function EmptyGalaxy() {
  return (
    <div className={styles.emptyGalaxy}>
      <Panel className={styles.emptyPanel}>
        <h1 className={styles.listHeading}>Galaksimu masih kosong</h1>
        <p className={styles.listMeta}>Buat persona pertama — misalnya Dosen atau Bisnis — dan Claudia mulai berjaga.</p>
        <Link href="/persona-baru" className={styles.primaryLink} prefetch={false}>
          Buat persona
        </Link>
      </Panel>
    </div>
  );
}
