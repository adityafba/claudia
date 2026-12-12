"use client";
import { useEffect, useRef, useState } from "react";
import { api, fileToBase64 } from "@/lib/client";
import { useGalaxy } from "../store";
import { Button, Panel } from "../ui";
import { TABLE_ACCEPT, TRIAL_LABEL, channelNote, checkTableFile, resultHref, trialStage } from "./first-result";
import type { FirstMissionInfoDto, FirstMissionStartDto, TrialRunDto } from "./types";
import styles from "./create.module.css";

export interface StepFirstResultProps {
  personaId: string;
  personaName: string;
  onDone: () => void;
}

/**
 * Langkah terakhir — "Coba dengan berkasmu": unggah Excel/CSV atau pakai contoh, lihat ringkasan langsung, lalu
 * ringkasan Claudia beserta berkas hasil. Tidak butuh login situs apa pun.
 */
export function StepFirstResult({ personaId, personaName, onDone }: StepFirstResultProps) {
  const [info, setInfo] = useState<FirstMissionInfoDto | null>(null);
  const [channels, setChannels] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [start, setStart] = useState<FirstMissionStartDto | null>(null);
  const [run, setRun] = useState<TrialRunDto | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const lock = useRef(false);

  useEffect(() => {
    let live = true;
    api<FirstMissionInfoDto>("GET", `/personas/${encodeURIComponent(personaId)}/first-mission`)
      .then((d) => live && setInfo(d))
      .catch((e: Error) => live && setError(e.message));
    api<{ channels?: string[] }>("GET", "/health")
      .then((d) => live && setChannels(d.channels ?? []))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [personaId]);

  const stage = run ? trialStage(run.run.status) : "bekerja";
  useEffect(() => {
    if (!start || stage !== "bekerja") return;
    let live = true;
    const poll = async () => {
      try {
        const d = await api<TrialRunDto>("GET", `/runs/${start.runId}`);
        if (live) setRun(d);
      } catch {
        /* coba lagi pada putaran berikutnya */
      }
    };
    void poll();
    const t = setInterval(() => void poll(), 2000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [start, stage]);

  async function begin(body: { sample: string } | { name: string; base64: string }) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    try {
      const r = await api<FirstMissionStartDto>("POST", `/personas/${encodeURIComponent(personaId)}/first-mission`, body);
      setStart(r);
      setRun(null);
      useGalaxy.getState().transmit({ kind: "ok", text: `${r.file} dibaca: ${r.profile.rows} baris data` });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  async function upload(file: File | undefined) {
    if (!file) return;
    const bad = checkTableFile(file);
    if (bad) return setError(bad);
    setBusy(true);
    try {
      await begin({ name: file.name, base64: await fileToBase64(file) });
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  const outputs = [...new Set([...(start?.outputs ?? []), ...(run?.outputs ?? [])])];

  return (
    <>
      <header className={styles.stepHeader}>
        <p className={styles.eyebrow}>Langkah terakhir · Hasil pertama</p>
        <h1 className={styles.heading}>Coba dengan berkasmu</h1>
        <p className={styles.subtitle}>
          Unggah rekap nilai, ekspor pesanan, atau daftar apa pun dari Excel. Dalam beberapa menit {personaName} mengembalikan
          ringkasan dan berkas hasil, tanpa login ke situs mana pun.
        </p>
      </header>

      <div className={styles.trialGrid}>
        <Panel as="section" className={styles.missionsPanel} aria-label="Pilih berkas">
          {info?.mission && (
            <p className={styles.trialMission}>
              Misi pertama: <strong>{info.mission.title}</strong>
            </p>
          )}
          <div className={styles.trialDrop}>
            <input
              ref={input}
              className={styles.trialFileInput}
              type="file"
              accept={TABLE_ACCEPT}
              aria-label="Pilih berkas Excel atau CSV"
              tabIndex={-1}
              disabled={busy}
              onChange={(e) => void upload(e.target.files?.[0])}
            />
            <Button variant="primary" disabled={busy} onClick={() => input.current?.click()}>
              {busy ? "Membaca berkas…" : "Pilih berkas Excel atau CSV"}
            </Button>
            <p className={styles.fieldHint}>Berkas .xlsx atau .csv, maksimal 15 MB. Baris pertama berisi judul kolom.</p>
          </div>

          {!!info?.samples.length && (
            <div className={styles.trialSamples}>
              <p className={styles.fieldHint}>Belum punya berkas? Pakai contoh:</p>
              <ul className={styles.missionsList}>
                {info.samples.map((s) => (
                  <li key={s.id} className={styles.missionItem}>
                    <div className={styles.missionInfo}>
                      <p className={styles.missionTitle}>{s.label}</p>
                      <p className={styles.missionSchedule}>{s.description}</p>
                    </div>
                    <Button variant="ghost" size="sm" className={styles.trialSampleButton} disabled={busy} onClick={() => void begin({ sample: s.id })}>
                      Pakai contoh
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {error && (
            <div className={styles.alert} role="alert">
              {error}
            </div>
          )}
          <p className={styles.fieldHint}>
            Berkas disimpan di Arsip planet. Isinya dikirim ke Claude (Anthropic) untuk diproses saat {personaName} membacanya.
          </p>
          {stage !== "selesai" && (
            <div className={styles.actionsRow}>
              <span />
              <Button variant="ghost" onClick={onDone} disabled={busy}>
                {start ? "Ke peta galaksi" : "Lewati, ke peta galaksi"}
              </Button>
            </div>
          )}
        </Panel>

        <Panel as="section" className={styles.missionsPanel} aria-label="Hasil" aria-live="polite">
          {!start ? (
            <p className={styles.subtitle}>Hasil akan muncul di sini begitu berkas dibaca.</p>
          ) : (
            <>
              <div>
                <h2 className={styles.classTitle}>Ringkasan langsung</h2>
                <p className={styles.fieldHint}>Dihitung pasti dari {start.file}, tanpa menebak.</p>
              </div>
              <pre className={styles.trialSummary}>{start.summary}</pre>

              <div>
                <h2 className={styles.classTitle}>Ringkasan dari {personaName}</h2>
                <p className={styles.fieldHint} data-stage={stage} role="status">
                  {TRIAL_LABEL[stage]}
                </p>
              </div>
              {stage === "bekerja" && (
                <span className={styles.thinkingDots} aria-hidden="true">
                  <span className={styles.thinkingDot} />
                  <span className={styles.thinkingDot} />
                  <span className={styles.thinkingDot} />
                </span>
              )}
              {stage === "selesai" && run?.run.result_text && <pre className={styles.trialSummary}>{run.run.result_text}</pre>}
              {stage !== "selesai" && stage !== "bekerja" && run?.run.error && (
                <div className={styles.alert} role="alert">
                  {run.run.error}
                </div>
              )}

              {!!outputs.length && (
                <div>
                  <h2 className={styles.classTitle}>Berkas hasil</h2>
                  <ul className={styles.trialFiles}>
                    {outputs.map((name) => (
                      <li key={name}>
                        <a href={resultHref(personaId, name)} download={name}>
                          Unduh {name}
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <p className={styles.fieldHint}>{channelNote(channels)}</p>
              {stage === "selesai" && (
                <div className={styles.launchRow}>
                  <span className={styles.fieldHint}>Berkas hasil juga ada di planet {personaName} → Hasil.</span>
                  <Button variant="primary" onClick={onDone}>
                    Ke peta galaksi
                  </Button>
                </div>
              )}
            </>
          )}
        </Panel>
      </div>
    </>
  );
}
