"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { api, fileToBase64 } from "@/lib/client";
import { streamInterviewTurn } from "@/lib/interview-stream";
import { ConnectionIndicator, Logo, Panel, ReducedMotionToggle, Transmissions } from "../ui";
import { StepClassSelect } from "./StepClassSelect";
import { StepChat, type SendOptions } from "./StepChat";
import { GUIDED_PACK_ID, OPENING_TEXT, guidedPack, rolesChoiceMessage } from "./chat";
import { StepNameRole } from "./StepNameRole";
import { StepPlanetBirth } from "./StepPlanetBirth";
import {
  countCompletedChapters,
  fallbackNameFromId,
  findNewlyCompletedStage,
  resolveClassColorVar,
  restoreInterviewProgress,
} from "./helpers";
import type {
  CreateStep,
  InterviewDetailDto,
  InterviewRowDto,
  InterviewTurnResult,
  PersonaDetailDto,
  PersonaSummaryDto,
  ProposedMission,
  RoleChoice,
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
  const [streamingText, setStreamingText] = useState<string | null>(null);
  const [pendingUserText, setPendingUserText] = useState<string | null>(null);
  const [singleMission, setSingleMission] = useState(false);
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
    async (interviewId: string, text: string, currentStageBefore: number, opts: SendOptions = {}) => {
      if (sendingRef.current) return;
      sendingRef.current = true;
      setSending(true);
      setDialogueError(null);
      const shown = opts.skip ? "Lewati pertanyaan ini." : text;
      setPendingUserText(text === OPENING_TEXT ? null : shown);
      setStreamingText("");
      if (opts.editLast) {
        // Sembunyikan giliran lama selama jawaban baru mengalir.
        setDetail((prev) => (prev ? { ...prev, messages: prev.messages.slice(0, Math.max(0, prev.messages.length - 2)) } : prev));
      }
      try {
        await streamInterviewTurn<InterviewTurnResult>(interviewId, { text, skip: opts.skip, editLast: opts.editLast }, {
          onText: (t) => setStreamingText(t),
          onDone: () => undefined,
        });
        const fresh = await api<InterviewDetailDto>("GET", `/interviews/${interviewId}`);
        setDetail(fresh);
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
        const fresh = await api<InterviewDetailDto>("GET", `/interviews/${interviewId}`).catch(() => null);
        if (fresh) setDetail(fresh);
        throw e;
      } finally {
        sendingRef.current = false;
        setSending(false);
        setStreamingText(null);
        setPendingUserText(null);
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
        const progress = restoreInterviewProgress(d);
        setPendingReviewStage(progress.pendingReviewStage);
        confirmedStagesRef.current = progress.confirmedStages;

        const stored = loadStoredName(id);
        let displayName = stored ?? fallbackNameFromId(d.interview.persona_id);

        if (progress.step === "birth") {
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
          void sendMessageInternal(id, OPENING_TEXT, d.interview.stage).catch(() => {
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
      // "Biarkan Claudia mengarahkan": tanpa role pack — peran menjadi hasil babak pembuka.
      const body = input.rolePack === GUIDED_PACK_ID ? { personaId: input.personaId, personaName: input.personaName } : input;
      const iv = await api<InterviewRowDto>("POST", "/interviews", body);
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
        void sendMessageInternal(iv.id, OPENING_TEXT, initialDetail.interview.stage).catch(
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

  async function handleSendMessage(text: string, opts: SendOptions = {}) {
    if (!detail) return;
    await sendMessageInternal(detail.interview.id, text, detail.interview.stage, opts);
  }

  async function handleChooseRoles(roles: RoleChoice[]) {
    if (!detail) return;
    await api("POST", `/interviews/${detail.interview.id}/roles`, { roles });
    const fresh = await api<InterviewDetailDto>("GET", `/interviews/${detail.interview.id}`);
    setDetail(fresh);
    await sendMessageInternal(fresh.interview.id, rolesChoiceMessage(roles), fresh.interview.stage).catch(() => {
      // Galat tampil di layar chat.
    });
  }

  async function handleAttach(file: File) {
    if (!detail) return;
    const dataBase64 = await fileToBase64(file);
    await api("POST", `/interviews/${detail.interview.id}/attachments`, { name: file.name, dataBase64 });
    const fresh = await api<InterviewDetailDto>("GET", `/interviews/${detail.interview.id}`);
    setDetail(fresh);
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
            guidedPack={guidedPack(packs)}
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
          <StepChat
            detail={detail}
            personaName={personaName || fallbackNameFromId(detail.interview.persona_id)}
            sending={sending}
            streamingText={streamingText}
            pendingUserText={pendingUserText}
            error={dialogueError}
            pendingReviewStage={pendingReviewStage}
            onSend={handleSendMessage}
            onSaveSummary={handleSaveSummary}
            onChooseRoles={handleChooseRoles}
            onAttach={handleAttach}
            onProceedToBirth={(opts) => {
              setSingleMission(!!opts?.singleMission);
              setStep("birth");
            }}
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
            singleMission={singleMission}
            onBackToDialogue={() => setStep("dialogue")}
          />
        ) : (
          <StepClassSelect
            packs={packs}
            guidedPack={guidedPack(packs)}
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
