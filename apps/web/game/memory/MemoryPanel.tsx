"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/client";
import { useGalaxy, type TransmissionKind } from "../store";
import { Button, Switch } from "../ui";
import {
  buildMemoryListPath,
  EDITABLE_KINDS,
  forgetSingleConfirm,
  formatMemoryDate,
  kindLabel,
  MEMORY_TEXT_MAX,
  sourceLabel,
  splitAndGroupMemories,
  validateMemoryDraft,
} from "./helpers";
import type { EditableMemoryKind, MemoryDto, MemoryScope } from "./types";
import styles from "./memory.module.css";

export interface MemoryPanelProps {
  scope: MemoryScope;
  /** Wajib bila scope === "persona". */
  personaId?: string;
  /** Nama ramah untuk teks kosong dan placeholder (mis. "Dosen" atau "semua planet"). */
  scopeTitle?: string;
  /** Callback opsional saat daftar berubah (mis. untuk memperbarui lencana jumlah di header bagian). */
  onSummaryChange?: (summary: { total: number; pinned: number; proposals: number }) => void;
  /** Callback opsional untuk notifikasi; bila tidak diberikan, memakai transmisi galaksi. */
  onFeedback?: (text: string, kind?: TransmissionKind) => void;
}

export function MemoryPanel({
  scope,
  personaId,
  scopeTitle,
  onSummaryChange,
  onFeedback,
}: MemoryPanelProps) {
  const [items, setItems] = useState<MemoryDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  // Tambah ingatan manual
  const [adding, setAdding] = useState(false);
  const [newText, setNewText] = useState("");
  const [newKind, setNewKind] = useState<EditableMemoryKind>("fakta");
  const [newPinned, setNewPinned] = useState(true);
  const [addErr, setAddErr] = useState<string | null>(null);
  const [addBusy, setAddBusy] = useState(false);
  const addInputRef = useRef<HTMLTextAreaElement>(null);

  // Ubah & lupakan per baris
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editText, setEditText] = useState("");
  const [editKind, setEditKind] = useState<EditableMemoryKind>("fakta");
  const [editErr, setEditErr] = useState<string | null>(null);
  const [forgettingId, setForgettingId] = useState<number | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  const notify = useCallback(
    (text: string, kind: TransmissionKind = "ok") => {
      if (onFeedback) onFeedback(text, kind);
      else useGalaxy.getState().transmit({ text, kind });
    },
    [onFeedback],
  );

  const listPath = useMemo(
    () =>
      buildMemoryListPath({
        persona: scope === "owner" ? "owner" : personaId,
        limit: 500,
      }),
    [scope, personaId],
  );

  const load = useCallback(async () => {
    try {
      const res = await api<{ memories: MemoryDto[] }>("GET", listPath);
      setItems(res.memories);
      setError(null);
    } catch (e) {
      setError((e as Error).message || "Ingatan belum bisa dimuat.");
    } finally {
      setLoading(false);
    }
  }, [listPath]);

  useEffect(() => {
    setLoading(true);
    setEditingId(null);
    setForgettingId(null);
    void load();
  }, [load]);

  useEffect(() => {
    if (!onSummaryChange) return;
    const pinned = items.filter((m) => m.pinned && m.status === "aktif").length;
    const proposals = items.filter((m) => m.status === "usulan").length;
    onSummaryChange({ total: items.length, pinned, proposals });
  }, [items, onSummaryChange]);

  const grouped = useMemo(() => splitAndGroupMemories(items, query), [items, query]);
  const pinnedCount = useMemo(() => items.filter((m) => m.pinned && m.status === "aktif").length, [items]);
  const proposalCount = useMemo(() => items.filter((m) => m.status === "usulan").length, [items]);

  const openComposer = () => {
    setAdding(true);
    setAddErr(null);
    requestAnimationFrame(() => addInputRef.current?.focus());
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddErr(null);
    const check = validateMemoryDraft(newText);
    if (!check.ok) {
      setAddErr(check.error);
      return;
    }
    setAddBusy(true);
    try {
      await api<MemoryDto>("POST", "/memories", {
        scope,
        ...(scope === "persona" ? { personaId } : {}),
        kind: newKind,
        text: check.text,
        pinned: newPinned,
      });
      setNewText("");
      setNewKind("fakta");
      setNewPinned(true);
      setAdding(false);
      await load();
      notify(newPinned ? "Ingatan disimpan dan disematkan." : "Ingatan disimpan.", "ok");
    } catch (err) {
      setAddErr((err as Error).message);
    } finally {
      setAddBusy(false);
    }
  };

  const handleTogglePin = async (m: MemoryDto) => {
    setError(null);
    setBusyId(m.id);
    try {
      await api<MemoryDto>("PATCH", `/memories/${m.id}`, { pinned: !m.pinned });
      await load();
      notify(
        !m.pinned ? "Ingatan disematkan — selalu dimuat di tiap sesi." : "Sematan dilepas.",
        "info",
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const handleApproveProposal = async (m: MemoryDto) => {
    setError(null);
    setBusyId(m.id);
    try {
      await api<MemoryDto>("PATCH", `/memories/${m.id}`, { status: "aktif" });
      await load();
      notify("Usulan Claudia disetujui dan masuk ke ingatan aktif.", "ok");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const handleRejectProposal = async (m: MemoryDto) => {
    setError(null);
    setBusyId(m.id);
    try {
      await api("DELETE", `/memories/${m.id}`, {});
      await load();
      notify("Usulan Claudia ditolak dan dihapus.", "info");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const startEdit = (m: MemoryDto) => {
    setForgettingId(null);
    setEditingId(m.id);
    setEditText(m.text);
    setEditKind(m.kind === "jejak" ? "fakta" : m.kind);
    setEditErr(null);
  };

  const handleSaveEdit = async (m: MemoryDto) => {
    setEditErr(null);
    const check = validateMemoryDraft(editText);
    if (!check.ok) {
      setEditErr(check.error);
      return;
    }
    setBusyId(m.id);
    try {
      const payload: { text: string; kind?: EditableMemoryKind } = { text: check.text };
      if (m.kind !== "jejak" && editKind !== m.kind) payload.kind = editKind;
      await api<MemoryDto>("PATCH", `/memories/${m.id}`, payload);
      setEditingId(null);
      await load();
      notify("Ingatan diperbarui.", "ok");
    } catch (err) {
      setEditErr((err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const handleForget = async (m: MemoryDto) => {
    setError(null);
    setBusyId(m.id);
    try {
      await api("DELETE", `/memories/${m.id}`, {});
      setForgettingId(null);
      await load();
      notify("Ingatan telah dilupakan secara permanen.", "ok");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const placeholderText =
    scope === "owner"
      ? "Misalnya: Panggil saya dengan nama depan, dan kirim ringkasan maksimal 5 poin."
      : "Misalnya: Kelas B pindah ke ruang 301 setiap Kamis pukul 09.00.";

  return (
    <div className={styles.root}>
      {/* Bilah pencarian + tambah */}
      <div className={styles.toolbar}>
        <div className={styles.searchWrap}>
          <input
            type="search"
            className={styles.searchInput}
            aria-label={scope === "owner" ? "Cari ingatan pemilik" : "Cari ingatan planet"}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={scope === "owner" ? "Cari ingatan pemilik…" : "Cari ingatan planet ini…"}
          />
          {query && (
            <button
              type="button"
              className={styles.clearBtn}
              aria-label="Bersihkan pencarian"
              onClick={() => setQuery("")}
            >
              ×
            </button>
          )}
        </div>
        <Button
          variant={adding ? "ghost" : "primary"}
          size="sm"
          onClick={() => (adding ? setAdding(false) : openComposer())}
        >
          {adding ? "Tutup formulir" : "+ Tambah ingatan"}
        </Button>
      </div>

      {/* Ringkasan angka tenang */}
      {!loading && items.length > 0 && (
        <div className={styles.summaryRow} aria-label="Ringkasan ingatan">
          <span className={styles.statPill}>{items.length} ingatan</span>
          {pinnedCount > 0 && (
            <span className={styles.statPill} data-tone="teal">
              {pinnedCount} disematkan
            </span>
          )}
          {proposalCount > 0 && (
            <span className={styles.statPill} data-tone="gold">
              {proposalCount} usulan Claudia
            </span>
          )}
        </div>
      )}

      {/* Formulir tambah ingatan */}
      {adding && (
        <form className={styles.composer} onSubmit={handleAdd}>
          <div className={styles.composerHead}>
            <h3 className={styles.composerTitle}>
              {scope === "owner" ? "Tambah ingatan pemilik" : "Tambah ingatan planet"}
            </h3>
            {newText.length > 600 && (
              <span className={styles.charCount}>
                {newText.length}/{MEMORY_TEXT_MAX}
              </span>
            )}
          </div>

          <div className={styles.segmented} role="group" aria-label="Jenis ingatan">
            {EDITABLE_KINDS.map((k) => (
              <button
                key={k}
                type="button"
                className={styles.segBtn}
                aria-pressed={newKind === k}
                onClick={() => setNewKind(k)}
              >
                {kindLabel(k)}
              </button>
            ))}
          </div>

          <textarea
            ref={addInputRef}
            className={styles.textarea}
            aria-label="Isi ingatan baru"
            value={newText}
            maxLength={MEMORY_TEXT_MAX}
            disabled={addBusy}
            onChange={(e) => setNewText(e.target.value)}
            placeholder={placeholderText}
          />

          <div className={styles.composerFooter}>
            <div className={styles.pinHint}>
              <Switch
                checked={newPinned}
                disabled={addBusy}
                label="Sematkan"
                aria-label="Sematkan ingatan agar selalu dimuat"
                onClick={() => setNewPinned((v) => !v)}
              />
              <span className={styles.pinHintText}>
                {newPinned ? "Selalu dimuat di setiap sesi" : "Dicari otomatis saat relevan"}
              </span>
            </div>
            <div className={styles.actions}>
              <Button type="submit" variant="primary" size="sm" disabled={addBusy}>
                {addBusy ? "Menyimpan…" : "Simpan ingatan"}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={addBusy}
                onClick={() => {
                  setAdding(false);
                  setAddErr(null);
                }}
              >
                Batal
              </Button>
            </div>
          </div>

          {addErr && (
            <div role="alert" className={styles.errorBox}>
              <p>{addErr}</p>
            </div>
          )}
        </form>
      )}

      {error && (
        <div role="alert" className={styles.errorBox}>
          <p>{error}</p>
          <Button variant="ghost" size="sm" onClick={() => void load()}>
            Coba lagi
          </Button>
        </div>
      )}

      {loading && (
        <p role="status" className={styles.loadingText}>
          Memuat ingatan…
        </p>
      )}

      {/* Usulan Claudia */}
      {!loading && grouped.proposals.length > 0 && (
        <section className={styles.proposalsSection} aria-label="Usulan Claudia">
          <div className={styles.proposalsHead}>
            <h3 className={styles.proposalsTitle}>
              <span className={styles.goldDot} aria-hidden="true" />
              <span>Usulan Claudia</span>
            </h3>
            <span className={styles.statPill} data-tone="gold">
              {grouped.proposals.length} menunggu
            </span>
          </div>
          <p className={styles.proposalsHelp}>
            Claudia mencatat usulan ini dan menunggu persetujuanmu sebelum menyimpannya sebagai ingatan aktif.
          </p>
          <ul className={styles.list}>
            {grouped.proposals.map((m) => {
              const busy = busyId === m.id;
              return (
                <li key={m.id}>
                  <article className={styles.card} data-proposal="true">
                    <p className={styles.cardText}>{m.text}</p>
                    <div className={styles.cardFooter}>
                      <div className={styles.metaRow}>
                        <span className={styles.kindBadge}>{kindLabel(m.kind)}</span>
                        <span>{sourceLabel(m)}</span>
                        <span className={styles.metaSep} aria-hidden="true">·</span>
                        <time dateTime={m.created_at}>{formatMemoryDate(m.created_at)}</time>
                      </div>
                      <div className={styles.actions}>
                        <Button
                          variant="gold"
                          size="sm"
                          disabled={busy}
                          onClick={() => void handleApproveProposal(m)}
                        >
                          {busy ? "Memproses…" : "Setujui"}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={busy}
                          onClick={() => void handleRejectProposal(m)}
                        >
                          Tolak
                        </Button>
                      </div>
                    </div>
                  </article>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* Daftar ingatan aktif dikelompokkan per jenis */}
      {!loading &&
        grouped.groups.map((group) => (
          <section key={group.kind} className={styles.group} aria-label={group.label}>
            <div className={styles.groupHead}>
              <div className={styles.groupTitleWrap}>
                <h3 className={styles.groupTitle}>{group.label}</h3>
                <span className={styles.groupDesc}>{group.description}</span>
              </div>
              <span className={styles.groupCount}>{group.items.length}</span>
            </div>
            <ul className={styles.list}>
              {group.items.map((m) => {
                const busy = busyId === m.id;
                const isEditing = editingId === m.id;
                const isForgetting = forgettingId === m.id;
                const confirmCopy = isForgetting ? forgetSingleConfirm(m) : null;

                return (
                  <li key={m.id}>
                    <article className={styles.card} data-pinned={m.pinned}>
                      {isEditing ? (
                        <>
                          {m.kind !== "jejak" && (
                            <div className={styles.segmented} role="group" aria-label="Ubah jenis ingatan">
                              {EDITABLE_KINDS.map((k) => (
                                <button
                                  key={k}
                                  type="button"
                                  className={styles.segBtn}
                                  aria-pressed={editKind === k}
                                  onClick={() => setEditKind(k)}
                                >
                                  {kindLabel(k)}
                                </button>
                              ))}
                            </div>
                          )}
                          <textarea
                            className={styles.textarea}
                            aria-label="Ubah isi ingatan"
                            value={editText}
                            maxLength={MEMORY_TEXT_MAX}
                            disabled={busy}
                            onChange={(e) => setEditText(e.target.value)}
                          />
                          {editErr && (
                            <div role="alert" className={styles.errorBox}>
                              <p>{editErr}</p>
                            </div>
                          )}
                          <div className={styles.actions}>
                            <Button
                              variant="primary"
                              size="sm"
                              disabled={busy}
                              onClick={() => void handleSaveEdit(m)}
                            >
                              {busy ? "Menyimpan…" : "Simpan perubahan"}
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={busy}
                              onClick={() => {
                                setEditingId(null);
                                setEditErr(null);
                              }}
                            >
                              Batal
                            </Button>
                          </div>
                        </>
                      ) : (
                        <>
                          <p className={styles.cardText}>{m.text}</p>
                          <div className={styles.cardFooter}>
                            <div className={styles.metaRow}>
                              {m.pinned && (
                                <span className={styles.pinBadge}>
                                  <span className={styles.pinDot} aria-hidden="true" />
                                  Disematkan
                                </span>
                              )}
                              <span>{sourceLabel(m)}</span>
                              <span className={styles.metaSep} aria-hidden="true">·</span>
                              <time dateTime={m.updated_at}>{formatMemoryDate(m.updated_at)}</time>
                            </div>
                            <div className={styles.actions}>
                              <Button
                                variant="ghost"
                                size="sm"
                                className={m.pinned ? styles.pinActiveBtn : undefined}
                                aria-pressed={m.pinned}
                                disabled={busy}
                                onClick={() => void handleTogglePin(m)}
                              >
                                {m.pinned ? "Lepas sematan" : "Sematkan"}
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                disabled={busy}
                                onClick={() => startEdit(m)}
                              >
                                Ubah
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                className={styles.dangerBtn}
                                disabled={busy}
                                onClick={() => {
                                  setEditingId(null);
                                  setForgettingId(m.id);
                                }}
                              >
                                Lupakan
                              </Button>
                            </div>
                          </div>

                          {confirmCopy && (
                            <div
                              className={styles.confirmBox}
                              role="alertdialog"
                              aria-label={confirmCopy.title}
                            >
                              <p className={styles.confirmTitle}>{confirmCopy.title}</p>
                              <p className={styles.confirmBody}>{confirmCopy.body}</p>
                              <div className={styles.actions}>
                                <Button
                                  variant="gold"
                                  size="sm"
                                  disabled={busy}
                                  onClick={() => void handleForget(m)}
                                >
                                  {busy ? "Melupakan…" : confirmCopy.confirmLabel}
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  disabled={busy}
                                  onClick={() => setForgettingId(null)}
                                >
                                  Batal
                                </Button>
                              </div>
                            </div>
                          )}
                        </>
                      )}
                    </article>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}

      {/* Kosong karena pencarian */}
      {!loading && items.length > 0 && grouped.totalMatched === 0 && (
        <div className={styles.empty}>
          <h3 className={styles.emptyTitle}>Tidak ada ingatan yang cocok</h3>
          <p className={styles.emptyBody}>
            Tidak ditemukan ingatan yang memuat “{query.trim()}”. Coba kata kunci lain atau bersihkan pencarian.
          </p>
          <Button variant="ghost" size="sm" onClick={() => setQuery("")}>
            Bersihkan pencarian
          </Button>
        </div>
      )}

      {/* Kosong sama sekali */}
      {!loading && items.length === 0 && !error && (
        <div className={styles.empty}>
          <div className={styles.emptyGlyph} aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
              <circle cx="9" cy="9" r="2.2" fill="currentColor" />
              <circle cx="9" cy="9" r="6.5" stroke="currentColor" strokeOpacity="0.45" strokeWidth="1.2" />
              <circle cx="14.2" cy="5.2" r="1.1" fill="currentColor" fillOpacity="0.7" />
            </svg>
          </div>
          <h3 className={styles.emptyTitle}>
            {scope === "owner"
              ? "Belum ada ingatan pemilik"
              : `Belum ada ingatan untuk ${scopeTitle ?? "planet ini"}`}
          </h3>
          <p className={styles.emptyBody}>
            {scope === "owner"
              ? "Ingatan pemilik berlaku untuk semua planet. Claudia menyimpan fakta umum tentang dirimu, kebiasaanmu, dan keputusan penting agar kamu tidak perlu mengulanginya di tiap persona."
              : "Claudia mengingat fakta kerja, kebiasaanmu, keputusan penting, dan jejak misi agar kru bekerja sesuai caramu tanpa menebak dari awal. Yang kamu sematkan selalu dimuat di setiap sesi."}
          </p>
          <p className={styles.emptyNote}>
            Rahasia seperti kata sandi, PIN, OTP, atau token ditolak otomatis dan tidak pernah disimpan di ingatan.
          </p>
          {!adding && (
            <Button variant="primary" size="sm" onClick={openComposer}>
              Tambah ingatan pertama
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
