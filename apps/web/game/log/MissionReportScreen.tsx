"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import { api, fmtDate } from "@/lib/client";
import { resolveColorKey } from "../layout";
import { useGalaxy } from "../store";
import { Button, ConnectionIndicator, Logo, Panel, ReducedMotionToggle, Transmissions } from "../ui";
import {
  approvalStatusLabel,
  approvalStatusTone,
  formatDurationId,
  formatEnergyTokensId,
  formatStepKindLabel,
  formatStepText,
  humanizeJobId,
  isCancellableStatus,
  isLiveStatus,
  mergeRunSteps,
  phaseBadgeLabel,
  resolveStatusLabel,
  shortMissionSummary,
  sourceLabelId,
  statusTone,
} from "./helpers";
import { connectRunStream, type RunStreamState } from "./runStream";
import type { RunDetailResponseDto, RunStepDto } from "./types";
import styles from "./log.module.css";

interface PersonaOptionDto {
  id: string;
  name: string;
  rolePack?: string;
}

export interface MissionReportScreenProps {
  /** `null` bila parameter id di URL bukan angka bulat positif. */
  id: number | null;
}

export function MissionReportScreen({ id }: MissionReportScreenProps) {
  const galaxy = useGalaxy((s) => s.galaxy);

  const [detail, setDetail] = useState<RunDetailResponseDto | null>(null);
  const [streamSteps, setStreamSteps] = useState<RunStepDto[]>([]);
  const [streamState, setStreamState] = useState<RunStreamState | null>(null);
  const [loading, setLoading] = useState(id !== null);
  const [error, setError] = useState<string | null>(null);
  const [personaInfo, setPersonaInfo] = useState<{ name: string; rolePack: string } | null>(null);

  const [confirmCancel, setConfirmCancel] = useState(false);
  const [canceling, setCanceling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);

  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const loadDetail = useCallback(async () => {
    if (id === null) return;
    setError(null);
    try {
      const res = await api<RunDetailResponseDto>("GET", `/runs/${id}`);
      setDetail(res);
    } catch (e) {
      setError((e as Error).message || "Laporan misi belum bisa dimuat.");
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    setDetail(null);
    setStreamSteps([]);
    setStreamState(null);
    setConfirmCancel(false);
    setCancelError(null);
    if (id === null) {
      setLoading(false);
      return;
    }
    setLoading(true);
    void loadDetail();
  }, [id, loadDetail]);

  const run = detail?.run ?? null;
  const runStatus = run?.status ?? null;
  const runPersonaId = run?.persona_id ?? null;

  // Lengkapi nama & warna kelas persona dari store galaksi atau API.
  useEffect(() => {
    if (!runPersonaId) return;
    const fromGalaxy = galaxy?.personas.find((p) => p.id === runPersonaId);
    if (fromGalaxy) {
      setPersonaInfo({ name: fromGalaxy.name || fromGalaxy.id, rolePack: fromGalaxy.rolePack });
      return;
    }
    let cancelled = false;
    api<PersonaOptionDto[]>("GET", "/personas")
      .then((list) => {
        if (cancelled) return;
        const found = list.find((p) => p.id === runPersonaId);
        if (found) {
          setPersonaInfo({ name: found.name || found.id, rolePack: found.rolePack ?? "umum" });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [runPersonaId, galaxy]);

  // Hubungkan SSE `/api/d/runs/:id/stream` selama misi masih berjalan/aktif; berhenti otomatis saat `finished`.
  const shouldStream = id !== null && runStatus !== null && isLiveStatus(runStatus);
  useEffect(() => {
    if (!shouldStream || id === null) return;
    const stop = connectRunStream(id, {
      onState: (s) => setStreamState(s),
      onReset: () => setStreamSteps([]),
      onStep: (step) => setStreamSteps((prev) => [...prev, step]),
      onStarted: () => {
        void loadDetail();
      },
      onFinished: () => {
        void loadDetail();
      },
    });
    return () => {
      stop();
    };
  }, [id, shouldStream, loadDetail]);

  // Detak jam tiap 1 detik selama run masih `running` agar durasi terus diperbarui.
  useEffect(() => {
    if (runStatus !== "running") return;
    setNowMs(Date.now());
    const t = setInterval(() => setNowMs(Date.now()), 1_000);
    return () => clearInterval(t);
  }, [runStatus]);

  const steps = useMemo(
    () => mergeRunSteps(detail?.steps ?? [], streamSteps),
    [detail?.steps, streamSteps],
  );

  const resolvedJobTitle = useMemo(() => {
    if (!run?.job_id) return null;
    const fromGalaxy = galaxy?.personas
      .find((p) => p.id === run.persona_id)
      ?.jobs.find((j) => j.id === run.job_id)?.title;
    return fromGalaxy?.trim() || humanizeJobId(run.job_id);
  }, [run, galaxy]);

  async function handleCancelRun() {
    if (!run || canceling) return;
    setCanceling(true);
    setCancelError(null);
    try {
      await api("POST", `/runs/${run.id}/cancel`, {});
      setConfirmCancel(false);
      await loadDetail();
    } catch (e) {
      setCancelError((e as Error).message || "Misi belum bisa dihentikan.");
    } finally {
      setCanceling(false);
    }
  }

  const personaName = personaInfo?.name ?? run?.persona_id ?? "—";
  const personaColor = `var(--color-class-${resolveColorKey(personaInfo?.rolePack ?? "umum")})`;
  const phaseLabel = run ? phaseBadgeLabel(run.phase) : null;
  const cancellable = run ? isCancellableStatus(run.status) : false;

  return (
    <div className={styles.shell}>
      <Transmissions />

      <header className={styles.topBar}>
        <div className={styles.topLeft}>
          <Link href="/peta" className={styles.backLink}>
            <span aria-hidden="true">←</span>
            <span>Peta</span>
          </Link>
          <span className={styles.brandMark}>
            <Logo size={22} />
          </span>
        </div>
        <div className={styles.topRight}>
          <ConnectionIndicator />
          <ReducedMotionToggle />
        </div>
      </header>

      <main className={`${styles.main} ${styles.reportMain}`}>
        <Link href="/log" className={styles.breadcrumb}>
          <span aria-hidden="true">←</span>
          <span>Semua log misi</span>
        </Link>

        {id === null ? (
          <Panel className={styles.emptyState}>
            Nomor laporan misi tidak valid. Kembali ke daftar log misi untuk memilih laporan yang tersedia.
          </Panel>
        ) : error && !run ? (
          <div className={`${styles.notice} ${styles.noticeErr}`} role="alert">
            <span>{error}</span>
            <Button variant="ghost" size="sm" onClick={() => void loadDetail()}>
              Coba lagi
            </Button>
          </div>
        ) : loading || !run ? (
          <Panel className={styles.emptyState} role="status">
            Memuat laporan misi…
          </Panel>
        ) : (
          <>
            <section className={styles.pageHeader} aria-labelledby="laporan-title">
              <p className={styles.eyebrow}>Laporan Misi #{run.id}</p>
              <div className={styles.headingRow}>
                <h1 id="laporan-title" className={styles.heading}>
                  {resolvedJobTitle ?? shortMissionSummary(run, null, 72).title}
                </h1>
                <div className={styles.headerActions}>
                  {shouldStream && streamState === "langsung" && (
                    <span className={styles.livePill} role="status">
                      <span className={styles.liveDot} aria-hidden="true" />
                      <span>Siaran langsung</span>
                    </span>
                  )}
                  <span className={styles.statusBadge} data-tone={statusTone(run.status)}>
                    {resolveStatusLabel(run.status, run.status_label)}
                  </span>
                  {phaseLabel && <span className={styles.phaseTag}>{phaseLabel}</span>}
                </div>
              </div>

              {run.parent_run_id && (
                <p className={styles.subtitle}>
                  Lanjutan dari{" "}
                  <Link href={`/log/${run.parent_run_id}`} style={{ color: "var(--color-teal-300)" }}>
                    laporan misi #{run.parent_run_id}
                  </Link>{" "}
                  setelah keputusan disetujui.
                </p>
              )}

              {cancellable && (
                <div className={styles.headerActions} style={{ marginTop: "var(--space-1)" }}>
                  {confirmCancel ? (
                    <>
                      <span className={styles.countMeta}>Hentikan misi ini sekarang?</span>
                      <button
                        type="button"
                        className={styles.dangerButton}
                        disabled={canceling}
                        onClick={() => void handleCancelRun()}
                      >
                        {canceling ? "Menghentikan…" : "Ya, hentikan"}
                      </button>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={canceling}
                        onClick={() => setConfirmCancel(false)}
                      >
                        Batal
                      </Button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className={styles.dangerButton}
                      onClick={() => setConfirmCancel(true)}
                    >
                      Hentikan misi
                    </button>
                  )}
                </div>
              )}
            </section>

            {cancelError && (
              <div className={`${styles.notice} ${styles.noticeErr}`} role="alert">
                {cancelError}
              </div>
            )}

            {run.error && (
              <div className={`${styles.notice} ${styles.noticeErr}`} role="alert">
                <span>Kendala: {run.error}</span>
              </div>
            )}

            {/* Ringkasan 4 metrik utama */}
            <section className={styles.statsGrid} aria-label="Ringkasan laporan misi">
              <Panel className={styles.statCard}>
                <p className={styles.statLabel}>Persona</p>
                <p
                  className={styles.statValue}
                  style={{ "--persona-color": personaColor } as CSSProperties}
                >
                  <span className={styles.personaCell}>
                    <span className={styles.personaDot} aria-hidden="true" />
                    <span>{personaName}</span>
                  </span>
                </p>
                <p className={styles.statSub}>{sourceLabelId(run.source)}</p>
              </Panel>

              <Panel className={styles.statCard}>
                <p className={styles.statLabel}>Durasi</p>
                <p className={styles.statValue}>
                  {formatDurationId(run.started_at, run.finished_at, run.status === "running" ? nowMs : undefined)}
                </p>
                <p className={styles.statSub}>
                  Percobaan {run.attempt} dari {run.max_retries + 1}
                </p>
              </Panel>

              <Panel className={styles.statCard}>
                <p className={styles.statLabel}>Energi terpakai</p>
                <p className={styles.statValue}>{formatEnergyTokensId(run.tokens_in, run.tokens_out)}</p>
                <p className={styles.statSub}>Perkiraan pemakaian</p>
              </Panel>

              <Panel className={styles.statCard}>
                <p className={styles.statLabel}>Waktu</p>
                <p className={styles.statValue}>{fmtDate(run.created_at)}</p>
                <p className={styles.statSub}>
                  {run.finished_at ? `Selesai ${fmtDate(run.finished_at)}` : run.started_at ? "Sedang berlangsung" : "Menunggu giliran"}
                </p>
              </Panel>
            </section>

            {/* Keputusan terkait */}
            {detail && detail.approvals.length > 0 && (
              <Panel as="section" className={styles.sectionPanel} aria-labelledby="laporan-approvals-heading">
                <div className={styles.sectionHeadingRow}>
                  <h2 id="laporan-approvals-heading" className={styles.sectionHeading}>
                    Keputusan terkait
                  </h2>
                  <span className={styles.countMeta}>{detail.approvals.length} permintaan</span>
                </div>
                <ul className={styles.approvalList}>
                  {detail.approvals.map((a) => {
                    const isPending = a.status === "pending";
                    return (
                      <li key={a.id} className={styles.approvalCard} data-pending={isPending ? "true" : "false"}>
                        <div className={styles.approvalInfo}>
                          <p className={styles.approvalTitle}>
                            #{a.id} · {a.action}
                          </p>
                          <div>
                            <span className={styles.statusBadge} data-tone={approvalStatusTone(a.status)}>
                              {approvalStatusLabel(a.status)}
                            </span>
                          </div>
                        </div>
                        <Link
                          href={`/keputusan/${a.id}`}
                          className={styles.approvalLink}
                          data-pending={isPending ? "true" : "false"}
                        >
                          {isPending ? "Putuskan sekarang →" : "Lihat keputusan →"}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </Panel>
            )}

            {/* Perintah */}
            <Panel as="section" className={styles.sectionPanel} aria-labelledby="laporan-prompt-heading">
              <h2 id="laporan-prompt-heading" className={styles.sectionHeading}>
                Perintah
              </h2>
              <p className={styles.textBlock}>{run.prompt}</p>
            </Panel>

            {/* Hasil akhir */}
            {run.result_text && (
              <Panel as="section" className={styles.sectionPanel} aria-labelledby="laporan-result-heading">
                <h2 id="laporan-result-heading" className={styles.sectionHeading}>
                  Hasil
                </h2>
                <p className={styles.textBlock}>{run.result_text}</p>
              </Panel>
            )}

            {/* Linimasa langkah kru */}
            <Panel as="section" className={styles.sectionPanel} aria-labelledby="laporan-steps-heading">
              <div className={styles.sectionHeadingRow}>
                <h2 id="laporan-steps-heading" className={styles.sectionHeading}>
                  Linimasa langkah kru
                </h2>
                <span className={styles.countMeta} aria-live="polite">
                  {steps.length} langkah
                  {shouldStream && streamState === "terputus" ? " · menyambung ulang…" : ""}
                </span>
              </div>

              {steps.length === 0 ? (
                <p className={styles.emptyState}>
                  {shouldStream
                    ? "Menunggu langkah pertama dari kru…"
                    : "Belum ada catatan langkah untuk misi ini."}
                </p>
              ) : (
                <ol className={styles.timeline} aria-label="Urutan langkah kru">
                  {steps.map((step, idx) => {
                    const isMono = step.kind === "tool" || step.kind === "hasil" || step.kind === "sistem";
                    return (
                      <li key={`${idx}-${step.kind}`} className={styles.timelineItem}>
                        <div className={styles.timelineRail} aria-hidden="true">
                          <span className={styles.stepNode} data-kind={step.kind} />
                        </div>
                        <div className={styles.stepCard} data-kind={step.kind}>
                          <div className={styles.stepHeader}>
                            <span className={styles.stepKindPill} data-kind={step.kind}>
                              {formatStepKindLabel(step.kind)}
                            </span>
                            <span className={styles.stepIndex}>#{idx + 1}</span>
                          </div>
                          <p className={isMono ? styles.stepTextMono : styles.stepText}>{formatStepText(step.kind, step.text)}</p>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
            </Panel>
          </>
        )}
      </main>
    </div>
  );
}
