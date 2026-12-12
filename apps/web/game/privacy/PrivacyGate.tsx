"use client";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/client";
import { Button } from "../ui";
import { needsPrivacyGate } from "./helpers";
import { PrivacyNotice } from "./PrivacyNotice";
import type { PrivacyStatusDto } from "./types";
import styles from "./privacy.module.css";

/**
 * Ditampilkan sekali saat pemilik pertama kali masuk (setup): penjelasan apa yang tetap di Mac dan apa yang dikirim
 * ke AI. Hilang setelah "Saya mengerti"; sesudah itu bisa dibaca lagi di Pengaturan → Keamanan.
 * Bila statusnya tidak bisa dimuat, gerbang tidak menghalangi pemakaian.
 */
export function PrivacyGate() {
  const [status, setStatus] = useState<PrivacyStatusDto | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const open = needsPrivacyGate(status);

  useEffect(() => {
    let live = true;
    api<PrivacyStatusDto>("GET", "/privacy")
      .then((s) => live && setStatus(s))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    // Fokus pindah ke dialog supaya pembaca layar membacakan judulnya; isi tetap bisa digulir dengan papan ketik.
    if (open) dialog.current?.focus();
  }, [open]);

  if (!open || !status) return null;

  async function acknowledge() {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ acknowledgedAt: string }>("POST", "/privacy/ack", {});
      setStatus((s) => (s ? { ...s, acknowledgedAt: r.acknowledgedAt } : s));
    } catch (e) {
      setError((e as Error).message || "Belum tersimpan. Coba lagi.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.scrim}>
      <div ref={dialog} className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="privasi-judul" tabIndex={-1}>
        <div className={styles.dialogHead}>
          <p className={styles.eyebrow}>Sebelum mulai</p>
          <h2 id="privasi-judul" className={styles.dialogTitle}>
            {status.notice.title}
          </h2>
        </div>
        <div className={styles.dialogBody} tabIndex={0} role="region" aria-label="Penjelasan privasi">
          <PrivacyNotice notice={status.notice} commandPersonas={status.commandPersonas} />
        </div>
        <div className={styles.dialogFoot}>
          {error ? (
            <p className={styles.error} role="alert">
              {error}
            </p>
          ) : (
            <p className={styles.footNote}>Penjelasan ini selalu bisa dibaca lagi di Pengaturan, bagian Keamanan.</p>
          )}
          <Button variant="primary" disabled={busy} onClick={() => void acknowledge()}>
            {busy ? "Menyimpan…" : "Saya mengerti"}
          </Button>
        </div>
      </div>
    </div>
  );
}
