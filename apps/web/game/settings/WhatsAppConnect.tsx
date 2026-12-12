"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/client";
import { Button } from "../ui";
import { InlineConfirm, StatusPill } from "./Controls";
import styles from "./settings.module.css";
import type { WhatsAppDto } from "./types";
import { WHATSAPP_STEPS, watchWhatsapp, whatsappPanel } from "./whatsapp";

/** Sambungkan atau putuskan WhatsApp. Dipakai di Pengaturan dan Ruang mesin. */
export function WhatsAppConnect({
  enabled,
  allowlistEmpty,
  onChanged,
}: {
  enabled: boolean;
  allowlistEmpty: boolean;
  onChanged(): unknown;
}) {
  const [view, setView] = useState<WhatsAppDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const latest = useRef(0);

  const load = useCallback(async () => {
    const turn = ++latest.current;
    try {
      const next = await api<WhatsAppDto>("GET", "/channels/whatsapp/qr");
      if (turn !== latest.current) return; // jawaban lama jangan menimpa kode baru
      setView(next);
      setError(null);
    } catch (e) {
      if (turn === latest.current) setError((e as Error).message);
    }
  }, []);

  useEffect(() => watchWhatsapp(() => void load()), [load]);
  useEffect(() => void load(), [load, enabled]);
  // Cadangan bila event terlewat: cek sekali saat kode yang tampil habis masanya.
  useEffect(() => {
    if (!view?.expiresAt) return;
    const t = setTimeout(() => void load(), Math.max(1_000, Date.parse(view.expiresAt) - Date.now() + 1_000));
    return () => clearTimeout(t);
  }, [view, load]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await action();
      await load();
      await onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const connect = () => run(async () => void (await api("POST", "/channels/whatsapp/connect", {})));
  const disconnect = () =>
    run(async () => {
      const { unlinked } = await api<{ unlinked: boolean }>("POST", "/channels/whatsapp/logout", {});
      setConfirming(false);
      if (!unlinked) setNotice("Sesi di Mac ini sudah dihapus, tetapi HP tidak bisa dihubungi. Hapus juga perangkat Claudia di Perangkat tertaut pada HP.");
    });

  const panel = view && whatsappPanel(view);
  return (
    <div className={styles.waConnect}>
      {view && panel && (
        <div className={styles.waStatus} role="status" aria-live="polite">
          <StatusPill tone={panel.tone}>{panel.label}</StatusPill>
          <span className={styles.helpText}>{view.message}</span>
        </div>
      )}
      {view?.qrDataUrl && panel?.showQr && (
        <div className={styles.waPairing}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className={styles.waQr} src={view.qrDataUrl} width={264} height={264} alt="Kode QR untuk menautkan WhatsApp" />
          <ol className={styles.waSteps}>
            {WHATSAPP_STEPS.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        </div>
      )}
      {view?.status === "tersambung" && allowlistEmpty && (
        <p className={styles.helpText}>Isi nomor HP-mu di “Nomor yang diizinkan” agar Claudia mau membalas pesanmu.</p>
      )}
      {notice && <p className={styles.helpText} role="status">{notice}</p>}
      {error && <p className={styles.inlineError} role="alert">{error}</p>}
      {confirming ? (
        <InlineConfirm
          message="Putuskan WhatsApp? Claudia dilepas dari HP dan sesi di Mac ini dihapus. Untuk menyambung lagi, kamu perlu memindai kode baru."
          confirmLabel="Ya, putuskan"
          busy={busy}
          onConfirm={() => void disconnect()}
          onCancel={() => setConfirming(false)}
        />
      ) : (
        <div className={styles.actions}>
          {panel?.canConnect && (
            <Button variant="primary" size="sm" disabled={busy} onClick={() => void connect()}>
              {busy ? "Menyiapkan…" : "Sambungkan WhatsApp"}
            </Button>
          )}
          {panel?.canDisconnect && (
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => setConfirming(true)}>
              Putuskan
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
