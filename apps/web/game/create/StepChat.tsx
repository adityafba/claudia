"use client";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Button } from "../ui";
import { MicButton } from "../ui/MicButton";
import { appendTranscript } from "../ui/mic-state";
import {
  ATTACH_ACCEPT, ATTACH_MAX_BYTES, activeStage, customRole, formatBytes, linesToList, missingSlots, ringGeometry,
  slotLabel, stageViews, summaryAnchors, toChatMessages, toggleId,
} from "./chat";
import { isInterviewFinished } from "./helpers";
import type { ChatMessage, InterviewDetailDto, RoleChoice, StageView } from "./types";
import styles from "./chat.module.css";

export interface SendOptions {
  skip?: boolean;
  editLast?: boolean;
}

export interface StepChatProps {
  detail: InterviewDetailDto;
  personaName: string;
  sending: boolean;
  /** Teks Claudia yang sedang mengalir; null bila tidak ada giliran berjalan. */
  streamingText: string | null;
  /** Gelembung pemilik yang baru dikirim (tampil sebelum tersimpan). */
  pendingUserText: string | null;
  error: string | null;
  pendingReviewStage: number | null;
  onSend: (text: string, opts?: SendOptions) => Promise<void>;
  onSaveSummary: (stage: number, text: string, confirmAndContinue: boolean) => Promise<void>;
  onChooseRoles: (roles: RoleChoice[]) => Promise<void>;
  onAttach: (file: File) => Promise<void>;
  onProceedToBirth: (opts?: { singleMission?: boolean }) => void;
  /** Tempat kontrol tambahan di kotak tulis (mis. tombol mikrofon). */
  composerExtras?: ReactNode;
}

/** Wawancara sebagai chat seperti Claude: riwayat penuh, jawaban mengalir, ringkasan & peran di dalam chat. */
export function StepChat(props: StepChatProps) {
  const { detail, personaName, sending, streamingText, pendingUserText, error, pendingReviewStage } = props;
  const stages = useMemo(() => stageViews(detail), [detail]);
  const state = detail.state;
  const current = detail.interview.stage;
  const finished = isInterviewFinished(detail.stages, current);
  const stage = activeStage(stages, current);
  const missing = missingSlots(stage);
  const messages = useMemo(() => toChatMessages(detail), [detail]);
  const anchors = useMemo(() => summaryAnchors(messages, detail.summaries), [messages, detail.summaries]);
  const hasAnySummary = Object.values(detail.summaries).some((t) => t?.trim());
  const lastUserIndex = messages.map((m) => m.role).lastIndexOf("user");
  const rolesPending = state?.roles.status === "menunggu" && state.roles.proposed.length > 0;

  const [panelOpen, setPanelOpen] = useState(false);
  const [answer, setAnswer] = useState("");
  const [micBusy, setMicBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [attachError, setAttachError] = useState<string | null>(null);
  const [attaching, setAttaching] = useState(false);
  const logRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const chatRef = useRef<HTMLElement>(null);
  const [height, setHeight] = useState<number | null>(null);

  // Tinggi chat = sisa layar di bawah posisinya (kepala halaman dan footer tetap berbeda tiap lebar layar).
  useEffect(() => {
    function fit() {
      const el = chatRef.current;
      if (!el) return;
      const top = el.getBoundingClientRect().top + window.scrollY;
      setHeight(Math.max(460, Math.floor(window.innerHeight - top - 44)));
    }
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);

  // Ikuti pesan terbaru kecuali pemilik sedang menggulir ke atas.
  useEffect(() => {
    const el = logRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [messages.length, streamingText, pendingUserText, pendingReviewStage, rolesPending, finished]);

  const composerLocked = sending || pendingReviewStage !== null || rolesPending || finished;

  async function submit(opts: SendOptions = {}) {
    const text = answer.trim();
    if (sending || (!text && !opts.skip)) return;
    const wasEditing = editing;
    setAnswer("");
    setEditing(false);
    stickRef.current = true;
    try {
      await props.onSend(opts.skip ? "" : text, { ...opts, editLast: wasEditing || undefined });
    } catch {
      if (!opts.skip) setAnswer(text);
      setEditing(wasEditing);
    }
    window.setTimeout(() => inputRef.current?.focus(), 0);
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submit();
    }
  }

  async function pickFile(file: File | undefined) {
    if (!file) return;
    setAttachError(null);
    if (file.size > ATTACH_MAX_BYTES) {
      setAttachError("Lampiran terlalu besar (maks 10 MB).");
      return;
    }
    setAttaching(true);
    try {
      await props.onAttach(file);
    } catch (e) {
      setAttachError((e as Error).message);
    } finally {
      setAttaching(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  return (
    <section ref={chatRef} className={styles.chat} style={height ? { height } : undefined} aria-label={`Wawancara ${personaName}`}>
      <header className={styles.head}>
        <div className={styles.headText}>
          <p className={styles.eyebrow}>{state?.update ? "Ajari lagi" : "Wawancara"} · {personaName}</p>
          <p className={styles.chapterLine}>
            {finished ? "Semua bab selesai" : stage ? `Bab ${stage.n} dari ${stages.length} · ${stage.title}` : "Memulai"}
          </p>
          <ol className={styles.progress} aria-label="Kemajuan bab">
            {stages.map((s) => (
              <li
                key={s.n}
                className={styles.progressSeg}
                data-status={s.n < current ? "done" : s.n === current ? "current" : "upcoming"}
                title={`Bab ${s.n} · ${s.title}`}
              >
                <span className={styles.srOnly}>
                  Bab {s.n} {s.title}: {s.n < current ? "selesai" : s.n === current ? "sedang berjalan" : "belum"}
                </span>
              </li>
            ))}
          </ol>
        </div>
        {stage && state?.deep && (
          <button
            type="button"
            className={styles.ringButton}
            aria-expanded={panelOpen}
            aria-controls="kelengkapan-panel"
            onClick={() => setPanelOpen((v) => !v)}
          >
            <CoverageRing percent={stage.coverage} size={44} />
            <span className={styles.ringButtonLabel}>Kelengkapan</span>
          </button>
        )}
      </header>

      <div className={styles.body}>
        <div
          ref={logRef}
          className={styles.log}
          role="log"
          aria-live="polite"
          aria-busy={sending}
          onScroll={(e) => {
            const el = e.currentTarget;
            stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
          }}
        >
          {messages.length === 0 && !sending && <p className={styles.empty}>Menyiapkan sapaan pertama Claudia…</p>}
          {messages.map((m, i) => (
            <div key={m.key} className={styles.turnGroup}>
              <Bubble
                message={m}
                canEdit={i === lastUserIndex && !!state?.canEditLast && !sending && !editing}
                onEdit={() => {
                  setAnswer(m.content);
                  setEditing(true);
                  window.setTimeout(() => inputRef.current?.focus(), 0);
                }}
              />
              {(anchors.get(i) ?? []).map((n) => (
                <SummaryCard
                  key={`sum-${n}`}
                  stage={stages.find((s) => s.n === n)}
                  n={n}
                  text={detail.summaries[String(n)] ?? ""}
                  pending={pendingReviewStage === n}
                  finished={finished}
                  onSave={props.onSaveSummary}
                  onProceed={() => props.onProceedToBirth()}
                />
              ))}
            </div>
          ))}
          {pendingUserText !== null && <Bubble message={{ key: "pending-user", role: "user", content: pendingUserText, stage: current }} />}
          {streamingText !== null && <Bubble message={{ key: "pending", role: "assistant", content: streamingText, stage: current, pending: true }} />}

          {rolesPending && pendingReviewStage === null && !sending && state && (
            <RolePicker proposed={state.roles.proposed} onChoose={props.onChooseRoles} />
          )}

          {finished && pendingReviewStage === null && !sending && (
            <div className={styles.finishCard}>
              <p className={styles.cardTitle}>Semua bab selesai</p>
              <p className={styles.cardText}>Claudia siap membentuk planet {personaName} beserta misi dan kontraknya.</p>
              <Button variant="primary" onClick={() => props.onProceedToBirth()}>
                Lahirkan planet
              </Button>
            </div>
          )}
        </div>

        {stage && state?.deep && (
          <aside id="kelengkapan-panel" className={styles.side} data-open={panelOpen ? "true" : "false"} aria-label="Kelengkapan bab">
            <div className={styles.sideRing}>
              <CoverageRing percent={stage.coverage} size={84} />
              <div>
                <p className={styles.sideTitle}>Kelengkapan bab {stage.n}</p>
                <p className={styles.sideSub}>{stage.title}</p>
              </div>
            </div>
            {missing.length > 0 ? (
              <>
                <p className={styles.sideLabel}>Yang masih perlu kuketahui:</p>
                <ul className={styles.missingList}>
                  {missing.map((s) => (
                    <li key={s.id} data-required={s.required ? "true" : "false"}>
                      {slotLabel(s)}
                      {!s.required && <span className={styles.optional}> (boleh dilewati)</span>}
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className={styles.sideSub}>{finished ? "Semua yang perlu sudah terkumpul." : "Bab ini sudah lengkap."}</p>
            )}
            {state.roles.status === "dipilih" && state.roles.chosen.length > 0 && (
              <div className={styles.chosenRoles}>
                <p className={styles.sideLabel}>Peran Claudia</p>
                <ul className={styles.chipList}>
                  {state.roles.chosen.map((r) => (
                    <li key={r.id} className={styles.chip}>
                      {r.title}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {hasAnySummary && !finished && (
              <button type="button" className={styles.linkBtn} onClick={() => props.onProceedToBirth({ singleMission: true })} disabled={sending}>
                Cukup dulu, mulai dari satu misi →
              </button>
            )}
          </aside>
        )}
      </div>

      {(error || attachError) && (
        <div className={styles.alert} role="alert">
          {error ?? attachError}
        </div>
      )}

      <footer className={styles.composer} aria-label="Kotak jawaban">
        {state && state.attachments.length > 0 && (
          <ul className={styles.chipList} aria-label="Lampiran">
            {state.attachments.map((a) => (
              <li key={a.name} className={styles.chip}>
                📎 {a.name} <span className={styles.chipMeta}>{formatBytes(a.bytes)}</span>
              </li>
            ))}
          </ul>
        )}
        {editing && (
          <div className={styles.editBanner}>
            <span>Mengubah jawaban terakhir</span>
            <button
              type="button"
              className={styles.linkBtn}
              onClick={() => {
                setEditing(false);
                setAnswer("");
              }}
            >
              Batal
            </button>
          </div>
        )}
        <label htmlFor="chat-answer" className={styles.srOnly}>
          Jawabanmu
        </label>
        <div className={styles.inputRow}>
          <MicButton
            disabled={sending || (composerLocked && !editing)}
            onBusyChange={setMicBusy}
            onTranscript={(text) => setAnswer((draft) => appendTranscript(draft, text))}
          />
          <textarea
            ref={inputRef}
            id="chat-answer"
            className={styles.input}
            rows={2}
            value={answer}
            onChange={(e) => setAnswer(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder={
              pendingReviewStage !== null
                ? "Periksa ringkasan di atas dulu…"
                : rolesPending
                  ? "Pilih peran Claudia di atas dulu…"
                  : finished
                    ? "Wawancara selesai."
                    : "Tulis jawabanmu… (Enter kirim, Shift+Enter baris baru)"
            }
            disabled={composerLocked && !editing}
          />
          <Button variant="primary" onClick={() => void submit()} disabled={sending || micBusy || !answer.trim() || (composerLocked && !editing)}>
            {sending ? "…" : "Kirim"}
          </Button>
        </div>
        <div className={styles.tools}>
          <input
            ref={fileRef}
            type="file"
            accept={ATTACH_ACCEPT}
            className={styles.srOnly}
            tabIndex={-1}
            aria-hidden="true"
            onChange={(e) => void pickFile(e.target.files?.[0])}
          />
          <button type="button" className={styles.toolBtn} onClick={() => fileRef.current?.click()} disabled={attaching || finished}>
            {attaching ? "Melampirkan…" : "Lampirkan contoh"}
          </button>
          {props.composerExtras}
          {state?.asking && !composerLocked && (
            <button type="button" className={styles.toolBtn} onClick={() => void submit({ skip: true })}>
              Lewati pertanyaan ini
            </button>
          )}
          <span className={styles.hint}>Enter kirim · Shift+Enter baris baru</span>
        </div>
      </footer>
    </section>
  );
}

function ChatAvatar({ thinking = false }: { thinking?: boolean }) {
  const uid = useId();
  return (
    <span className={styles.avatar} data-thinking={thinking ? "true" : "false"} aria-hidden="true">
      <svg viewBox="0 0 40 40" focusable="false">
        <defs>
          <radialGradient id={`${uid}-c`} cx="38%" cy="34%" r="64%">
            <stop offset="0%" stopColor="#fff6e0" />
            <stop offset="45%" stopColor="var(--color-teal-300)" />
            <stop offset="100%" stopColor="var(--class-color, var(--color-teal-500))" />
          </radialGradient>
        </defs>
        <circle cx="20" cy="20" r="18" fill="none" stroke="var(--color-line-soft)" />
        <circle cx="20" cy="20" r="11" fill={`url(#${uid}-c)`} />
        <ellipse cx="20" cy="20" rx="17" ry="5" fill="none" stroke="var(--color-teal-300)" strokeOpacity="0.5" transform="rotate(-24 20 20)" />
      </svg>
    </span>
  );
}

function Bubble({ message, canEdit = false, onEdit }: { message: ChatMessage; canEdit?: boolean; onEdit?: () => void }) {
  const mine = message.role === "user";
  const typing = message.pending && !message.content;
  return (
    <div className={styles.row} data-role={message.role}>
      {!mine && <ChatAvatar thinking={!!message.pending} />}
      <div className={styles.bubbleWrap}>
        <span className={styles.srOnly}>{mine ? "Kamu:" : "Claudia:"}</span>
        <div className={styles.bubble} data-role={message.role} data-pending={message.pending ? "true" : "false"}>
          {typing ? (
            <span className={styles.typing} role="status">
              Claudia sedang mengetik
              <span className={styles.dots} aria-hidden="true">
                <span />
                <span />
                <span />
              </span>
            </span>
          ) : (
            message.content
          )}
        </div>
        {canEdit && (
          <button type="button" className={styles.editBtn} onClick={onEdit}>
            Ubah jawaban
          </button>
        )}
      </div>
    </div>
  );
}

export function CoverageRing({ percent, size }: { percent: number; size: number }) {
  const r = size / 2 - 4;
  const g = ringGeometry(percent, r);
  return (
    <span className={styles.ring} style={{ width: size, height: size }} role="img" aria-label={`Kelengkapan ${g.value} persen`}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true" focusable="false">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--color-line-soft)" strokeWidth="3" />
        <circle
          className={styles.ringValue}
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="var(--color-teal-300)"
          strokeWidth="3"
          strokeLinecap="round"
          strokeDasharray={g.circumference}
          strokeDashoffset={g.offset}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      <span className={styles.ringText} style={{ fontSize: size < 60 ? 11 : 16 }}>
        {g.value}%
      </span>
    </span>
  );
}

function SummaryCard({
  stage, n, text, pending, finished, onSave, onProceed,
}: {
  stage: StageView | undefined;
  n: number;
  text: string;
  pending: boolean;
  finished: boolean;
  onSave: (stage: number, text: string, confirm: boolean) => Promise<void>;
  onProceed: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(text);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => setDraft(text), [text]);

  async function save(confirm: boolean) {
    setSaving(true);
    setErr(null);
    try {
      await onSave(n, draft, confirm);
      setEditing(false);
      if (confirm && finished) onProceed();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className={styles.summary} data-pending={pending ? "true" : "false"}>
      <div className={styles.summaryHead}>
        <p className={styles.cardTitle}>{pending ? "Benar begini?" : `Ringkasan bab ${n}`}</p>
        <span className={styles.cardMeta}>
          Bab {n}
          {stage ? ` · ${stage.title}` : ""}
          {stage && stage.slots.length > 0 ? ` · ${stage.coverage}%` : ""}
        </span>
      </div>
      {editing ? (
        <>
          <label className={styles.srOnly} htmlFor={`sum-${n}`}>
            Ringkasan bab {n}
          </label>
          <textarea id={`sum-${n}`} className={styles.summaryInput} value={draft} onChange={(e) => setDraft(e.target.value)} disabled={saving} />
        </>
      ) : (
        <p className={styles.summaryText}>{text}</p>
      )}
      {err && (
        <p className={styles.fieldError} role="alert">
          {err}
        </p>
      )}
      <div className={styles.cardActions}>
        {editing ? (
          <>
            <Button variant="ghost" size="sm" onClick={() => setEditing(false)} disabled={saving}>
              Batal
            </Button>
            <Button variant="primary" size="sm" onClick={() => void save(pending)} disabled={saving || !draft.trim()}>
              {saving ? "Menyimpan…" : pending ? "Simpan & lanjutkan" : "Simpan"}
            </Button>
          </>
        ) : (
          <>
            <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>
              Ubah
            </Button>
            {pending && (
              <Button variant="primary" size="sm" onClick={() => void save(true)} disabled={saving}>
                {finished ? "Benar, lahirkan planet" : "Benar, lanjutkan"}
              </Button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function RolePicker({ proposed, onChoose }: { proposed: RoleChoice[]; onChoose: (roles: RoleChoice[]) => Promise<void> }) {
  const [selected, setSelected] = useState<string[]>([]);
  const [edits, setEdits] = useState<Record<string, RoleChoice>>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [customOpen, setCustomOpen] = useState(false);
  const [customTitle, setCustomTitle] = useState("");
  const [customMissions, setCustomMissions] = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const roles = proposed.map((r) => edits[r.id] ?? r);
  const custom = customOpen ? customRole(customTitle, customMissions) : null;
  const chosen = [...roles.filter((r) => selected.includes(r.id)), ...(custom ? [custom] : [])];

  async function confirm() {
    if (chosen.length === 0) return;
    setSaving(true);
    setErr(null);
    try {
      await onChoose(chosen.slice(0, 3));
    } catch (e) {
      setErr((e as Error).message);
      setSaving(false);
    }
  }

  return (
    <div className={styles.roles} role="group" aria-label="Usulan peran Claudia">
      <p className={styles.cardTitle}>Mau Claudia jadi apa untukmu?</p>
      <p className={styles.cardText}>Pilih satu atau lebih (maks 3). Kamu bisa mengubah judul dan misinya.</p>
      <div className={styles.roleGrid}>
        {roles.map((r) => {
          const on = selected.includes(r.id);
          return (
            <div key={r.id} className={styles.roleCard} data-selected={on ? "true" : "false"}>
              {editingId === r.id ? (
                <RoleEditor
                  role={r}
                  onDone={(next) => {
                    setEdits((m) => ({ ...m, [r.id]: next }));
                    setEditingId(null);
                    if (!selected.includes(r.id)) setSelected((s) => [...s, r.id]);
                  }}
                  onCancel={() => setEditingId(null)}
                />
              ) : (
                <>
                  <button type="button" className={styles.roleSelect} aria-pressed={on} onClick={() => setSelected((s) => toggleId(s, r.id))}>
                    <span className={styles.check} aria-hidden="true">
                      {on ? "✓" : ""}
                    </span>
                    <span className={styles.roleTitle}>{r.title}</span>
                  </button>
                  {r.summary && <p className={styles.roleSummary}>{r.summary}</p>}
                  <p className={styles.roleLabel}>Contoh misi</p>
                  <ul className={styles.roleList}>
                    {r.missions.slice(0, 3).map((m, i) => (
                      <li key={i}>{m}</li>
                    ))}
                  </ul>
                  {r.approvals.length > 0 && (
                    <p className={styles.roleNote}>
                      <span className={styles.roleLabelInline}>Perlu izinmu:</span> {r.approvals.join(", ")}
                    </p>
                  )}
                  {r.limits && r.limits.length > 0 && (
                    <p className={styles.roleNote}>
                      <span className={styles.roleLabelInline}>Belum bisa:</span> {r.limits.join(" ")}
                    </p>
                  )}
                  <button type="button" className={styles.linkBtn} onClick={() => setEditingId(r.id)}>
                    Ubah peran ini
                  </button>
                </>
              )}
            </div>
          );
        })}
        <div className={styles.roleCard} data-selected={custom ? "true" : "false"}>
          {customOpen ? (
            <>
              <label className={styles.fieldLabel} htmlFor="peran-lain-judul">
                Peran lain
              </label>
              <input id="peran-lain-judul" className={styles.field} value={customTitle} onChange={(e) => setCustomTitle(e.target.value)} placeholder="mis. Admin gudang" />
              <label className={styles.fieldLabel} htmlFor="peran-lain-misi">
                Misinya (satu per baris)
              </label>
              <textarea id="peran-lain-misi" className={styles.summaryInput} value={customMissions} onChange={(e) => setCustomMissions(e.target.value)} />
            </>
          ) : (
            <button type="button" className={styles.roleSelect} onClick={() => setCustomOpen(true)}>
              <span className={styles.check} aria-hidden="true">
                +
              </span>
              <span className={styles.roleTitle}>Peran lain…</span>
            </button>
          )}
        </div>
      </div>
      {err && (
        <p className={styles.fieldError} role="alert">
          {err}
        </p>
      )}
      <div className={styles.cardActions}>
        <span className={styles.cardMeta}>{chosen.length ? `${chosen.length} peran dipilih` : "Belum ada yang dipilih"}</span>
        <Button variant="primary" onClick={() => void confirm()} disabled={saving || chosen.length === 0 || chosen.length > 3}>
          {saving ? "Menyimpan…" : "Pakai peran ini"}
        </Button>
      </div>
    </div>
  );
}

function RoleEditor({ role, onDone, onCancel }: { role: RoleChoice; onDone: (r: RoleChoice) => void; onCancel: () => void }) {
  const [title, setTitle] = useState(role.title);
  const [missions, setMissions] = useState(role.missions.join("\n"));
  const [approvals, setApprovals] = useState(role.approvals.join("\n"));
  const id = useId();
  return (
    <div className={styles.roleEditor}>
      <label className={styles.fieldLabel} htmlFor={`${id}-t`}>
        Judul peran
      </label>
      <input id={`${id}-t`} className={styles.field} value={title} onChange={(e) => setTitle(e.target.value)} />
      <label className={styles.fieldLabel} htmlFor={`${id}-m`}>
        Misi (satu per baris)
      </label>
      <textarea id={`${id}-m`} className={styles.summaryInput} value={missions} onChange={(e) => setMissions(e.target.value)} />
      <label className={styles.fieldLabel} htmlFor={`${id}-a`}>
        Perlu izinmu (satu per baris)
      </label>
      <textarea id={`${id}-a`} className={styles.summaryInput} value={approvals} onChange={(e) => setApprovals(e.target.value)} />
      <div className={styles.cardActions}>
        <Button variant="ghost" size="sm" onClick={onCancel}>
          Batal
        </Button>
        <Button
          variant="primary"
          size="sm"
          disabled={!title.trim()}
          onClick={() => onDone({ ...role, title: title.trim(), missions: linesToList(missions), approvals: linesToList(approvals) })}
        >
          Simpan
        </Button>
      </div>
    </div>
  );
}
