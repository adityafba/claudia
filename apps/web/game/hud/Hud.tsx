"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/client";
import { defaultPersonaId, planetSummary } from "../derive";
import { useGalaxy } from "../store";
import type { Galaxy, GalaxyPersona } from "../types";
import { ConnectionIndicator, Panel, ReducedMotionToggle, Transmissions } from "../ui";
import { Console } from "./Console";
import { Energy } from "./Energy";
import { MissionLog } from "./MissionLog";
import { PauseMenu } from "./PauseMenu";
import styles from "./hud.module.css";

/**
 * HUD peta: kiri atas pemilik + persona aktif; kanan atas Energi, koneksi, jeda (Esc);
 * bawah tengah Konsol; kanan Transmisi; kiri bawah Log misi. Tombol "Tampilan daftar" ada di kiri atas.
 */
export function Hud({ galaxy, belt, nowMs }: { galaxy: Galaxy; belt: readonly GalaxyPersona[]; nowMs: number }) {
  const listView = useGalaxy((s) => s.prefs.listView);
  const setPref = useGalaxy((s) => s.setPref);
  const [paused, setPaused] = useState(false);
  const [ownerDefault, setOwnerDefault] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const activePersona = defaultPersonaId(galaxy.personas, chosen ?? ownerDefault);

  // Persona bawaan pemilik (Pengaturan → owner.defaultPersona); bila gagal, pakai persona pertama.
  useEffect(() => {
    api<{ owner?: { defaultPersona?: string } }>("GET", "/settings")
      .then((s) => setOwnerDefault(s.owner?.defaultPersona ?? null))
      .catch(() => setOwnerDefault(null));
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      setPaused((v) => !v);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className={styles.hud}>
      <header className={styles.topLeft}>
        <p className={styles.owner}>{galaxy.owner.name}</p>
        {galaxy.personas.length > 0 && (
          <label className={styles.personaPick}>
            <span className={styles.kicker}>Persona aktif</span>
            <select value={activePersona ?? ""} onChange={(e) => setChosen(e.target.value)}>
              {galaxy.personas.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className={styles.toggles}>
          <button
            type="button"
            className={styles.chip}
            aria-pressed={listView}
            onClick={() => setPref("listView", !listView)}
          >
            Tampilan daftar
          </button>
          <ReducedMotionToggle />
          {belt.length > 0 && !listView && <Belt belt={belt} galaxy={galaxy} />}
        </div>
      </header>

      <div className={styles.topRight}>
        <Energy energy={galaxy.energy} nowMs={nowMs} />
        <ConnectionIndicator />
        <button
          type="button"
          className={styles.pauseButton}
          onClick={() => setPaused(true)}
          aria-label="Jeda (Esc)"
          title="Jeda (Esc)"
        >
          <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
            <rect x="3" y="2" width="3" height="10" rx="1" fill="currentColor" />
            <rect x="8" y="2" width="3" height="10" rx="1" fill="currentColor" />
          </svg>
        </button>
      </div>

      {galaxy.paused && (
        <p className={styles.pausedBanner} role="status">
          Semua misi dijeda
        </p>
      )}

      <Transmissions className={styles.transmissions} />

      <div className={styles.bottomLeft}>
        <MissionLog />
      </div>

      <div className={styles.bottomCenter}>
        <Console personas={galaxy.personas} activePersona={activePersona} />
      </div>

      {paused && <PauseMenu onClose={() => setPaused(false)} />}
    </div>
  );
}

/** "Sabuk": persona di luar 6 planet yang tampil. */
function Belt({ belt, galaxy }: { belt: readonly GalaxyPersona[]; galaxy: Galaxy }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [open]);

  return (
    <div className={styles.beltWrap} ref={root}>
      <button
        type="button"
        className={styles.chip}
        aria-expanded={open}
        aria-controls="sabuk"
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && open) {
            e.preventDefault();
            setOpen(false);
          }
        }}
      >
        Sabuk ({belt.length})
      </button>
      {open && (
        <Panel id="sabuk" className={styles.beltPanel}>
          <p className={styles.kicker}>Persona lain di sabuk</p>
          <ul>
            {belt.map((p) => (
              <li key={p.id}>
                <Link href={`/planet/${p.id}`} prefetch={false}>
                  {p.name}
                </Link>
                <span className={styles.listMeta}>{planetSummary(p, galaxy)}</span>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}
