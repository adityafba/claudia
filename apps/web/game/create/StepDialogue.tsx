"use client";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useGalaxy } from "../store";
import { Button, Panel } from "../ui";
import { MicButton } from "../ui/MicButton";
import { appendTranscript } from "../ui/mic-state";
import { ClaudiaAvatar } from "./ClaudiaAvatar";
import {
  chunkProgressiveText,
  countCompletedChapters,
  isInterviewFinished,
  isRevealComplete,
  mapChapters,
  resolveClassColorVar,
  sliceProgressiveChunks,
} from "./helpers";
import type { InterviewDetailDto } from "./types";
import styles from "./create.module.css";

export interface StepDialogueProps {
  detail: InterviewDetailDto;
  personaName: string;
  sending: boolean;
  error: string | null;
  /** Nomor bab yang baru selesai dan perlu konfirmasi "Benar begini?" sebelum lanjut. */
  pendingReviewStage: number | null;
  /** True bila pesan asisten terakhir baru saja masuk (tampilkan bertahap kecuali kurangi gerakan). */
  animateLatest: boolean;
  onSendMessage: (text: string) => Promise<void>;
  onSaveSummary: (stage: number, text: string, confirmAndContinue: boolean) => Promise<void>;
  onProceedToBirth: () => void;
}

const REVEAL_STEP_CHARS = 3;
const REVEAL_INTERVAL_MS = 22;

/**
 * Langkah 3 & 4 — Dialog visual novel bersama Claudia + kartu ringkasan "Benar begini?" di akhir tiap bab.
 */
export function StepDialogue({
  detail,
  personaName,
  sending,
  error,
  pendingReviewStage,
  animateLatest,
  onSendMessage,
  onSaveSummary,
  onProceedToBirth,
}: StepDialogueProps) {
  const reducedMotion = useGalaxy((s) => s.prefs.reducedMotion);
  const [answer, setAnswer] = useState("");
  const [micBusy, setMicBusy] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [inspectingStage, setInspectingStage] = useState<number | null>(null);
  const [summaryDraft, setSummaryDraft] = useState("");
  const [savingSummary, setSavingSummary] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);

  const answerInputRef = useRef<HTMLTextAreaElement>(null);

  const chapters = useMemo(
    () => mapChapters(detail.stages, detail.interview.stage, detail.summaries),
    [detail.stages, detail.interview.stage, detail.summaries],
  );
  const completedCount = useMemo(
    () => countCompletedChapters(detail.stages, detail.interview.stage, detail.summaries),
    [detail.stages, detail.interview.stage, detail.summaries],
  );
  const finished = isInterviewFinished(detail.stages, detail.interview.stage);
  const activeChapter =
    chapters.find((c) => c.status === "current") ?? chapters[chapters.length - 1] ?? null;

  // Pesan Claudia terbaru untuk panggung visual novel.
  const assistantMessages = useMemo(
    () => detail.messages.filter((m) => m.role === "assistant"),
    [detail.messages],
  );
  const latestAssistant = assistantMessages[assistantMessages.length - 1] ?? null;
  const latestMessageKey = `${assistantMessages.length}:${latestAssistant?.content ?? ""}`;

  const chunks = useMemo(
    () => chunkProgressiveText(latestAssistant?.content ?? "", REVEAL_STEP_CHARS),
    [latestAssistant?.content],
  );
  const [visibleChunks, setVisibleChunks] = useState<number>(() =>
    reducedMotion || !animateLatest ? chunks.length : 0,
  );
  const revealTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (revealTimerRef.current !== null) {
      window.clearInterval(revealTimerRef.current);
      revealTimerRef.current = null;
    }
    if (!latestAssistant) {
      setVisibleChunks(0);
      return;
    }
    if (reducedMotion || !animateLatest) {
      setVisibleChunks(chunks.length);
      return;
    }
    setVisibleChunks(0);
    const total = chunks.length;
    revealTimerRef.current = window.setInterval(() => {
      setVisibleChunks((prev) => {
        if (prev >= total) {
          if (revealTimerRef.current !== null) {
            window.clearInterval(revealTimerRef.current);
            revealTimerRef.current = null;
          }
          return prev;
        }
        const next = prev + 1;
        if (next >= total && revealTimerRef.current !== null) {
          window.clearInterval(revealTimerRef.current);
          revealTimerRef.current = null;
        }
        return next;
      });
    }, REVEAL_INTERVAL_MS);
    return () => {
      if (revealTimerRef.current !== null) {
        window.clearInterval(revealTimerRef.current);
        revealTimerRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [latestMessageKey, reducedMotion, animateLatest]);

  const revealed = isRevealComplete(chunks, visibleChunks);
  const displayedText = revealed
    ? latestAssistant?.content ?? ""
    : sliceProgressiveChunks(chunks, visibleChunks);

  function skipReveal() {
    if (revealTimerRef.current !== null) {
      window.clearInterval(revealTimerRef.current);
      revealTimerRef.current = null;
    }
    if (!revealed) setVisibleChunks(chunks.length);
  }

  // Tekan Enter di mana saja saat teks sedang muncul bertahap untuk langsung menampilkan semuanya.
  useEffect(() => {
    if (revealed || sending) return;
    function onKeyDown(e: globalThis.KeyboardEvent) {
      if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "TEXTAREA" || tag === "INPUT" || tag === "BUTTON" || tag === "A") return;
      e.preventDefault();
      skipReveal();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealed, sending, chunks.length]);

  // Sinkronkan isi kartu ringkasan saat bab baru selesai atau pemilik memilih bab lama.
  const activeSummaryStage = pendingReviewStage ?? inspectingStage;
  const activeSummaryChapter = activeSummaryStage
    ? chapters.find((c) => c.n === activeSummaryStage) ?? null
    : null;

  useEffect(() => {
    if (activeSummaryStage !== null) {
      setSummaryDraft(detail.summaries[String(activeSummaryStage)] ?? "");
      setSummaryError(null);
    }
  }, [activeSummaryStage, detail.summaries]);

  async function submitAnswer() {
    if (sending || micBusy) return;
    if (!revealed && !answer.trim()) {
      skipReveal();
      return;
    }
    const trimmed = answer.trim();
    if (!trimmed) return;
    setAnswer("");
    try {
      await onSendMessage(trimmed);
    } catch {
      setAnswer(trimmed);
    }
  }

  function handleAnswerKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (!revealed && !answer.trim()) {
        skipReveal();
        return;
      }
      void submitAnswer();
    }
  }

  async function handleConfirmSummary() {
    if (activeSummaryStage === null || savingSummary) return;
    setSavingSummary(true);
    setSummaryError(null);
    const isPending = pendingReviewStage === activeSummaryStage;
    try {
      await onSaveSummary(activeSummaryStage, summaryDraft, isPending);
      if (!isPending) {
        setInspectingStage(null);
      } else if (finished) {
        onProceedToBirth();
      } else {
        window.setTimeout(() => answerInputRef.current?.focus(), 0);
      }
    } catch (e) {
      setSummaryError((e as Error).message);
    } finally {
      setSavingSummary(false);
    }
  }

  const accentColor = resolveClassColorVar(detail.interview.role_pack);
  const hasAnySummary = Object.keys(detail.summaries).some((k) => detail.summaries[k]?.trim());
  const earlierMessages = detail.messages.slice(0, Math.max(0, detail.messages.length - 1));

  return (
    <>
      <header className={styles.stepHeader}>
        <p className={styles.eyebrow}>
          Pembuatan karakter · {personaName}
        </p>
        <nav aria-label="Kemajuan bab wawancara" className={styles.chapterNav}>
          {chapters.map((ch) => {
            const clickable = ch.summary !== null;
            return (
              <button
                key={ch.n}
                type="button"
                className={styles.chapterPill}
                data-status={ch.status}
                data-clickable={clickable ? "true" : "false"}
                aria-current={ch.status === "current" ? "step" : undefined}
                title={clickable ? `${ch.label}: ${ch.title} — klik untuk ubah ringkasan` : ch.goal}
                disabled={!clickable}
                onClick={() => {
                  if (!clickable) return;
                  setInspectingStage((prev) => (prev === ch.n ? null : ch.n));
                }}
              >
                <span className={styles.chapterDot} aria-hidden="true" />
                <span>
                  {ch.label} · {ch.title}
                </span>
              </button>
            );
          })}
        </nav>
      </header>

      {error && (
        <div className={styles.alert} role="alert">
          {error}
        </div>
      )}

      <div className={styles.vnStage}>
        <ClaudiaAvatar accentColor={accentColor} thinking={sending} roleLabel={personaName} />

        <div className={styles.dialogueColumn}>
          <Panel
            as="section"
            className={styles.dialogueBox}
            data-revealing={!revealed && !sending ? "true" : "false"}
            aria-label="Dialog Claudia"
            tabIndex={!revealed && !sending ? 0 : undefined}
            onClick={() => {
              if (!revealed && !sending) skipReveal();
            }}
            onKeyDown={(e) => {
              if (!revealed && !sending && (e.key === "Enter" || e.key === " ")) {
                e.preventDefault();
                skipReveal();
              }
            }}
          >
            <div className={styles.dialogueMeta}>
              <span className={styles.speakerTag}>Claudia</span>
              <span className={styles.stageTag}>
                {finished
                  ? `Semua bab selesai (${completedCount}/${chapters.length})`
                  : activeChapter
                    ? `${activeChapter.label} · ${activeChapter.title}`
                    : "Memulai wawancara"}
              </span>
            </div>

            {sending ? (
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
                  Menyusun pemahaman dari ceritamu. Ini biasanya butuh beberapa detik — tidak perlu mengirim ulang.
                </p>
              </div>
            ) : latestAssistant ? (
              <>
                <p className={styles.dialogueText} aria-live={revealed ? "polite" : "off"}>
                  {displayedText}
                </p>
                {!revealed && (
                  <p className={styles.skipHint}>Klik teks atau tekan Enter untuk tampilkan semua.</p>
                )}
              </>
            ) : (
              <p className={styles.thinkingNote}>Menyiapkan sapaan pertama Claudia…</p>
            )}

            {earlierMessages.length > 1 && (
              <div className={styles.dialogueFooter}>
                <button
                  type="button"
                  className={styles.textLinkBtn}
                  aria-expanded={historyOpen}
                  onClick={(e) => {
                    e.stopPropagation();
                    setHistoryOpen((v) => !v);
                  }}
                >
                  {historyOpen
                    ? "Sembunyikan riwayat percakapan"
                    : `Lihat riwayat percakapan (${earlierMessages.length})`}
                </button>
                <span className={styles.fieldHint}>
                  Progres tersimpan otomatis — aman dimuat ulang kapan saja.
                </span>
              </div>
            )}
          </Panel>

          {historyOpen && earlierMessages.length > 0 && (
            <Panel as="section" className={styles.historyPanel} aria-label="Riwayat percakapan">
              {earlierMessages.map((msg, idx) => (
                <div key={idx} className={styles.historyTurn}>
                  <span className={styles.historySpeaker}>
                    {msg.role === "user" ? "Kamu" : "Claudia"} · Bab {msg.stage}
                  </span>
                  <p className={styles.historyText}>{msg.content}</p>
                </div>
              ))}
            </Panel>
          )}

          {activeSummaryStage !== null && activeSummaryChapter && (
            <Panel as="section" className={styles.summaryCard} aria-label="Ringkasan bab">
              <div className={styles.summaryHeader}>
                <h2 className={styles.summaryTitle}>Benar begini?</h2>
                <span className={styles.summarySubtitle}>
                  Ringkasan {activeSummaryChapter.label} · {activeSummaryChapter.title}
                </span>
              </div>
              <p className={styles.fieldHint}>
                Periksa poin di bawah ini dan perbaiki langsung bila ada yang kurang tepat sebelum melanjutkan.
              </p>
              <label htmlFor="stage-summary-editor" className={styles.fieldLabel}>
                Ringkasan {activeSummaryChapter.label}
              </label>
              <textarea
                id="stage-summary-editor"
                className={styles.textarea}
                value={summaryDraft}
                onChange={(e) => setSummaryDraft(e.target.value)}
                disabled={savingSummary}
              />
              {summaryError && (
                <p className={styles.fieldError} role="alert">
                  {summaryError}
                </p>
              )}
              <div className={styles.actionsRow}>
                {pendingReviewStage === null ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setInspectingStage(null)}
                    disabled={savingSummary}
                  >
                    Tutup
                  </Button>
                ) : (
                  <span className={styles.fieldHint}>
                    Bab selesai ({completedCount}/{chapters.length})
                  </span>
                )}
                <Button
                  variant="primary"
                  onClick={() => void handleConfirmSummary()}
                  disabled={savingSummary || !summaryDraft.trim()}
                >
                  {savingSummary
                    ? "Menyimpan ringkasan…"
                    : pendingReviewStage === null
                      ? "Simpan perubahan"
                      : finished
                        ? "Benar, lahirkan planet"
                        : "Benar, lanjutkan"}
                </Button>
              </div>
            </Panel>
          )}

          {pendingReviewStage === null && finished && (
            <Panel as="section" className={styles.finishPanel} aria-label="Wawancara selesai">
              <div>
                <h2 className={styles.classTitle}>Semua bab selesai</h2>
                <p className={styles.fieldHint} style={{ marginTop: "var(--space-1)" }}>
                  Claudia siap membentuk planet {personaName} beserta {completedCount} cincin bab dan usulan misinya.
                </p>
              </div>
              <Button variant="primary" onClick={onProceedToBirth} disabled={sending}>
                Lahirkan planet
              </Button>
            </Panel>
          )}

          {pendingReviewStage === null && !finished && (
            <Panel as="section" className={styles.answerPanel} aria-label="Jawaban pemilik">
              <label htmlFor="owner-answer-input" className={styles.fieldLabel}>
                Jawabanmu
              </label>
              <div className={styles.answerInputRow}>
                <textarea
                  ref={answerInputRef}
                  id="owner-answer-input"
                  className={`${styles.textarea} ${styles.answerTextarea}`}
                  value={answer}
                  onChange={(e) => setAnswer(e.target.value)}
                  onKeyDown={handleAnswerKeyDown}
                  placeholder="Ceritakan dengan konkret… (Enter untuk kirim, Shift+Enter baris baru)"
                  disabled={sending}
                />
                <MicButton disabled={sending} onBusyChange={setMicBusy} onTranscript={(text) => {
                  setAnswer((draft) => appendTranscript(draft, text));
                  answerInputRef.current?.focus();
                }} />
                <Button
                  variant="primary"
                  onClick={() => void submitAnswer()}
                  disabled={sending || micBusy || !answer.trim()}
                >
                  {sending ? "Mengirim…" : "Kirim"}
                </Button>
              </div>
              <div className={styles.answerMeta}>
                <span>Enter kirim · Shift+Enter baris baru</span>
                {hasAnySummary && (
                  <button
                    type="button"
                    className={styles.textLinkBtn}
                    disabled={sending}
                    onClick={onProceedToBirth}
                  >
                    Akhiri &amp; lahirkan planet sekarang →
                  </button>
                )}
              </div>
            </Panel>
          )}
        </div>
      </div>
    </>
  );
}
