"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { fmtDate } from "@/lib/client";
import { Button, Panel } from "../ui";
import { InlineConfirm, SectionHeader, StatusPill, SwitchRow } from "./Controls";
import { fetchDaemon, formatUpdateVersion } from "./helpers";
import type { UpdateStatusDto } from "./types";
import styles from "./settings.module.css";
import { UpdateSourceField } from "./UpdateSourceField";

export function UpdateSection({
  onFeedback,
}: {
  onFeedback(text: string, kind?: "ok" | "info" | "warn" | "bad"): void;
}) {
  const [data, setData] = useState<UpdateStatusDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [polling, setPolling] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmKind, setConfirmKind] = useState<"apply" | "rollback" | null>(null);
  const applyingRef = useRef(false);

  const load = useCallback(async () => {
    try {
      const res = await fetchDaemon<UpdateStatusDto>("GET", "/update");
      if (!res.ok) {
        if (res.status === 404) {
          setUnavailable(true);
          setError(null);
          setPolling(false);
          return;
        }
        // Saat pembaruan berjalan, daemon dimulai ulang sebentar: 502/503 dianggap wajar.
        if (applyingRef.current) {
          setReconnecting(true);
          return;
        }
        setError(res.error);
        return;
      }
      setUnavailable(false);
      setReconnecting(false);
      setError(null);
      setData(res.data);
      const isApplying = res.data.state.state === "applying";
      applyingRef.current = isApplying;
      setPolling(isApplying);
    } catch {
      if (applyingRef.current) {
        setReconnecting(true);
      } else {
        setError("Status pembaruan belum bisa dihubungi.");
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!polling) return;
    const t = setInterval(() => {
      void load();
    }, 2000);
    return () => clearInterval(t);
  }, [polling, load]);

  const applying = data?.state.state === "applying" || polling;

  const saveUpdateSettings = async (patch: Record<string, unknown>, message: string) => {
    setError(null);
    setBusy(true);
    try {
      const res = await fetchDaemon<UpdateStatusDto>("PUT", "/update/settings", patch);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setData(res.data);
      onFeedback(message, "ok");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const checkNow = async () => {
    setError(null);
    setBusy(true);
    try {
      const res = await fetchDaemon<UpdateStatusDto & { error: string | null }>("POST", "/update/check", {});
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setData(res.data);
      if (res.data.error) {
        setError(res.data.error);
      } else {
        onFeedback(
          res.data.available && res.data.latest
            ? `Pembaruan tersedia: ${formatUpdateVersion(res.data.latest)}.`
            : "Claudia sudah memakai versi terbaru.",
          res.data.available ? "info" : "ok",
        );
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const startAction = async (kind: "apply" | "rollback") => {
    setError(null);
    setConfirmKind(null);
    setBusy(true);
    try {
      const res = await fetchDaemon<{ state: string; message: string }>(
        "POST",
        kind === "apply" ? "/update/apply" : "/update/rollback",
        {},
      );
      if (!res.ok) {
        setError(res.error);
        return;
      }
      applyingRef.current = true;
      setPolling(true);
      onFeedback(
        kind === "apply" ? "Pembaruan dimulai. Layanan akan dimulai ulang sebentar." : "Pengembalian versi dimulai.",
        "info",
      );
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const busyCount = data ? data.busy.running + data.busy.waitingApproval : 0;

  return (
    <Panel as="section" id="pembaruan" className={styles.section} aria-labelledby="sec-pembaruan">
      <SectionHeader
        id="sec-pembaruan"
        title="Pembaruan"
        help="Periksa dan pasang versi baru Claudia dengan aman. Versi lama selalu disimpan sebagai cadangan."
        badge={
          data ? (
            <StatusPill tone={data.available ? "warn" : "ok"}>
              v{data.current.version}
              {data.current.commit ? ` · ${data.current.commit.slice(0, 7)}` : ""}
            </StatusPill>
          ) : undefined
        }
      />

      {unavailable ? (
        <p className={styles.inlineInfo}>
          Fitur pembaruan belum tersedia pada versi daemon yang sedang berjalan.
        </p>
      ) : loading ? (
        <p className={styles.helpText} role="status">
          Memeriksa status pembaruan…
        </p>
      ) : !data ? (
        <p className={styles.inlineError} role="alert">
          {error ?? "Status pembaruan belum bisa dimuat."}
        </p>
      ) : (
        <>
          {applying && (
            <div className={styles.inlineWarn} role="status" aria-live="polite">
              <strong>
                {data.state.action === "rollback" ? "Mengembalikan versi sebelumnya…" : "Memperbarui Claudia…"}
              </strong>{" "}
              {data.state.message}
              <p className={styles.helpText} style={{ marginTop: 6 }}>
                {reconnecting
                  ? "Claudia sedang memulai ulang; halaman ini akan tersambung lagi sendiri. "
                  : ""}
                Jangan matikan Mac mini. Jika gagal, versi lama tetap dipakai.
              </p>
            </div>
          )}

          {!applying && data.state.state === "done" && data.state.message && (
            <p className={styles.inlineInfo} role="status">
              {data.state.message}
            </p>
          )}
          {!applying && data.state.state === "failed" && (
            <p className={styles.inlineError} role="alert">
              Pembaruan gagal: {data.state.message}. Versi lama tetap dipakai.
            </p>
          )}
          {error && (
            <p className={styles.inlineError} role="alert">
              {error}
            </p>
          )}

          <UpdateSourceField url={data.source.url} disabled={applying || busy} onSaved={load} />
          {!data.source.configured ? (
            <div className={styles.inlineWarn}>
              Isi sumber pembaruan di atas, lalu tekan Simpan sumber.
            </div>
          ) : (
            <>
              <div className={styles.fieldGrid}>
                <div className={styles.field}>
                  <label htmlFor="pembaruan-kanal" className={styles.label}>
                    Kanal pembaruan
                  </label>
                  <select
                    id="pembaruan-kanal"
                    className={styles.select}
                    value={data.channel}
                    disabled={applying || busy}
                    onChange={(e) =>
                      void saveUpdateSettings(
                        { channel: e.target.value },
                        e.target.value === "stable" ? "Kanal pembaruan: rilis stabil." : "Kanal pembaruan: terbaru (main).",
                      )
                    }
                  >
                    <option value="stable">Rilis stabil (disarankan)</option>
                    <option value="main">Terbaru / main (untuk uji coba)</option>
                  </select>
                  <p className={styles.helpText}>Rilis stabil hanya memasang versi yang sudah diberi nomor rilis.</p>
                </div>

                <div className={styles.field}>
                  <span className={styles.label}>Terakhir diperiksa</span>
                  <span className={styles.monoMeta}>
                    {data.lastCheckedAt ? fmtDate(data.lastCheckedAt) : "Belum pernah"}
                  </span>
                  <p className={styles.helpText}>
                    {data.available && data.latest
                      ? `Tersedia versi ${formatUpdateVersion(data.latest)}.`
                      : "Claudia memeriksa otomatis sekali sehari pada dini hari."}
                  </p>
                </div>
              </div>

              <div className={styles.switchGroup}>
                <SwitchRow
                  label="Periksa pembaruan otomatis tiap hari"
                  description="Claudia mengecek versi baru di dini hari lalu memberi tahu lewat kanal chat."
                  checked={data.autoCheck}
                  disabled={applying || busy}
                  onChange={(next) =>
                    void saveUpdateSettings(
                      { autoCheck: next },
                      next ? "Pemeriksaan otomatis dinyalakan." : "Pemeriksaan otomatis dimatikan.",
                    )
                  }
                />
                <SwitchRow
                  label="Pasang otomatis di jam sepi"
                  description="Hanya berjalan pukul 03.30–06.00 saat tidak ada misi berjalan atau menunggu keputusan."
                  checked={data.autoInstall}
                  disabled={applying || busy}
                  onChange={(next) =>
                    void saveUpdateSettings(
                      { autoInstall: next },
                      next ? "Pemasangan otomatis dinyalakan." : "Pemasangan otomatis dimatikan.",
                    )
                  }
                />
              </div>

              {data.checkError && (
                <p className={styles.inlineWarn}>Pemeriksaan terakhir gagal: {data.checkError}</p>
              )}

              {data.available && data.latest && (
                <div className={styles.subCard}>
                  <div className={styles.itemTitleRow}>
                    <StatusPill tone="warn">Pembaruan tersedia</StatusPill>
                    <span className={styles.itemName}>{formatUpdateVersion(data.latest)}</span>
                  </div>
                  {data.notes.length > 0 && (
                    <ul className={styles.notesList}>
                      {data.notes.map((n, i) => (
                        <li key={i}>{n}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </>
          )}

          {confirmKind === "apply" && (
            <InlineConfirm
              message={`Perbarui Claudia ke ${data.latest ? formatUpdateVersion(data.latest) : "versi terbaru"}? Claudia dibangun dan diuji dulu di ruang terpisah; layanan dimulai ulang sebentar.${
                busyCount > 0
                  ? ` Perhatian: ${data.busy.running} misi sedang berjalan dan ${data.busy.waitingApproval} menunggu keputusan — misi berjalan akan terputus.`
                  : ""
              }`}
              confirmLabel="Ya, perbarui sekarang"
              busy={busy}
              onConfirm={() => void startAction("apply")}
              onCancel={() => setConfirmKind(null)}
            />
          )}

          {confirmKind === "rollback" && (
            <InlineConfirm
              message={`Kembali ke versi sebelumnya (v${data.previous?.version ?? "?"})? Layanan akan dimulai ulang sebentar.`}
              confirmLabel="Ya, kembali ke versi sebelumnya"
              busy={busy}
              onConfirm={() => void startAction("rollback")}
              onCancel={() => setConfirmKind(null)}
            />
          )}

          <div className={styles.actions}>
            <Button
              variant="ghost"
              size="sm"
              disabled={applying || busy || !data.source.configured}
              onClick={() => void checkNow()}
            >
              {busy && !applying ? "Memeriksa…" : "Periksa sekarang"}
            </Button>
            {data.available && (
              <Button
                variant="primary"
                size="sm"
                disabled={applying || busy}
                onClick={() => setConfirmKind("apply")}
              >
                Perbarui sekarang
              </Button>
            )}
            {data.canRollback && (
              <Button
                variant="ghost"
                size="sm"
                disabled={applying || busy}
                onClick={() => setConfirmKind("rollback")}
              >
                Kembali ke versi sebelumnya
              </Button>
            )}
          </div>
        </>
      )}
    </Panel>
  );
}
