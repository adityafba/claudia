"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/client";
import { useGalaxy } from "../store";
import { Button, Panel } from "../ui";
import { PlanetBirthVisual } from "./PlanetBirthVisual";
import { StepFirstResult } from "./StepFirstResult";
import { diffMissionToggles, resolveClassHex } from "./helpers";
import { STATION_LABEL } from "./first-result";
import type { FirstMissionInfoDto, GenerateResult, ProposedMission, StationStatus } from "./types";
import styles from "./create.module.css";

export interface StepPlanetBirthProps {
  interviewId: string;
  personaId: string;
  personaName: string;
  rolePackId: string;
  rolePackName: string;
  completedChapters: number;
  /** Bila wawancara sudah berstatus `done` (saat muat ulang), isi daftar misi yang sudah ada. */
  initialJobs?: ProposedMission[] | null;
  /** "Cukup dulu, mulai dari satu misi". */
  singleMission?: boolean;
  onBackToDialogue: () => void;
}

/**
 * Langkah 5 — Kelahiran planet: animasi debu → planet (1 cincin per bab selesai),
 * daftar misi usulan dengan sakelar aktif/nonaktif, lalu Luncurkan.
 */
export function StepPlanetBirth({
  interviewId,
  personaId,
  personaName,
  rolePackId,
  rolePackName,
  completedChapters,
  initialJobs = null,
  singleMission = false,
  onBackToDialogue,
}: StepPlanetBirthProps) {
  const router = useRouter();
  const [forming, setForming] = useState(initialJobs === null);
  const [jobs, setJobs] = useState<ProposedMission[]>(initialJobs ?? []);
  const [toggles, setToggles] = useState<Record<string, boolean>>(() => {
    const map: Record<string, boolean> = {};
    for (const j of initialJobs ?? []) map[j.id] = j.enabled;
    return map;
  });
  const [generatedPersonaId, setGeneratedPersonaId] = useState<string>(personaId);
  const [error, setError] = useState<string | null>(null);
  const [launching, setLaunching] = useState(false);
  /** Setelah Luncurkan: langkah terakhir "Coba dengan berkasmu". */
  const [phase, setPhase] = useState<"review" | "trial">("review");
  const [stations, setStations] = useState<FirstMissionInfoDto["stations"]>([]);
  const [stationBusy, setStationBusy] = useState<string | null>(null);
  const [stationNote, setStationNote] = useState<Record<string, string>>({});

  const startedRef = useRef(false);

  // Stasiun persona (opsional): login sebelum Luncurkan supaya misi yang butuh situs tidak tertahan.
  useEffect(() => {
    if (forming || !generatedPersonaId) return;
    let live = true;
    api<FirstMissionInfoDto>("GET", `/personas/${encodeURIComponent(generatedPersonaId)}/first-mission`)
      .then((d) => live && setStations(d.stations))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [forming, generatedPersonaId]);

  async function stationAction(id: string, action: "login" | "check") {
    if (stationBusy) return;
    setStationBusy(id);
    try {
      const r = await api<{ message?: string; status?: StationStatus }>("POST", `/profiles/${encodeURIComponent(id)}/${action}`, {});
      if (r.status) setStations((prev) => prev.map((s) => (s.id === id ? { ...s, status: r.status! } : s)));
      setStationNote((prev) => ({
        ...prev,
        [id]: r.message ?? (r.status === "active" ? "Sudah login. Misi yang butuh stasiun ini bisa berjalan." : "Belum login. Coba login lagi, lalu periksa."),
      }));
    } catch (e) {
      setStationNote((prev) => ({ ...prev, [id]: (e as Error).message }));
    } finally {
      setStationBusy(null);
    }
  }

  async function runGenerate() {
    setForming(true);
    setError(null);
    try {
      // Bentuk persona dulu tanpa dry-run agar pemilik bisa meninjau & mengatur sakelar misi sebelum meluncurkan.
      const res = await api<GenerateResult>("POST", `/interviews/${interviewId}/generate`, {
        dryRun: false,
        ...(singleMission ? { singleMission: true } : {}),
      });
      setGeneratedPersonaId(res.personaId);
      setJobs(res.jobs);
      const nextToggles: Record<string, boolean> = {};
      for (const j of res.jobs) nextToggles[j.id] = j.enabled;
      setToggles(nextToggles);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setForming(false);
    }
  }

  useEffect(() => {
    if (initialJobs !== null) {
      setJobs(initialJobs);
      const map: Record<string, boolean> = {};
      for (const j of initialJobs) map[j.id] = j.enabled;
      setToggles(map);
      setForming(false);
      return;
    }
    if (startedRef.current) return;
    startedRef.current = true;
    void runGenerate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [interviewId, initialJobs]);

  function toggleMission(jobId: string) {
    setToggles((prev) => ({ ...prev, [jobId]: !(prev[jobId] ?? true) }));
  }

  async function handleLaunch() {
    if (launching || forming) return;
    setLaunching(true);
    setError(null);
    try {
      const changes = diffMissionToggles(jobs, toggles);
      for (const change of changes) {
        await api("POST", `/jobs/${generatedPersonaId}/${change.id}/toggle`, {
          enabled: change.enabled,
        });
      }
      useGalaxy.getState().transmit({ text: `Planet ${personaName} lahir`, kind: "ok" });
      void useGalaxy.getState().refreshGalaxy();
      // Bukan lagi uji kering "apa yang AKAN dikerjakan": langkah terakhir memberi satu hasil nyata dari berkas.
      setPhase("trial");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLaunching(false);
    }
  }

  if (phase === "trial") {
    return <StepFirstResult personaId={generatedPersonaId} personaName={personaName} onDone={() => router.push("/peta")} />;
  }

  const classHex = resolveClassHex(rolePackId);
  const enabledCount = jobs.filter((j) => (j.id in toggles ? toggles[j.id] : j.enabled)).length;

  return (
    <>
      <header className={styles.stepHeader}>
        <p className={styles.eyebrow}>Pembuatan karakter · Langkah 4 dari 4</p>
        <h1 className={styles.heading}>
          {forming ? `Planet ${personaName} sedang terbentuk` : `Planet ${personaName} siap meluncur`}
        </h1>
        <p className={styles.subtitle}>
          {forming
            ? "Claudia merangkai kru, aturan, dan usulan misi dari seluruh ringkasan wawancaramu."
            : "Tinjau misi yang diusulkan. Setelah meluncur, kamu langsung mencoba satu misi dengan berkasmu sendiri."}
        </p>
      </header>

      <div className={styles.birthGrid}>
        <Panel as="section" className={styles.planetStage} aria-label="Visualisasi kelahiran planet">
          <PlanetBirthVisual
            planetName={personaName}
            classColor={classHex}
            ringCount={completedChapters}
            forming={forming}
          />
          <h2 className={styles.planetNameDisplay}>{personaName}</h2>
          <div className={styles.planetBadgeRow}>
            <span className={styles.badgePill}>{rolePackName}</span>
            <span className={styles.badgePill}>
              {completedChapters} cincin · {completedChapters} bab selesai
            </span>
          </div>
        </Panel>

        <Panel as="section" className={styles.missionsPanel} aria-label="Usulan misi">
          {forming ? (
            <div className={styles.thinkingBox} role="status" aria-live="polite">
              <p className={styles.thinkingHeading}>
                <span>Claudia sedang berpikir…</span>
                <span className={styles.thinkingDots} aria-hidden="true">
                  <span className={styles.thinkingDot} />
                  <span className={styles.thinkingDot} />
                  <span className={styles.thinkingDot} />
                </span>
              </p>
              <p className={styles.thinkingNote}>
                Debu kosmik sedang menyatu menjadi planet baru beserta kru dan daftar misi awalnya.
              </p>
            </div>
          ) : error && jobs.length === 0 ? (
            <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
              <div className={styles.alert} role="alert">
                {error}
              </div>
              <div className={styles.actionsRow}>
                <Button variant="ghost" onClick={onBackToDialogue}>
                  Kembali ke dialog
                </Button>
                <Button variant="primary" onClick={() => void runGenerate()}>
                  Coba lagi
                </Button>
              </div>
            </div>
          ) : (
            <>
              <div>
                <h2 className={styles.classTitle}>Usulan misi</h2>
                <p className={styles.fieldHint} style={{ marginTop: "var(--space-1)" }}>
                  Aktifkan misi yang ingin langsung dijalankan. Kamu bisa mengubahnya kapan saja dari halaman planet.
                </p>
              </div>

              {error && (
                <div className={styles.alert} role="alert">
                  {error}
                </div>
              )}

              {jobs.length === 0 ? (
                <p className={styles.subtitle}>
                  Belum ada misi otomatis yang diusulkan. Planet tetap siap dipakai untuk perintah langsung dari konsol.
                </p>
              ) : (
                <ul className={styles.missionsList}>
                  {jobs.map((job) => {
                    const checked = job.id in toggles ? Boolean(toggles[job.id]) : job.enabled;
                    return (
                      <li key={job.id} className={styles.missionItem}>
                        <div className={styles.missionInfo}>
                          <p className={styles.missionTitle}>{job.title}</p>
                          <p className={styles.missionSchedule}>{job.schedule ?? "Manual"}</p>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={checked}
                          aria-label={`Aktifkan misi ${job.title}`}
                          className={styles.switchButton}
                          disabled={launching}
                          onClick={() => toggleMission(job.id)}
                        />
                      </li>
                    );
                  })}
                </ul>
              )}

              {stations.length > 0 && (
                <div className={styles.trialSamples}>
                  <h2 className={styles.classTitle}>Login ke stasiun (opsional)</h2>
                  <p className={styles.fieldHint}>
                    Chrome terbuka di layar Mac mini; login sendiri, tutup jendelanya, lalu tekan Periksa. Boleh dilewati:
                    misi yang butuh situs ini menunggu sampai kamu login.
                  </p>
                  <ul className={styles.stationList}>
                    {stations.map((st) => (
                      <li key={st.id} className={styles.missionItem}>
                        <div className={styles.missionInfo}>
                          <p className={styles.missionTitle}>{st.label}</p>
                          <p className={styles.missionSchedule}>{stationNote[st.id] ?? STATION_LABEL[st.status]}</p>
                        </div>
                        <div className={styles.stationActions}>
                          <Button size="sm" variant="ghost" disabled={!!stationBusy || launching} onClick={() => void stationAction(st.id, "login")}>
                            Login ke stasiun
                          </Button>
                          <Button size="sm" variant="ghost" disabled={!!stationBusy || launching} onClick={() => void stationAction(st.id, "check")}>
                            {stationBusy === st.id ? "Memeriksa…" : "Periksa"}
                          </Button>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className={styles.launchRow}>
                <span className={styles.fieldHint}>
                  {enabledCount} dari {jobs.length} misi aktif · berikutnya: coba dengan berkasmu
                </span>
                <Button variant="primary" onClick={() => void handleLaunch()} disabled={launching}>
                  {launching ? "Meluncurkan…" : "Luncurkan"}
                </Button>
              </div>
            </>
          )}
        </Panel>
      </div>
    </>
  );
}
