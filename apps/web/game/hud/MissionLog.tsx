"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { api } from "../../lib/client";
import { missionLogLines, type RecentRun } from "../derive";
import { useGalaxy } from "../store";
import styles from "./hud.module.css";

/** Log misi ringkas: 3 baris terakhir (langkah langsung dari SSE, sisanya run terbaru) + tombol log penuh. */
export function MissionLog() {
  const galaxy = useGalaxy((s) => s.galaxy);
  const steps = useGalaxy((s) => s.steps);
  const [runs, setRuns] = useState<RecentRun[]>([]);
  // Muat ulang run terbaru saat daftar misi berjalan berubah (mulai / selesai).
  const runKey = galaxy?.activeRuns.map((r) => r.id).join(",") ?? "";

  useEffect(() => {
    let alive = true;
    api<RecentRun[]>("GET", "/runs?limit=3")
      .then((r) => alive && setRuns(Array.isArray(r) ? r : []))
      .catch(() => alive && setRuns([]));
    return () => {
      alive = false;
    };
  }, [runKey]);

  const lines = useMemo(() => missionLogLines(steps, runs, galaxy), [steps, runs, galaxy]);

  return (
    <section className={styles.log} aria-label="Log misi">
      <h2 className={styles.kicker}>Log misi</h2>
      {lines.length === 0 ? (
        <p className={styles.logEmpty}>Belum ada misi.</p>
      ) : (
        <ol className={styles.logLines}>
          {lines.map((l) => (
            <li key={l.key} data-source={l.source} data-status={l.status}>
              <span className={styles.logWho}>{l.who}</span> {l.text}
            </li>
          ))}
        </ol>
      )}
      <Link href="/log" className={styles.linkButton} prefetch={false}>
        Buka log lengkap
      </Link>
    </section>
  );
}
