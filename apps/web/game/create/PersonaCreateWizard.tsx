"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { api } from "@/lib/client";
import { ConnectionIndicator, Logo, Panel, ReducedMotionToggle, Transmissions } from "../ui";
import { StepClassSelect } from "./StepClassSelect";
import { StepDialogue } from "./StepDialogue";
import { StepNameRole } from "./StepNameRole";
import { StepPlanetBirth } from "./StepPlanetBirth";
import {
  countCompletedChapters,
  fallbackNameFromId,
  findNewlyCompletedStage,
  resolveClassColorVar,
} from "./helpers";
import type {
  CreateStep,
  InterviewDetailDto,
  InterviewRowDto,
  InterviewTurnResult,
  PersonaDetailDto,
  PersonaSummaryDto,
  ProposedMission,
  RolePackInfo,
} from "./types";
import styles from "./create.module.css";

const NAME_STORAGE_KEY = "claudia.create.names";

function saveStoredName(interviewId: string, name: string) {
  try {
    const raw = window.sessionStorage.getItem(NAME_STORAGE_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, string>) : {};
    map[interviewId] = name;
    window.sessionStorage.setItem(NAME_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Abaikan jika sessionStorage diblokir.
  }
}

function loadStoredName(interviewId: string): string | null {
  try {
    const raw = window.sessionStorage.getItem(NAME_STORAGE_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, string>;
    return typeof map[interviewId] === "string" && map[interviewId].trim() ? map[interviewId] : null;
  } catch {
    return null;
  }
}

/**
 * Orkestrator alur pembuatan karakter (L5: `/persona-baru`).
 * Menyinkronkan `?i=<interviewId>` di URL agar muat ulang di tengah wawancara memulihkan progres.
 */
export function PersonaCreateWizard() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const urlInterviewId = searchParams.get("i");

  const [step, setStep] = useState<CreateStep>(urlInterviewId ? "dialogue" : "class");
  const [packs, setPacks] = useState<RolePackInfo[]>([]);
  const [packsLoading, setPacksLoading] = useState(true);
  const [packsError, setPacksError] = useState<string | null>(null);
  const [existingIds, setExistingIds] = useState<string[]>([]);
  const [unfinishedInterviews, setUnfinishedInterviews] = useState<InterviewRowDto[]>([]);

  const [selectedPack, setSelectedPack] = useState<RolePackInfo | null>(null);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [detail, setDetail] = useState<InterviewDetailDto | null>(null);
  const [personaName, setPersonaName] = useState<string>("");
  const [loadingInterview, setLoadingInterview] = useState(false);
  const [resumeError, setResumeError] = useState<string | null>(null);

  const [sending, setSending] = useState(false);
  const [dialogueError, setDialogueError] = useState<string | null>(null);
  const [pendingReviewStage, setPendingReviewStage] = useState<number | null>(null);
  const [animateLatest, setAnimateLatest] = useState(false);
  const [resumedJobs, setResumedJobs] = useState<ProposedMission[] | null>(null);

  const sendingRef = useRef(false);
  const openingSentRef = useRef<Set<string>>(new Set());
  const confirmedStagesRef = useRef<Set<number>>(new Set());
  const detailIdRef = useRef<string | null>(null);
  detailIdRef.current = detail?.interview.id ?? null;

  const loadBootstrap = useCallback(async () => {
    setPacksLoading(true);
    setPacksError(null);
    try {
      const [packList, personaList, ivList] = await Promise.all([
        api<RolePackInfo[]>("GET", "/rolepacks"),
        api<PersonaSummaryDto[]>("GET", "/personas").catch(() => [] as PersonaSummaryDto[]),
        api<InterviewRowDto[]>("GET", "/interviews").catch(() => [] as InterviewRowDto[]),
      ]);
      setPacks(packList);
      setExistingIds(personaList.map((p) => p.id));
      setUnfinishedInterviews(
        ivList.filter((iv) => iv.status === "active" || iv.status === "paused"),
      );
    } catch (e) {
      setPacksError((e as Error).message || "Daftar kelas peran belum bisa dimuat.");
    } finally {
      setPacksLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadBootstrap();
  }, [loadBootstrap]);

  const sendMessageInternal = useCallback(
    async (interviewId: string, text: string, currentStageBefore: number) => {
      if (sendingRef.current) return;
      sendingRef.current = true;
      setSending(true);
      setDialogueError(null);
      try {
        await api<InterviewTurnResult>("POST", `/interviews/${interviewId}/message`, { text });
        const fresh = await api<InterviewDetailDto>("GET", `/interviews/${interviewId}`);
        setDetail(fresh);
        setAnimateLatest(true);

        const newlyDone = findNewlyCompletedStage(
          currentStageBefore,
          fresh.interview.stage,
          fresh.summaries,
          confirmedStagesRef.current,
        );
        if (newlyDone !== null) {
          setPendingReviewStage(newlyDone);
        }
      } catch (e) {
        const msg = (e as Error).message || "Claudia belum sempat menjawab. Coba kirim ulang.";
        setDialogueError(msg);
        throw e;
      } finally {
        sendingRef.current = false;
        setSending(false);
      }
    },
    [],
  );

  // Pulihkan wawancara dari `?i=<interviewId>` saat halaman dibuka atau dimuat ulang.
  useEffect(() => {
    if (!urlInterviewId) return;
    if (detailIdRef.current === urlInterviewId) return;

    let cancelled = false;
    async function restore(id: string) {
      setLoadingInterview(true);
      setResumeError(null);
      try {
        const d = await api<InterviewDetailDto>("GET", `/interviews/${id}`);
        if (cancelled) return;
        setDetail(d);
        setAnimateLatest(false);
        setPendingReviewStage(null);

        // Bab yang sudah selesai sebelum muat ulang dianggap sudah dilihat; tetap bisa diklik untuk diedit.
        const doneBefore = new Set<number>();
        for (const s of d.stages) {
          if (s.n < d.interview.stage && d.summaries[String(s.n)]) doneBefore.add(s.n);
        }
        confirmedStagesRef.current = doneBefore;

        const stored = loadStoredName(id);
        let displayName = stored ?? fallbackNameFromId(d.interview.persona_id);

        if (d.interview.status === "done") {
          try {
            const pDetail = await api<PersonaDetailDto>("GET", `/personas/${d.interview.persona_id}`);
            if (!cancelled && pDetail.spec) {
              displayName = pDetail.spec.name || displayName;
              setResumedJobs(
                pDetail.spec.jobs.map((j) => ({
                  id: j.id,
                  title: j.title,
                  enabled: j.enabled,
                  schedule: j.schedule ?? null,
                })),
              );
            }
          } catch {
            // Jika persona belum terbaca, biarkan StepPlanetBirth memicu generate ulang bila perlu.
          }
          if (!cancelled) {
            setPersonaName(displayName);
            setStep("birth");
          }
          return;
        }

        setPersonaName(displayName);
        setResumedJobs(null);
        setStep("dialogue");

        if (d.messages.length === 0 && !openingSentRef.current.has(id)) {
          openingSentRef.current.add(id);
          void sendMessageInternal(id, "Halo, mari mulai.", d.interview.stage).catch(() => {
            // Galat sudah ditampilkan melalui state `dialogueError`.
          });
        }
      } catch (e) {
        if (!cancelled) {
          setResumeError((e as Error).message || "Wawancara tidak ditemukan.");
          setStep("class");
        }
      } finally {
        if (!cancelled) setLoadingInterview(false);
      }
    }

    void restore(urlInterviewId);
    return () => {
      cancelled = true;
    };
    // Jangan bergantung pada detail: setDetail di dalam restore akan membatalkan restore itu sendiri
    // (sebelum sempat membuka langkah "birth" untuk wawancara berstatus done).
  }, [urlInterviewId, sendMessageInternal]);

  function handleSelectPack(pack: RolePackInfo) {
    setSelectedPack(pack);
    setCreateError(null);
    setStep("name");
  }

  function handleResumeFromList(id: string) {
    setResumeError(null);
    setDetail(null);
    router.replace(`/persona-baru?i=${encodeURIComponent(id)}`);
  }

  async function handleCreateInterview(input: {
    personaId: string;
    personaName: string;
    rolePack: string;
  }) {
    if (creating) return;
    setCreating(true);
    setCreateError(null);
    try {
      const iv = await api<InterviewRowDto>("POST", "/interviews", input);
      saveStoredName(iv.id, input.personaName);
      setPersonaName(input.personaName);
      confirmedStagesRef.current = new Set();
      setPendingReviewStage(null);
      setResumedJobs(null);

      // Pasang id wawancara ke URL segera setelah dibuat agar aman bila dimuat ulang.
      router.replace(`/persona-baru?i=${encodeURIComponent(iv.id)}`);

      const initialDetail = await api<InterviewDetailDto>("GET", `/interviews/${iv.id}`);
      setDetail(initialDetail);
      setStep("dialogue");

      if (initialDetail.messages.length === 0 && !openingSentRef.current.has(iv.id)) {
        openingSentRef.current.add(iv.id);
        void sendMessageInternal(iv.id, "Halo, mari mulai.", initialDetail.interview.stage).catch(
          () => {
            // Galat sudah tampil di layar dialog.
          },
        );
      }
    } catch (e) {
      setCreateError((e as Error).message);
    } finally {
      setCreating(false);
    }
  }

  async function handleSendMessage(text: string) {
    if (!detail) return;
    await sendMessageInternal(detail.interview.id, text, detail.interview.stage);
  }

  async function handleSaveSummary(stage: number, text: string, confirmAndContinue: boolean) {
    if (!detail) return;
    const trimmed = text.trim();
    const prevText = (detail.summaries[String(stage)] ?? "").trim();
    if (trimmed !== prevText) {
      await api("PUT", `/interviews/${detail.interview.id}/summary`, { stage, text: trimmed });
      setDetail((prev) =>
        prev
          ? { ...prev, summaries: { ...prev.summaries, [String(stage)]: trimmed } }
          : prev,
      );
    }
    if (confirmAndContinue) {
      confirmedStagesRef.current.add(stage);
      setPendingReviewStage(null);
    }
  }

  const activeRolePackId = detail?.interview.role_pack ?? selectedPack?.id ?? "developer";
  const activeRolePack = useMemo(
    () => packs.find((p) => p.id === activeRolePackId) ?? selectedPack,
    [packs, activeRolePackId, selectedPack],
  );
  const completedChapters = useMemo(
    () =>
      detail
        ? countCompletedChapters(detail.stages, detail.interview.stage, detail.summaries)
        : 0,
    [detail],
  );

  const shellStyle = {
    "--class-color": resolveClassColorVar(activeRolePackId),
  } as CSSProperties;

  return (
    <div className={styles.shell} style={shellStyle}>
      <Transmissions />

      <header className={styles.topBar}>
        <div className={styles.topLeft}>
          <Link href="/" className={styles.backLink}>
            <span aria-hidden="true">←</span>
            <span>Beranda</span>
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
        {resumeError && (
          <div className={styles.alert} role="alert">
            {resumeError}
          </div>
        )}

        {loadingInterview && !detail ? (
          <Panel className={styles.resumePanel} role="status" aria-live="polite">
            <p className={styles.subtitle}>Memulihkan wawancara sebelumnya…</p>
          </Panel>
        ) : step === "class" ? (
          <StepClassSelect
            packs={packs}
            loading={packsLoading}
            error={packsError}
            selectedPackId={selectedPack?.id ?? null}
            unfinishedInterviews={unfinishedInterviews}
            onSelect={handleSelectPack}
            onResumeInterview={handleResumeFromList}
            onRetry={() => void loadBootstrap()}
          />
        ) : step === "name" && selectedPack ? (
          <StepNameRole
            pack={selectedPack}
            existingIds={existingIds}
            submitting={creating}
            serverError={createError}
            onBack={() => {
              setCreateError(null);
              setStep("class");
            }}
            onStart={(input) => void handleCreateInterview(input)}
          />
        ) : step === "dialogue" && detail ? (
          <StepDialogue
            detail={detail}
            personaName={personaName || fallbackNameFromId(detail.interview.persona_id)}
            sending={sending}
            error={dialogueError}
            pendingReviewStage={pendingReviewStage}
            animateLatest={animateLatest}
            onSendMessage={handleSendMessage}
            onSaveSummary={handleSaveSummary}
            onProceedToBirth={() => setStep("birth")}
          />
        ) : step === "birth" && detail ? (
          <StepPlanetBirth
            interviewId={detail.interview.id}
            personaId={detail.interview.persona_id}
            personaName={personaName || fallbackNameFromId(detail.interview.persona_id)}
            rolePackId={detail.interview.role_pack}
            rolePackName={activeRolePack?.name ?? detail.interview.role_pack}
            completedChapters={Math.max(1, completedChapters)}
            initialJobs={resumedJobs}
            onBackToDialogue={() => setStep("dialogue")}
          />
        ) : (
          <StepClassSelect
            packs={packs}
            loading={packsLoading}
            error={packsError}
            selectedPackId={selectedPack?.id ?? null}
            unfinishedInterviews={unfinishedInterviews}
            onSelect={handleSelectPack}
            onResumeInterview={handleResumeFromList}
            onRetry={() => void loadBootstrap()}
          />
        )}
      </main>
    </div>
  );
}
