"use client";
import { useEffect, useId, useRef, useState } from "react";
import { energyView } from "../derive";
import type { Energy as EnergyData } from "../types";
import { Panel } from "../ui";
import styles from "./hud.module.css";

/** Bar energi (perkiraan kuota). Klik → penjelasan singkat. Emas bila ≤ 10% atau habis. */
export function Energy({ energy, nowMs }: { energy: EnergyData; nowMs: number }) {
  const view = energyView(energy, nowMs);
  const [open, setOpen] = useState(false);
  const id = useId();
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
    <div className={styles.energy} ref={root}>
      <button
        type="button"
        className={styles.energyButton}
        data-critical={view.critical ? "true" : undefined}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && open) {
            e.stopPropagation();
            setOpen(false);
          }
        }}
      >
        <span className={styles.energyTrack} aria-hidden="true">
          <span className={styles.energyFill} style={{ width: `${Math.round(view.level * 100)}%` }} />
        </span>
        <span>{view.label}</span>
      </button>
      {open && (
        <Panel id={id} role="note" className={styles.popover}>
          <p>
            Energi adalah <strong>perkiraan</strong> dari pemakaian 24 jam terakhir ({energy.runs24h} misi). Claude tidak
            memberi tahu sisa kuota yang pasti.
          </p>
          {view.limited ? (
            <p>Batas pemakaian sedang tercapai. Misi baru menunggu sampai energi pulih.</p>
          ) : (
            <p>Bila energi menipis, misi terjadwal bisa ditunda sampai pulih.</p>
          )}
        </Panel>
      )}
    </div>
  );
}
