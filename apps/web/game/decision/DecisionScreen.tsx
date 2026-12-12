"use client";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { api, fmtDate } from "@/lib/client";
import { useGalaxy } from "../store";
import { Button } from "../ui";
import { MicButton } from "../ui/MicButton";
import { appendTranscript } from "../ui/mic-state";
import {
  FINAL_STATE_LABEL,
  collectOpinions,
  createSubmitLock,
  decisionBlock,
  describeDecideError,
  describeDecider,
  expiryLabel,
  guardRemaining,
  parsePreview,
  previewWithoutOpinions,
  validateNote,
  type ApprovalRow,
  type RunStepRow,
} from "./helpers";
import { Opinions, PreviewView } from "./PreviewView";
import { CustomerReplyPreview, parseCustomerReplyPreview } from "./CustomerReplyPreview";
import styles from "./decision.module.css";

type Load =
  | { state: "loading" }
  | { state: "error"; text: string }
  | { state: "notfound" }
  | { state: "ready"; approval: ApprovalRow };

type Choice = "approved" | "note" | "rejected";

async function loadApproval(id: number): Promise<ApprovalRow | null> {
  const pending = await api<ApprovalRow[]>("GET", "/approvals?status=pending");
  const hit = pending.find((a) => a.id === id);
  if (hit) return hit;
  const all = await api<ApprovalRow[]>("GET", "/approvals");
  return all.find((a) => a.id === id) ?? null;
}

/** Jam untuk hitung mundur dan penjaga: rapat (100 ms) selama penjaga aktif, selebihnya per detik. */
function useNow(fast: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), fast ? 100 : 1000);
    return () => clearInterval(t);
  }, [fast]);
  return now;
}

/** Lama animasi dari token CSS (0 saat "Kurangi gerakan"). */
function motionMs(): number {
  const raw = getComputedStyle(document.documentElement).getPropertyValue("--motion-base");
  const n = Number.parseFloat(raw);
  return Number.isFinite(n) ? n : 0;
}

export interface DecisionScreenProps {
  /** null bila id di alamat bukan angka. */
  id: number | null;
  /** "judul" bila dibuka dari layar judul: kembali ke `/`, bukan `/peta`. */
  from?: string;
}

export function DecisionScreen({ id, from }: DecisionScreenProps) {
  const router = useRouter();
  const backHref = from === "judul" ? "/" : "/peta";
  const titleId = useId();
  const summaryId = useId();
  const noteId = useId();
  const noteErrId = useId();

  const galaxy = useGalaxy((s) => s.galaxy);
  const setDecisionOpen = useGalaxy((s) => s.setDecisionOpen);

  const [load, setLoad] = useState<Load>(id === null ? { state: "notfound" } : { state: "loading" });
  const [steps, setSteps] = useState<RunStepRow[]>([]);
  const [openedAt, setOpenedAt] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [closing, setClosing] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState("");
  const [micBusy, setMicBusy] = useState(false);
  const [noteError, setNoteError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [customerDirty, setCustomerDirty] = useState(false);

  const lock = useRef(createSubmitLock()).current;
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const closedRef = useRef(false);

  const approval = load.state === "ready" ? load.approval : null;
  const isPending = approval?.status === "pending";

  // Momen keputusan terbuka: peta dan adegan membaca bendera ini untuk meredup dan berhenti bergerak.
  useEffect(() => {
    setDecisionOpen(true);
    if (!useGalaxy.getState().galaxy) void useGalaxy.getState().refreshGalaxy();
    return () => setDecisionOpen(false);
  }, [setDecisionOpen]);

  const refresh = useCallback(async () => {
    if (id === null) return;
    try {
      const a = await loadApproval(id);
      setLoad(a ? { state: "ready", approval: a } : { state: "notfound" });
    } catch (e) {
      setLoad((prev) => (prev.state === "ready" ? prev : { state: "error", text: describeDecideError((e as Error).message).text }));
    }
  }, [id]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Langkah run (untuk pendapat add-on); gagal memuat = bagian pendapat tidak tampil.
  const runId = approval?.run_id;
  useEffect(() => {
    if (runId === undefined) return;
    let off = false;
    api<{ steps?: RunStepRow[] }>("GET", `/runs/${runId}`)
      .then((d) => {
        if (!off) setSteps(d.steps ?? []);
      })
      .catch(() => {});
    return () => {
      off = true;
    };
  }, [runId]);

  // Diputuskan dari tempat lain (chat/CLI) saat kartu terbuka: SSE menghapusnya dari daftar menunggu → muat keadaan akhir.
  const inPending = useGalaxy((s) => (id === null ? false : (s.galaxy?.pendingApprovals.some((a) => a.id === id) ?? null)));
  const seenPending = useRef(false);
  useEffect(() => {
    if (inPending === true) seenPending.current = true;
    else if (inPending === false && seenPending.current && isPending && !closedRef.current) {
      seenPending.current = false;
      void refresh();
    }
  }, [inPending, isPending, refresh]);

  // Kartu tampil dengan tombol: penjaga 1 detik dimulai di sini.
  const expiresMs = approval ? Date.parse(approval.expires_at) : NaN;
  const interactive = isPending;
  useEffect(() => {
    if (interactive && openedAt === null) setOpenedAt(Date.now());
  }, [interactive, openedAt]);

  // `guarded` memakai `now` (state) yang sama dengan `block`, supaya jam cepat baru berhenti setelah tampilan benar-benar aktif.
  const [fastClock, setFastClock] = useState(true);
  const now = useNow(interactive && fastClock);
  const guarded = openedAt === null || guardRemaining(openedAt, now) > 0;
  useEffect(() => {
    setFastClock(guarded);
  }, [guarded]);
  const expired = approval !== null && Number.isFinite(expiresMs) && expiresMs <= now;
  const block = decisionBlock({ openedAtMs: openedAt, nowMs: now, submitting, expired, closed: closing });
  const blocked = block !== null || micBusy || customerDirty;

  // Fokus awal ke judul, bukan tombol keputusan.
  const ready = load.state !== "loading";
  useEffect(() => {
    if (ready) titleRef.current?.focus({ preventScroll: true });
  }, [ready]);

  const leave = useCallback(() => {
    router.replace(backHref);
  }, [router, backHref]);

  // Esc = kembali tanpa memutuskan (di level dokumen, supaya tetap bekerja walau fokus belum/sudah keluar dari kartu).
  const escRef = useRef({ busy: false, keepNote: false });
  escRef.current = { busy: submitting || closing, keepNote: noteOpen && note.trim() !== "" };
  useEffect(() => {
    const onEsc = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (escRef.current.busy || escRef.current.keepNote) return; // jangan buang catatan yang sedang ditulis
      e.preventDefault();
      leave();
    };
    document.addEventListener("keydown", onEsc);
    return () => document.removeEventListener("keydown", onEsc);
  }, [leave]);

  // Tab dijaga tetap di dalam kartu.
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== "Tab") return;
    const root = dialogRef.current;
    if (!root) return;
    const items = Array.from(
      root.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], textarea:not([disabled]), [tabindex="0"]'),
    );
    if (items.length === 0) return;
    const first = items[0]!;
    const last = items[items.length - 1]!;
    const active = document.activeElement;
    if (e.shiftKey && (active === first || active === root || active === titleRef.current)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const submit = async (decision: "approved" | "rejected", withNote?: string) => {
    if (!approval || id === null) return;
    if (decisionBlock({ openedAtMs: openedAt, nowMs: Date.now(), submitting: false, expired: Date.parse(approval.expires_at) <= Date.now(), closed: closedRef.current })) return;
    if (!lock.enter()) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await api<{ resumeRunId?: number }>("POST", `/approvals/${id}/decide`, {
        decision,
        by: "web",
        expectedPreview: approval.preview_json,
        ...(withNote ? { note: withNote.trim() } : {}),
      });
      closedRef.current = true;
      const text =
        decision === "rejected"
          ? "Ditolak"
          : withNote
            ? "Disetujui dengan catatan — Claudia melanjutkan misi"
            : res.resumeRunId === undefined
              ? "Disetujui — Claudia melanjutkan setelah semua keputusan selesai"
              : "Disetujui — Claudia melanjutkan misi";
      useGalaxy.getState().transmit({ text, kind: decision === "rejected" ? "info" : "ok" });
      setClosing(true);
      window.setTimeout(leave, motionMs());
    } catch (e) {
      const d = describeDecideError((e as Error).message);
      setError(d.text);
      lock.leave();
      setSubmitting(false);
      if (d.kind === "already" || d.kind === "expired" || d.kind === "notfound") void refresh();
    }
  };

  /** Cek ulang dengan jam sungguhan saat diklik: tampilan bisa tertinggal sampai satu ketukan jam. */
  const blockedNow = () =>
    micBusy || customerDirty || decisionBlock({ openedAtMs: openedAt, nowMs: Date.now(), submitting, expired: expired || (approval !== null && Date.parse(approval.expires_at) <= Date.now()), closed: closing }) !== null;

  const choose = (choice: Choice) => {
    if (blockedNow()) return;
    if (choice === "note") {
      setNoteOpen(true);
      setNoteError(null);
      window.setTimeout(() => noteRef.current?.focus(), 0);
      return;
    }
    void submit(choice);
  };

  const sendWithNote = () => {
    if (blockedNow()) return;
    const problem = validateNote(note);
    if (problem) {
      setNoteError(problem);
      noteRef.current?.focus();
      return;
    }
    void submit("approved", note);
  };

  const preview = useMemo(() => (approval ? previewWithoutOpinions(approval.preview_json) : null), [approval]);
  const model = useMemo(() => parsePreview(preview), [preview]);
  const customerReply = parseCustomerReplyPreview(approval?.preview_json ?? null);
  const opinions = useMemo(() => (approval ? collectOpinions(approval.preview_json, steps) : []), [approval, steps]);

  const persona = approval ? galaxy?.personas.find((p) => p.id === approval.persona_id) : undefined;
  const personaName = persona?.name ?? approval?.persona_id ?? "";
  const agentId = approval ? galaxy?.activeRuns.find((r) => r.id === approval.run_id)?.agent : null;
  const crew = agentId ? (persona?.agents.find((a) => a.id === agentId)?.name ?? agentId) : null;

  const heading =
    load.state === "ready"
      ? load.approval.action
      : load.state === "loading"
        ? "Memuat keputusan…"
        : load.state === "notfound"
          ? "Permintaan tidak ditemukan"
          : "Keputusan belum bisa dimuat";

  const hint =
    block === "guard" && interactive ? "Tombol aktif sebentar lagi…" : block === "busy" ? "Mengirim keputusan…" : null;

  return (
    <div className={styles.scrim} data-closing={closing || undefined}>
      <div
        ref={dialogRef}
        className={styles.card}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={approval ? summaryId : undefined}
        aria-busy={load.state === "loading"}
        data-closing={closing || undefined}
        onKeyDown={onKeyDown}
      >
        <header className={styles.header}>
          <div className={styles.topRow}>
            <p className={styles.eyebrow}>{approval ? `Keputusan #${approval.id}` : "Keputusan"}</p>
            <Button variant="ghost" size="sm" onClick={leave} disabled={submitting || closing}>
              {isPending ? "Nanti saja" : "Kembali"}
            </Button>
          </div>
          <h1 id={titleId} ref={titleRef} tabIndex={-1} className={styles.title}>
            {heading}
          </h1>
          {approval ? (
            <>
              <p className={styles.meta}>
                <span>
                  Dari <strong>{personaName}</strong>
                </span>
                {crew ? (
                  <span>
                    Kru <strong>{crew}</strong>
                  </span>
                ) : null}
              </p>
              {isPending ? (
                <p className={styles.expiry} data-expired={expired || undefined}>
                  <time dateTime={approval.expires_at}>{expiryLabel(expiresMs, now)}</time>
                </p>
              ) : null}
            </>
          ) : null}
        </header>

        <div className={styles.body}>
          {load.state === "loading" ? <p className={styles.lead}>Sebentar, Claudia menyiapkan data keputusan.</p> : null}

          {load.state === "notfound" ? (
            <p className={styles.lead}>Tidak ada permintaan keputusan dengan nomor ini. Mungkin sudah dihapus.</p>
          ) : null}

          {load.state === "error" ? (
            <>
              <p className={styles.lead} role="alert">
                {load.text}
              </p>
              <div>
                <Button variant="ghost" onClick={() => void refresh()}>
                  Coba lagi
                </Button>
              </div>
            </>
          ) : null}

          {approval ? (
            <>
              <p id={summaryId} className={styles.summary}>
                {approval.summary}
              </p>

              {!isPending ? (
                <section className={styles.final} aria-label="Status keputusan" data-status={approval.status}>
                  <p className={styles.finalState}>{FINAL_STATE_LABEL[approval.status]}</p>
                  <p className={styles.muted}>
                    {[describeDecider(approval.decided_by), approval.decided_at ? fmtDate(approval.decided_at) : fmtDate(approval.expires_at)]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  {approval.note ? <p className={styles.finalNote}>Catatan: {approval.note}</p> : null}
                </section>
              ) : null}

              {customerReply && approval ? <CustomerReplyPreview key={approval.preview_json} approvalId={approval.id} preview={customerReply} pending={!!isPending && !expired} onSaved={refresh} onDirty={setCustomerDirty} /> : model.kind !== "empty" ? (
                <section className={styles.section} aria-labelledby={`${titleId}-data`}>
                  <h2 id={`${titleId}-data`} className={styles.sectionTitle}>
                    Data lengkap
                  </h2>
                  <PreviewView model={model} />
                </section>
              ) : null}

              <Opinions items={opinions} />
            </>
          ) : null}
        </div>

        {approval && isPending ? (
          <footer className={styles.footer}>
            {expired ? (
              <p className={styles.expiredNote} role="alert">
                Permintaan ini sudah kedaluwarsa. Claudia tidak akan menjalankannya; minta lagi bila masih perlu.
              </p>
            ) : (
              <>
                {noteOpen ? (
                  <div className={styles.noteBox}>
                    <label htmlFor={noteId} className={styles.noteLabel}>
                      Catatan untuk Claudia <span className={styles.muted}>(wajib diisi)</span>
                    </label>
                    <textarea
                      id={noteId}
                      ref={noteRef}
                      className={styles.textarea}
                      rows={3}
                      maxLength={2000}
                      value={note}
                      required
                      aria-required="true"
                      aria-invalid={noteError ? true : undefined}
                      aria-describedby={noteError ? noteErrId : undefined}
                      placeholder="Contoh: setujui, tapi lewati baris NIM 2101"
                      onChange={(e) => {
                        setNote(e.target.value);
                        if (noteError) setNoteError(null);
                      }}
                    />
                    {noteError ? (
                      <p id={noteErrId} className={styles.fieldError} role="alert">
                        {noteError}
                      </p>
                    ) : null}
                    <div className={styles.noteActions}>
                      <MicButton disabled={submitting} onBusyChange={setMicBusy} onTranscript={(text) => {
                        setNote((draft) => appendTranscript(draft, text, 2000));
                        noteRef.current?.focus();
                      }} />
                      <Button
                        variant="gold"
                        className={styles.choiceBtn}
                        aria-disabled={blocked}
                        data-blocked={blocked || undefined}
                        onClick={sendWithNote}
                      >
                        Kirim persetujuan
                      </Button>
                      <Button
                        variant="ghost"
                        className={styles.choiceBtn}
                        onClick={() => {
                          setNoteOpen(false);
                          setNoteError(null);
                        }}
                        disabled={submitting}
                      >
                        Batal
                      </Button>
                    </div>
                  </div>
                ) : null}

                <div className={styles.wheel} role="group" aria-label="Pilihan keputusan">
                  <Button
                    variant="ghost"
                    className={`${styles.choice} ${styles.choiceOk}`}
                    aria-disabled={blocked}
                    data-blocked={blocked || undefined}
                    onClick={() => choose("approved")}
                  >
                    <span className={styles.choiceLabel}>Setujui</span>
                    <span className={styles.choiceHint}>Claudia melanjutkan aksi ini</span>
                  </Button>
                  <Button
                    variant="ghost"
                    className={`${styles.choice} ${styles.choiceNote}`}
                    aria-disabled={blocked}
                    aria-expanded={noteOpen}
                    data-blocked={blocked || undefined}
                    onClick={() => choose("note")}
                  >
                    <span className={styles.choiceLabel}>Setujui dengan catatan</span>
                    <span className={styles.choiceHint}>Beri arahan tambahan</span>
                  </Button>
                  <Button
                    variant="ghost"
                    className={`${styles.choice} ${styles.choiceBad}`}
                    aria-disabled={blocked}
                    data-blocked={blocked || undefined}
                    onClick={() => choose("rejected")}
                  >
                    <span className={styles.choiceLabel}>Tolak</span>
                    <span className={styles.choiceHint}>Aksi ini dibatalkan</span>
                  </Button>
                </div>
                <p className={styles.status} aria-live="polite">
                  {hint ?? " "}
                </p>
                {error ? (
                  <p className={styles.error} role="alert">
                    {error}
                  </p>
                ) : null}
              </>
            )}
          </footer>
        ) : null}
      </div>
    </div>
  );
}
