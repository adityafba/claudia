"use client";
import Link from "next/link";
import { useCallback, useEffect, useId, useMemo, useState, type CSSProperties } from "react";
import { api, fmtDate } from "@/lib/client";
import { resolveColorKey } from "../layout";
import { useGalaxy } from "../store";
import { Button, ConnectionIndicator, Logo, Panel, ReducedMotionToggle, Transmissions } from "../ui";
import {
  alignAnchorToHourEnd,
  bucketRunsByHour,
  computeScrubberWindow,
  formatDurationId,
  formatEnergyTokensId,
  HOUR_MS,
  maxScrubberPosition,
  phaseBadgeLabel,
  resolveStatusLabel,
  SCRUBBER_HOURS,
  shortMissionSummary,
  STATUS_FILTER_OPTIONS,
  statusTone,
} from "./helpers";
import { TimeScrubber } from "./TimeScrubber";
import type { RunListItemDto, ScrubberWindowHours } from "./types";
import styles from "./log.module.css";

interface PersonaOptionDto {
  id: string;
  name: string;
  rolePack?: string;
  ok?: boolean;
}

const PAGE_LIMIT = 50;

export function MissionLogScreen() {
  const personaSelectId = useId();
  const statusSelectId = useId();

  const galaxy = useGalaxy((s) => s.galaxy);

  const [personas, setPersonas] = useState<PersonaOptionDto[]>([]);
  const [personaFilter, setPersonaFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");

  const [anchorMs, setAnchorMs] = useState<number>(() => alignAnchorToHourEnd(Date.now()));
  const [windowHours, setWindowHours] = useState<ScrubberWindowHours | null>(null);
  const [scrubberPos, setScrubberPos] = useState<number>(() => maxScrubberPosition(24, SCRUBBER_HOURS));

  const [runs, setRuns] = useState<RunListItemDto[]>([]);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [stripRuns, setStripRuns] = useState<RunListItemDto[]>([]);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  // Perbarui jam tiap 5 detik agar durasi misi yang sedang berjalan tetap hidup.
  useEffect(() => {
    const hasRunning = runs.some((r) => r.status === "running");
    if (!hasRunning) return;
    const t = setInterval(() => setNowMs(Date.now()), 5_000);
    return () => clearInterval(t);
  }, [runs]);

  useEffect(() => {
    let cancelled = false;
    api<PersonaOptionDto[]>("GET", "/personas")
      .then((list) => {
        if (!cancelled) setPersonas(list.filter((p) => p.ok !== false));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const activeWindow = useMemo(
    () => (windowHours ? computeScrubberWindow(anchorMs, scrubberPos, windowHours, SCRUBBER_HOURS) : null),
    [anchorMs, scrubberPos, windowHours],
  );

  // Muat ringkasan aktivitas 7 hari terakhir untuk strip penggeser waktu.
  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams({
      since: new Date(anchorMs - SCRUBBER_HOURS * HOUR_MS).toISOString(),
      until: new Date(anchorMs).toISOString(),
      limit: "200",
    });
    if (personaFilter) params.set("persona", personaFilter);
    if (statusFilter) params.set("status", statusFilter);

    api<RunListItemDto[]>("GET", `/runs?${params.toString()}`)
      .then((list) => {
        if (!cancelled) setStripRuns(list);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [anchorMs, personaFilter, statusFilter]);

  const fetchRuns = useCallback(
    async (offset: number, append: boolean) => {
      if (append) setLoadingMore(true);
      else setLoading(true);
      setError(null);

      try {
        const params = new URLSearchParams({
          limit: String(PAGE_LIMIT),
          offset: String(offset),
        });
        if (personaFilter) params.set("persona", personaFilter);
        if (statusFilter) params.set("status", statusFilter);
        if (activeWindow) {
          params.set("since", activeWindow.since);
          params.set("until", activeWindow.until);
        }

        const page = await api<RunListItemDto[]>("GET", `/runs?${params.toString()}`);
        setHasMore(page.length >= PAGE_LIMIT);
        setRuns((prev) => (append ? [...prev, ...page] : page));
        setHasLoaded(true);
      } catch (e) {
        setError((e as Error).message || "Log misi belum bisa dimuat.");
      } finally {
        if (append) setLoadingMore(false);
        else setLoading(false);
      }
    },
    [personaFilter, statusFilter, activeWindow],
  );

  useEffect(() => {
    void fetchRuns(0, false);
  }, [fetchRuns]);

  const personaMap = useMemo(() => {
    const map = new Map<string, { name: string; colorVar: string }>();
    for (const p of personas) {
      map.set(p.id, {
        name: p.name || p.id,
        colorVar: `var(--color-class-${resolveColorKey(p.rolePack ?? "umum")})`,
      });
    }
    for (const gp of galaxy?.personas ?? []) {
      if (!map.has(gp.id)) {
        map.set(gp.id, {
          name: gp.name || gp.id,
          colorVar: `var(--color-class-${resolveColorKey(gp.rolePack)})`,
        });
      }
    }
    return map;
  }, [personas, galaxy]);

  const jobTitleMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of galaxy?.personas ?? []) {
      for (const j of p.jobs) {
        map.set(`${p.id}:${j.id}`, j.title);
      }
    }
    return map;
  }, [galaxy]);

  const buckets = useMemo(() => bucketRunsByHour(stripRuns, anchorMs, SCRUBBER_HOURS), [stripRuns, anchorMs]);

  const hasActiveFilters = Boolean(personaFilter || statusFilter || windowHours !== null);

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

      <main className={styles.main}>
        <section className={styles.pageHeader} aria-labelledby="log-title">
          <p className={styles.eyebrow}>Riwayat Aktivitas</p>
          <div className={styles.headingRow}>
            <h1 id="log-title" className={styles.heading}>
              Log misi
            </h1>
            <p className={styles.countMeta} aria-live="polite">
              {loading && !hasLoaded
                ? "Memuat…"
                : loading
                  ? `Memperbarui… (${runs.length} laporan)`
                  : `${runs.length} laporan ditampilkan`}
            </p>
          </div>
          <p className={styles.subtitle}>
            Catatan setiap misi yang dijalankan Claudia. Geser waktu untuk meninjau hari sebelumnya atau klik baris untuk membuka laporan lengkap.
          </p>
        </section>

        <TimeScrubber
          anchorMs={anchorMs}
          windowHours={windowHours}
          position={scrubberPos}
          buckets={buckets}
          onWindowHoursChange={setWindowHours}
          onPositionChange={setScrubberPos}
        />

        <div className={styles.filterRow}>
          <div className={styles.filterGroup}>
            <div className={styles.selectField}>
              <label htmlFor={personaSelectId} className={styles.selectLabel}>
                Persona
              </label>
              <select
                id={personaSelectId}
                className={styles.select}
                value={personaFilter}
                onChange={(e) => setPersonaFilter(e.target.value)}
              >
                <option value="">Semua persona</option>
                {personas.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div className={styles.selectField}>
              <label htmlFor={statusSelectId} className={styles.selectLabel}>
                Status
              </label>
              <select
                id={statusSelectId}
                className={styles.select}
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                {STATUS_FILTER_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className={styles.headerActions}>
            {hasActiveFilters && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setPersonaFilter("");
                  setStatusFilter("");
                  setWindowHours(null);
                }}
              >
                Atur ulang saringan
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setAnchorMs(alignAnchorToHourEnd(Date.now()));
                void fetchRuns(0, false);
              }}
            >
              Segarkan
            </Button>
          </div>
        </div>

        {error && (
          <div className={`${styles.notice} ${styles.noticeErr}`} role="alert">
            <span>{error}</span>
            <Button variant="ghost" size="sm" onClick={() => void fetchRuns(0, false)}>
              Coba lagi
            </Button>
          </div>
        )}

        {loading && !hasLoaded ? (
          <Panel className={styles.emptyState} role="status">
            Memuat log misi…
          </Panel>
        ) : runs.length === 0 ? (
          <Panel className={styles.emptyState}>
            {hasActiveFilters
              ? "Tidak ada misi yang cocok dengan saringan atau rentang waktu ini."
              : "Belum ada misi yang dijalankan. Jalankan misi dari peta atau kirim perintah ke Claudia."}
          </Panel>
        ) : (
          <>
            {/* Tampilan tabel untuk desktop & tablet */}
            <Panel className={styles.listPanel} data-refreshing={loading ? "true" : undefined}>
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th scope="col">Misi / perintah</th>
                      <th scope="col">Persona</th>
                      <th scope="col">Status</th>
                      <th scope="col">Durasi</th>
                      <th scope="col">Energi terpakai</th>
                      <th scope="col">Waktu</th>
                    </tr>
                  </thead>
                  <tbody>
                    {runs.map((run) => {
                      const pInfo = personaMap.get(run.persona_id) ?? {
                        name: run.persona_id,
                        colorVar: "var(--color-class-umum)",
                      };
                      const resolvedTitle = run.job_id ? jobTitleMap.get(`${run.persona_id}:${run.job_id}`) : null;
                      const summary = shortMissionSummary(run, resolvedTitle);
                      const phaseTag = phaseBadgeLabel(run.phase);
                      const label = resolveStatusLabel(run.status, run.status_label);
                      const tone = statusTone(run.status);

                      return (
                        <tr key={run.id} className={styles.runRow}>
                          <td>
                            <Link href={`/log/${run.id}`} className={styles.missionLink}>
                              <span className={styles.missionTitleLine}>
                                <span className={styles.missionTitle}>{summary.title}</span>
                                <span className={styles.missionId}>#{run.id}</span>
                                {phaseTag && <span className={styles.phaseTag}>{phaseTag}</span>}
                              </span>
                              {summary.excerpt && <span className={styles.missionExcerpt}>{summary.excerpt}</span>}
                            </Link>
                          </td>
                          <td>
                            <span
                              className={styles.personaCell}
                              style={{ "--persona-color": pInfo.colorVar } as CSSProperties}
                            >
                              <span className={styles.personaDot} aria-hidden="true" />
                              <span>{pInfo.name}</span>
                            </span>
                          </td>
                          <td>
                            <span className={styles.statusBadge} data-tone={tone}>
                              {label}
                            </span>
                          </td>
                          <td className={styles.monoCell}>
                            {formatDurationId(run.started_at, run.finished_at, run.status === "running" ? nowMs : undefined)}
                          </td>
                          <td className={styles.monoCell}>
                            {formatEnergyTokensId(run.tokens_in, run.tokens_out)}
                          </td>
                          <td className={styles.monoCell}>{fmtDate(run.created_at)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {hasMore && (
                <div className={styles.loadMoreRow}>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={loadingMore}
                    onClick={() => void fetchRuns(runs.length, true)}
                  >
                    {loadingMore ? "Memuat…" : "Muat lagi"}
                  </Button>
                </div>
              )}
            </Panel>

            {/* Tampilan kartu responsif untuk HP (390×844) */}
            <ul className={styles.mobileList} aria-label="Daftar log misi">
              {runs.map((run) => {
                const pInfo = personaMap.get(run.persona_id) ?? {
                  name: run.persona_id,
                  colorVar: "var(--color-class-umum)",
                };
                const resolvedTitle = run.job_id ? jobTitleMap.get(`${run.persona_id}:${run.job_id}`) : null;
                const summary = shortMissionSummary(run, resolvedTitle, 64);
                const phaseTag = phaseBadgeLabel(run.phase);
                const label = resolveStatusLabel(run.status, run.status_label);
                const tone = statusTone(run.status);

                return (
                  <li key={run.id}>
                    <Link href={`/log/${run.id}`} className={styles.mobileCard}>
                      <div className={styles.mobileCardTop}>
                        <span
                          className={styles.personaCell}
                          style={{ "--persona-color": pInfo.colorVar } as CSSProperties}
                        >
                          <span className={styles.personaDot} aria-hidden="true" />
                          <span>{pInfo.name}</span>
                        </span>
                        <span className={styles.statusBadge} data-tone={tone}>
                          {label}
                        </span>
                      </div>

                      <div className={styles.missionTitleLine}>
                        <span className={styles.missionTitle}>{summary.title}</span>
                        <span className={styles.missionId}>#{run.id}</span>
                        {phaseTag && <span className={styles.phaseTag}>{phaseTag}</span>}
                      </div>

                      <div className={styles.mobileCardMeta}>
                        <span>
                          Durasi: {formatDurationId(run.started_at, run.finished_at, run.status === "running" ? nowMs : undefined)}
                        </span>
                        <span>Energi: {formatEnergyTokensId(run.tokens_in, run.tokens_out)}</span>
                        <span>{fmtDate(run.created_at)}</span>
                      </div>
                    </Link>
                  </li>
                );
              })}
              {hasMore && (
                <li style={{ display: "flex", justifyContent: "center", paddingTop: "var(--space-2)" }}>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={loadingMore}
                    onClick={() => void fetchRuns(runs.length, true)}
                  >
                    {loadingMore ? "Memuat…" : "Muat lagi"}
                  </Button>
                </li>
              )}
            </ul>
          </>
        )}
      </main>
    </div>
  );
}
