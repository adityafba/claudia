"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { Panel } from "../ui";
import styles from "./hud.module.css";

/** Menu jeda (Esc): Lanjutkan · Pengaturan · Ruang mesin · Keluar. Fokus terkunci di dalam dialog. */
export function PauseMenu({ onClose }: { onClose(): void }) {
  const router = useRouter();
  const box = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(null);

  useEffect(() => {
    opener.current = document.activeElement;
    box.current?.querySelector<HTMLElement>("button")?.focus();
    return () => {
      if (opener.current instanceof HTMLElement) opener.current.focus();
    };
  }, []);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key !== "Tab" && e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const items = Array.from(box.current?.querySelectorAll<HTMLElement>("button") ?? []);
    if (!items.length) return;
    const i = items.indexOf(document.activeElement as HTMLElement);
    const back = e.key === "ArrowUp" || (e.key === "Tab" && e.shiftKey);
    e.preventDefault();
    items[(i + (back ? -1 : 1) + items.length) % items.length]?.focus();
  };

  const logout = async () => {
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      window.location.href = "/login";
    }
  };

  return (
    <div className={styles.scrim} onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <Panel
        className={styles.pause}
        role="dialog"
        aria-modal="true"
        aria-labelledby="jeda-judul"
        onKeyDown={onKeyDown}
      >
        <div ref={box} className={styles.pauseInner}>
          <h2 id="jeda-judul" className={styles.pauseTitle}>
            Jeda
          </h2>
          <button type="button" className={styles.pauseItem} onClick={onClose}>
            Lanjutkan
          </button>
          <button type="button" className={styles.pauseItem} onClick={() => router.push("/mesin/pengaturan")}>
            Pengaturan
          </button>
          <button type="button" className={styles.pauseItem} onClick={() => router.push("/mesin")}>
            Ruang mesin
          </button>
          <button type="button" className={styles.pauseItem} onClick={logout}>
            Keluar
          </button>
        </div>
      </Panel>
    </div>
  );
}
