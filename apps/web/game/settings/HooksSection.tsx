"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api, fmtDate } from "@/lib/client";
import { Button, Panel } from "../ui";
import { InlineConfirm, SectionHeader, StatusPill } from "./Controls";
import { DELIVERY_STATUS_LABEL, deliveryStatusTone, eventJobLabel } from "./helpers";
import type { DaemonJobDto, HookDto } from "./types";
import styles from "./settings.module.css";

interface RevealedSecret {
  secret: string;
  url: string;
  key: string;
  rotated: boolean;
}

const hookEndpoint = (persona: string, job: string) =>
  `/hooks/${encodeURIComponent(persona)}/${encodeURIComponent(job)}`;

export function HooksSection({
  onFeedback,
}: {
  onFeedback(text: string, kind?: "ok" | "info" | "warn" | "bad"): void;
}) {
  const [hooks, setHooks] = useState<HookDto[]>([]);
  const [jobs, setJobs] = useState<DaemonJobDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState("");
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<{ kind: "rotate" | "delete"; hook: HookDto } | null>(null);
  const [revealed, setRevealed] = useState<RevealedSecret | null>(null);

  const load = useCallback(async () => {
    try {
      const [h, j] = await Promise.all([api<HookDto[]>("GET", "/hooks"), api<DaemonJobDto[]>("GET", "/jobs")]);
      setHooks(h);
      setJobs(j);
      setError(null);
    } catch (e) {
      setError((e as Error).message || "Daftar pemicu belum bisa dimuat.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const candidates = jobs.filter(
    (j) => j.kind === "event" && !hooks.some((h) => h.persona === j.persona_id && h.job === j.id),
  );

  const createOrRotate = async (persona: string, job: string, rotate: boolean) => {
    const key = `${persona}/${job}`;
    setError(null);
    setBusyKey(key);
    setConfirmAction(null);
    try {
      const path = `${hookEndpoint(persona, job)}${rotate ? "/rotate" : ""}`;
      const res = await api<{ secret: string; url: string }>("POST", path, {});
      setRevealed({ secret: res.secret, url: res.url, key, rotated: rotate });
      if (!rotate) setSelected("");
      await load();
      onFeedback(
        rotate ? "Rahasia pemicu diganti. Simpan rahasia baru sekarang." : "Pemicu dibuat. Simpan rahasia sekarang.",
        "ok",
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusyKey(null);
    }
  };

  const removeHook = async (hook: HookDto) => {
    const key = `${hook.persona}/${hook.job}`;
    setError(null);
    setBusyKey(key);
    setConfirmAction(null);
    try {
      await api("DELETE", hookEndpoint(hook.persona, hook.job), {});
      if (revealed?.key === key) setRevealed(null);
      await load();
      onFeedback(`Pemicu ${hook.title} dihapus.`, "ok");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusyKey(null);
    }
  };

  const copyText = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      onFeedback(`${label} disalin.`, "info");
    } catch {
      setError(`Gagal menyalin ${label.toLowerCase()}. Pilih teks secara manual.`);
    }
  };

  return (
    <Panel as="section" id="pemicu" className={styles.section} aria-labelledby="sec-pemicu">
      <SectionHeader
        id="sec-pemicu"
        title="Bot & pemicu"
        help="Bangunkan persona secara otomatis saat layanan lain (mis. GitHub atau formulir) mengirim webhook."
      />

      {error && (
        <p className={styles.inlineError} role="alert">
          {error}
        </p>
      )}

      {revealed && (
        <div className={styles.secretBox} role="region" aria-label="Rahasia pemicu baru">
          <div className={styles.subCardHead}>
            <h3 className={styles.subTitle}>
              {revealed.rotated ? "Rahasia baru siap disimpan" : "Simpan rahasia pemicu sekarang"}
            </h3>
            <StatusPill tone="warn">Tampil sekali</StatusPill>
          </div>
          <p className={styles.secretWarn}>
            Rahasia ini hanya ditampilkan sekali dan tidak dapat dilihat lagi setelah ditutup. Simpan di layanan
            pengirim; jangan tulis di berkas persona.
          </p>
          <div className={styles.field}>
            <label htmlFor="pemicu-url-baru" className={styles.label}>
              Alamat lokal pemicu
            </label>
            <input id="pemicu-url-baru" readOnly className={`${styles.input} ${styles.monoInput}`} value={revealed.url} />
          </div>
          <div className={styles.field}>
            <label htmlFor="pemicu-rahasia-baru" className={styles.label}>
              Rahasia verifikasi
            </label>
            <textarea
              id="pemicu-rahasia-baru"
              readOnly
              rows={2}
              className={styles.textarea}
              value={revealed.secret}
              spellCheck={false}
              autoComplete="off"
            />
          </div>
          <div className={styles.actions}>
            <Button variant="primary" size="sm" onClick={() => copyText(revealed.secret, "Rahasia pemicu")}>
              Salin rahasia
            </Button>
            <Button variant="ghost" size="sm" onClick={() => copyText(revealed.url, "Alamat pemicu")}>
              Salin alamat
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setRevealed(null)}>
              Sudah disimpan, tutup
            </Button>
          </div>
        </div>
      )}

      <div className={styles.subCard}>
        <h3 className={styles.subTitle}>Buat pemicu baru</h3>
        {candidates.length > 0 ? (
          <>
            <div className={styles.field}>
              <label htmlFor="pemicu-pilih-misi" className={styles.label}>
                Misi pemicu kejadian
              </label>
              <select
                id="pemicu-pilih-misi"
                className={styles.select}
                value={selected}
                onChange={(e) => setSelected(e.target.value)}
              >
                <option value="">Pilih misi…</option>
                {candidates.map((j) => (
                  <option key={`${j.persona_id}/${j.id}`} value={`${j.persona_id}/${j.id}`}>
                    {eventJobLabel(j)}
                    {j.enabled ? "" : " (nonaktif)"}
                  </option>
                ))}
              </select>
            </div>
            <div className={styles.actions}>
              <Button
                variant="primary"
                size="sm"
                disabled={!selected || busyKey !== null}
                onClick={() => {
                  const [p, j] = selected.split("/");
                  if (p && j) void createOrRotate(p, j, false);
                }}
              >
                Buat pemicu
              </Button>
            </div>
          </>
        ) : (
          <p className={styles.helpText}>
            {loading
              ? "Memuat daftar misi…"
              : "Belum ada misi pemicu yang belum terhubung. Tambahkan misi bertipe pemicu kejadian pada persona terlebih dahulu."}
          </p>
        )}
      </div>

      {!loading && hooks.length === 0 ? (
        <p className={styles.inlineInfo}>Belum ada pemicu aktif.</p>
      ) : (
        <ul className={styles.itemList} aria-label="Daftar pemicu terdaftar">
          {hooks.map((hook) => {
            const key = `${hook.persona}/${hook.job}`;
            const latest = hook.deliveries[0];
            const isConfirming = confirmAction?.hook.persona === hook.persona && confirmAction?.hook.job === hook.job;
            return (
              <li key={key} className={styles.subCard}>
                <div className={styles.subCardHead}>
                  <div className={styles.itemMeta}>
                    <div className={styles.itemTitleRow}>
                      <span className={styles.itemName}>{eventJobLabel({ persona_id: hook.persona, persona_name: jobs.find((j) => j.persona_id === hook.persona)?.persona_name, id: hook.job, title: hook.title })}</span>
                      <StatusPill tone={hook.enabled ? "ok" : "muted"}>
                        {hook.enabled ? "Aktif" : "Nonaktif"}
                      </StatusPill>
                      {latest && (
                        <StatusPill tone={deliveryStatusTone(latest.status)}>
                          Terakhir: {DELIVERY_STATUS_LABEL[latest.status] ?? latest.status}
                        </StatusPill>
                      )}
                    </div>
                    <span className={styles.monoMeta}>
                      {hook.persona} / {hook.job}
                    </span>
                  </div>
                  <div className={styles.actions}>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={busyKey === key}
                      onClick={() => setConfirmAction({ kind: "rotate", hook })}
                    >
                      Putar rahasia
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className={styles.dangerGhost}
                      disabled={busyKey === key}
                      onClick={() => setConfirmAction({ kind: "delete", hook })}
                    >
                      Hapus
                    </Button>
                  </div>
                </div>

                <span className={styles.monoMeta}>{hook.url}</span>

                {isConfirming && confirmAction && (
                  <InlineConfirm
                    message={
                      confirmAction.kind === "rotate"
                        ? "Putar rahasia pemicu ini? Rahasia lama langsung tidak berlaku sehingga layanan pengirim perlu diperbarui."
                        : `Hapus pemicu ${hook.title}? Pengiriman berikutnya akan ditolak, tetapi riwayat misi tetap tersimpan.`
                    }
                    confirmLabel={confirmAction.kind === "rotate" ? "Ya, putar rahasia" : "Ya, hapus pemicu"}
                    busy={busyKey === key}
                    onConfirm={() =>
                      confirmAction.kind === "rotate"
                        ? void createOrRotate(hook.persona, hook.job, true)
                        : void removeHook(hook)
                    }
                    onCancel={() => setConfirmAction(null)}
                  />
                )}

                <details className={styles.deliveriesDetails}>
                  <summary className={styles.deliveriesSummary}>
                    Riwayat pengiriman terakhir ({hook.deliveries.length})
                  </summary>
                  {hook.deliveries.length > 0 ? (
                    <ul className={styles.deliveriesList}>
                      {hook.deliveries.map((d) => (
                        <li key={d.id} className={styles.deliveryRow}>
                          <span>
                            {fmtDate(d.received_at)} — {DELIVERY_STATUS_LABEL[d.status] ?? d.status}
                          </span>
                          {d.run_id && (
                            <Link href={`/log/${d.run_id}`} className={styles.inlineLink} prefetch={false}>
                              Laporan #{d.run_id}
                            </Link>
                          )}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className={styles.helpText}>Belum ada kejadian yang masuk.</p>
                  )}
                </details>
              </li>
            );
          })}
        </ul>
      )}

      <p className={styles.inlineInfo}>
        Untuk menerima webhook dari internet, nyalakan <code className={styles.codeInline}>tailscale funnel</code>{" "}
        hanya untuk jalur <code className={styles.codeInline}>/hooks/</code> (jangan buka{" "}
        <code className={styles.codeInline}>/api/</code>). Periksa statusnya di{" "}
        <Link href="/mesin/setup" className={styles.inlineLink} prefetch={false}>
          Pemeriksaan sistem
        </Link>
        .
      </p>
    </Panel>
  );
}
