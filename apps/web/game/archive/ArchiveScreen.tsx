"use client";
import Link from "next/link";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type FormEvent,
} from "react";
import { api, fileToBase64, fmtDate } from "@/lib/client";
import { resolveColorKey } from "../layout";
import { Button, ConnectionIndicator, Logo, Panel, ReducedMotionToggle, Transmissions } from "../ui";
import {
  fileExtensionLabel,
  formatFileSizeId,
  parseSnippetSegments,
  validateUploadFile,
} from "./helpers";
import type {
  ArchiveDocDto,
  ArchiveSearchHitDto,
  ArchiveSearchResponseDto,
  ArchiveShelf,
} from "./types";
import styles from "./archive.module.css";
import { OrdersImport } from "./OrdersImport";

interface PersonaOptionDto {
  id: string;
  name: string;
  rolePack?: string;
  ok?: boolean;
}

const SHARED_SHELF: ArchiveShelf = {
  id: "shared",
  name: "Bersama",
  isShared: true,
  colorKey: null,
};

export function ArchiveScreen() {
  const searchInputId = useId();
  const noteInputId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragDepthRef = useRef(0);

  const [shelves, setShelves] = useState<ArchiveShelf[]>([SHARED_SHELF]);
  const [activeShelfId, setActiveShelfId] = useState<string>("shared");

  const [docs, setDocs] = useState<ArchiveDocDto[]>([]);
  const [docsLoading, setDocsLoading] = useState(true);
  const [docsError, setDocsError] = useState<string | null>(null);

  const [note, setNote] = useState("");
  // Tanda "jangan kirim ke AI": dokumen hanya disimpan; kru tidak bisa membuka atau mencarinya.
  const [keepFromAi, setKeepFromAi] = useState(false);
  const [togglingName, setTogglingName] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{ current: number; total: number; fileName: string } | null>(
    null,
  );
  const [uploadMessage, setUploadMessage] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const [confirmDeleteName, setConfirmDeleteName] = useState<string | null>(null);
  const [deletingName, setDeletingName] = useState<string | null>(null);

  const [query, setQuery] = useState("");
  const [searchedQuery, setSearchedQuery] = useState("");
  const [searchResults, setSearchResults] = useState<ArchiveSearchHitDto[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  // Muat daftar persona untuk membangun rak dokumen.
  useEffect(() => {
    let cancelled = false;
    api<PersonaOptionDto[]>("GET", "/personas")
      .then((list) => {
        if (cancelled) return;
        const personaShelves: ArchiveShelf[] = list
          .filter((p) => p.ok !== false)
          .map((p) => ({
            id: p.id,
            name: p.name || p.id,
            isShared: false,
            colorKey: resolveColorKey(p.rolePack ?? "umum"),
          }));
        setShelves([SHARED_SHELF, ...personaShelves]);
      })
      .catch(() => {
        // Tetap tampilkan rak Bersama bila daftar persona belum terjangkau.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const loadDocs = useCallback(async (shelfId: string) => {
    setDocsLoading(true);
    setDocsError(null);
    try {
      const list = await api<ArchiveDocDto[]>("GET", `/knowledge/${encodeURIComponent(shelfId)}`);
      setDocs(list);
    } catch (e) {
      setDocsError((e as Error).message || "Daftar dokumen belum bisa dimuat.");
      setDocs([]);
    } finally {
      setDocsLoading(false);
    }
  }, []);

  useEffect(() => {
    setConfirmDeleteName(null);
    setUploadMessage(null);
    setUploadError(null);
    setSearchResults([]);
    setSearchedQuery("");
    setSearchError(null);
    void loadDocs(activeShelfId);
  }, [activeShelfId, loadDocs]);

  const activeShelf = useMemo(
    () => shelves.find((s) => s.id === activeShelfId) ?? SHARED_SHELF,
    [shelves, activeShelfId],
  );

  const runSearch = useCallback(
    async (shelfId: string, rawQuery: string) => {
      const trimmed = rawQuery.trim();
      if (!trimmed) {
        setSearchedQuery("");
        setSearchResults([]);
        setSearchError(null);
        return;
      }
      setSearching(true);
      setSearchError(null);
      try {
        const res = await api<ArchiveSearchResponseDto>(
          "GET",
          `/knowledge/${encodeURIComponent(shelfId)}/search?q=${encodeURIComponent(trimmed)}&limit=20`,
        );
        setSearchResults(res.results ?? []);
        setSearchedQuery(trimmed);
      } catch (e) {
        setSearchError((e as Error).message || "Pencarian belum berhasil dijalankan.");
      } finally {
        setSearching(false);
      }
    },
    [],
  );

  function handleSearchSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void runSearch(activeShelfId, query);
  }

  async function uploadFiles(files: FileList | File[] | null) {
    if (!files || files.length === 0 || uploading) return;
    const list = Array.from(files);

    // Validasi seluruh berkas terlebih dulu agar batas 50 MB langsung dilaporkan jelas.
    for (const file of list) {
      const problem = validateUploadFile(file);
      if (problem) {
        setUploadError(problem);
        setUploadMessage(null);
        return;
      }
    }

    setUploading(true);
    setUploadError(null);
    setUploadMessage(null);

    try {
      let unindexed = 0;
      const cleanNote = note.trim() || undefined;
      for (let i = 0; i < list.length; i++) {
        const file = list[i]!;
        setUploadProgress({ current: i + 1, total: list.length, fileName: file.name });
        const base64 = await fileToBase64(file);
        const res = await api<{ path: string; indexed: boolean; private?: boolean }>(
          "POST",
          `/knowledge/${encodeURIComponent(activeShelfId)}`,
          { name: file.name, base64, note: cleanNote, ...(keepFromAi ? { private: true } : {}) },
        );
        if (!res.indexed && !res.private) unindexed += 1;
      }

      const summary =
        list.length === 1
          ? `Dokumen "${list[0]!.name}" tersimpan di rak ${activeShelf.name}.`
          : `${list.length} dokumen tersimpan di rak ${activeShelf.name}.`;
      setUploadMessage(
        keepFromAi
          ? `${summary} Ditandai "Jangan kirim ke AI": kru tidak bisa membuka atau mencarinya.`
          : unindexed > 0
            ? `${summary} ${unindexed} dokumen tidak bisa dibaca otomatis untuk pencarian teks, tetapi kru tetap dapat membukanya.`
            : summary,
      );
      setNote("");
      await loadDocs(activeShelfId);
      if (searchedQuery) {
        await runSearch(activeShelfId, searchedQuery);
      }
    } catch (e) {
      setUploadError((e as Error).message || "Dokumen gagal diunggah.");
    } finally {
      setUploading(false);
      setUploadProgress(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function handleTogglePrivate(docName: string, makePrivate: boolean) {
    if (togglingName) return;
    setTogglingName(docName);
    setUploadError(null);
    try {
      await api("PATCH", `/knowledge/${encodeURIComponent(activeShelfId)}/${encodeURIComponent(docName)}`, { private: makePrivate });
      setUploadMessage(
        makePrivate
          ? `Dokumen "${docName}" tidak lagi dikirim ke AI. Kru tidak bisa membuka atau mencarinya.`
          : `Dokumen "${docName}" kembali bisa dibuka kru lewat AI.`,
      );
      await loadDocs(activeShelfId);
      if (searchedQuery) {
        await runSearch(activeShelfId, searchedQuery);
      }
    } catch (e) {
      setUploadError((e as Error).message || "Tanda dokumen belum bisa diubah.");
    } finally {
      setTogglingName(null);
    }
  }

  async function handleDelete(docName: string) {
    if (deletingName) return;
    setDeletingName(docName);
    setUploadError(null);
    try {
      // Proxy `/api/d/*` mewajibkan Content-Type application/json untuk semua metode selain GET.
      await api("DELETE", `/knowledge/${encodeURIComponent(activeShelfId)}/${encodeURIComponent(docName)}`, {});
      setConfirmDeleteName(null);
      setUploadMessage(`Dokumen "${docName}" dihapus dari rak ${activeShelf.name}.`);
      await loadDocs(activeShelfId);
      if (searchedQuery) {
        await runSearch(activeShelfId, searchedQuery);
      }
    } catch (e) {
      setUploadError((e as Error).message || "Dokumen belum bisa dihapus.");
    } finally {
      setDeletingName(null);
    }
  }

  function handleDragEnter(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
    if (uploading) return;
    dragDepthRef.current += 1;
    setDragging(true);
  }

  function handleDragOver(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
    if (uploading) return;
    if (!dragging) setDragging(true);
  }

  function handleDragLeave(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragging(false);
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setDragging(false);
    if (uploading) return;
    void uploadFiles(e.dataTransfer.files);
  }

  const progressPercent = uploadProgress
    ? Math.max(12, Math.round((uploadProgress.current / uploadProgress.total) * 100))
    : 0;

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
        <section className={styles.pageHeader} aria-labelledby="arsip-title">
          <p className={styles.eyebrow}>Arsip Dokumen</p>
          <div className={styles.headingRow}>
            <h1 id="arsip-title" className={styles.heading}>
              Arsip
            </h1>
            <p className={styles.countMeta} aria-live="polite">
              {docsLoading ? "Memuat…" : `${docs.length} dokumen di rak ${activeShelf.name}`}
            </p>
          </div>
          <p className={styles.subtitle}>
            Simpan dokumen rujukan seperti silabus, SOP, rubrik, atau daftar harga. Claudia membacanya sebelum menjalankan misi.
          </p>
        </section>

        <div className={styles.shelfRail} role="group" aria-label="Pilih rak arsip">
          {shelves.map((shelf) => {
            const color = shelf.colorKey ? `var(--color-class-${shelf.colorKey})` : "var(--color-teal-300)";
            return (
              <button
                key={shelf.id}
                type="button"
                aria-pressed={shelf.id === activeShelfId}
                className={styles.shelfTab}
                style={{ "--shelf-color": color } as CSSProperties}
                onClick={() => setActiveShelfId(shelf.id)}
              >
                <span className={styles.shelfDot} aria-hidden="true" />
                <span>{shelf.name}</span>
              </button>
            );
          })}
        </div>

        <div className={styles.workspaceGrid}>
          <div className={styles.leftColumn}>
            {/* Pencarian teks penuh */}
            <Panel as="section" className={styles.searchPanel} aria-labelledby="arsip-search-heading">
              <div className={styles.sectionHeader}>
                <h2 id="arsip-search-heading" className={styles.sectionTitle}>
                  Cari isi arsip
                </h2>
                <p className={styles.sectionHint}>
                  {activeShelf.isShared
                    ? "Mencari di rak Bersama"
                    : `Mencari di rak ${activeShelf.name} dan Bersama`}
                </p>
              </div>

              <form className={styles.searchForm} onSubmit={handleSearchSubmit}>
                <label htmlFor={searchInputId} className={styles.hiddenInput}>
                  Kata kunci pencarian arsip
                </label>
                <input
                  id={searchInputId}
                  type="search"
                  className={styles.input}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Cari istilah, judul, atau isi dokumen…"
                  disabled={searching}
                />
                <Button type="submit" size="sm" disabled={searching || !query.trim()}>
                  {searching ? "Mencari…" : "Cari"}
                </Button>
                {(searchedQuery || query) && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setQuery("");
                      setSearchedQuery("");
                      setSearchResults([]);
                      setSearchError(null);
                    }}
                  >
                    Bersihkan
                  </Button>
                )}
              </form>

              {searchError && (
                <div className={`${styles.notice} ${styles.noticeErr}`} role="alert">
                  {searchError}
                </div>
              )}

              {searchedQuery && !searching && !searchError && (
                searchResults.length === 0 ? (
                  <p className={styles.sectionHint} role="status">
                    Tidak ada bagian dokumen yang cocok dengan &ldquo;{searchedQuery}&rdquo;.
                  </p>
                ) : (
                  <ul className={styles.searchResults} aria-label="Hasil pencarian arsip">
                    {searchResults.map((hit, idx) => {
                      const segments = parseSnippetSegments(hit.snippet);
                      return (
                        <li key={`${hit.path}-${idx}`} className={styles.hitCard}>
                          <p className={styles.hitTitle}>{hit.title}</p>
                          <p className={styles.hitSnippet}>
                            {segments.map((seg, sIdx) =>
                              seg.highlight ? (
                                <mark key={sIdx} className={styles.mark}>
                                  {seg.text}
                                </mark>
                              ) : (
                                <span key={sIdx}>{seg.text}</span>
                              ),
                            )}
                          </p>
                        </li>
                      );
                    })}
                  </ul>
                )
              )}
            </Panel>

            {/* Daftar dokumen di rak terpilih */}
            <Panel as="section" className={styles.docsPanel} aria-labelledby="arsip-docs-heading">
              <div className={styles.sectionHeader}>
                <h2 id="arsip-docs-heading" className={styles.sectionTitle}>
                  Dokumen di {activeShelf.name}
                </h2>
                <p className={styles.sectionHint}>
                  {activeShelf.isShared ? "Tersedia untuk semua persona" : "Khusus persona ini"}
                </p>
              </div>

              {docsError && (
                <div className={`${styles.notice} ${styles.noticeErr}`} role="alert">
                  {docsError}
                </div>
              )}

              {docsLoading ? (
                <p className={styles.emptyState} role="status">
                  Memuat daftar dokumen…
                </p>
              ) : docs.length === 0 ? (
                <p className={styles.emptyState}>
                  Rak {activeShelf.name} belum berisi dokumen. Seret file ke kotak unggah untuk mulai mengisi arsip.
                </p>
              ) : (
                <ul className={styles.docList} aria-label={`Daftar dokumen rak ${activeShelf.name}`}>
                  {docs.map((doc) => {
                    const isConfirming = confirmDeleteName === doc.name;
                    const isDeleting = deletingName === doc.name;
                    return (
                      <li key={doc.name} className={styles.docRow}>
                        <div className={styles.docLead}>
                          <span className={styles.extBadge} aria-hidden="true">
                            {fileExtensionLabel(doc.name)}
                          </span>
                          <div className={styles.docInfo}>
                            <p className={styles.docName}>{doc.name}</p>
                            <p className={styles.docMeta}>
                              {formatFileSizeId(doc.size)} · Diubah {fmtDate(doc.modified)}
                              {doc.private ? <span className={styles.privateTag}> · Tidak dikirim ke AI</span> : null}
                            </p>
                          </div>
                        </div>

                        <div className={styles.docActions}>
                          {isConfirming ? (
                            <>
                              <span className={styles.confirmPrompt}>Hapus dokumen ini?</span>
                              <button
                                type="button"
                                className={styles.dangerButton}
                                disabled={isDeleting}
                                onClick={() => void handleDelete(doc.name)}
                              >
                                {isDeleting ? "Menghapus…" : "Ya, hapus"}
                              </button>
                              <Button
                                variant="ghost"
                                size="sm"
                                disabled={isDeleting}
                                onClick={() => setConfirmDeleteName(null)}
                              >
                                Batal
                              </Button>
                            </>
                          ) : (
                            <>
                              <Button
                                variant="ghost"
                                size="sm"
                                disabled={Boolean(togglingName) || Boolean(deletingName)}
                                aria-label={doc.private ? `Izinkan ${doc.name} dibuka AI` : `Jangan kirim ${doc.name} ke AI`}
                                onClick={() => void handleTogglePrivate(doc.name, !doc.private)}
                              >
                                {togglingName === doc.name ? "Menyimpan…" : doc.private ? "Izinkan untuk AI" : "Jangan kirim ke AI"}
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                disabled={Boolean(deletingName)}
                                onClick={() => setConfirmDeleteName(doc.name)}
                              >
                                Hapus
                              </Button>
                            </>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Panel>
          </div>

          <div className={styles.rightColumn}>
            {/* Panel unggah seret & lepas */}
            {activeShelfId !== "shared" ? <OrdersImport key={activeShelfId} persona={activeShelfId} /> : null}
            <Panel as="section" className={styles.uploadPanel} aria-labelledby="arsip-upload-heading">
              <div className={styles.sectionHeader}>
                <h2 id="arsip-upload-heading" className={styles.sectionTitle}>
                  Tambah dokumen
                </h2>
                <p className={styles.sectionHint}>Maks 50 MB per file</p>
              </div>

              <div className={styles.fieldGroup}>
                <label htmlFor={noteInputId} className={styles.fieldLabel}>
                  Catatan singkat (opsional)
                </label>
                <input
                  id={noteInputId}
                  type="text"
                  className={styles.input}
                  maxLength={500}
                  value={note}
                  disabled={uploading}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Mis. rubrik penilaian tugas esai"
                />
              </div>

              <label className={styles.checkRow}>
                <input type="checkbox" checked={keepFromAi} disabled={uploading} onChange={(e) => setKeepFromAi(e.target.checked)} />
                <span>
                  <span className={styles.checkTitle}>Jangan kirim ke AI</span>
                  <span className={styles.checkHint}>Dokumen hanya disimpan di Mac ini. Kru tidak bisa membuka atau mencarinya.</span>
                </span>
              </label>

              <div
                className={styles.dropzone}
                data-dragging={dragging ? "true" : "false"}
                data-busy={uploading ? "true" : "false"}
                onDragEnter={handleDragEnter}
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
              >
                <div className={styles.dropIcon} aria-hidden="true">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                    <path d="M12 16V4" strokeLinecap="round" />
                    <path d="M7.5 8.5L12 4l4.5 4.5" strokeLinecap="round" strokeLinejoin="round" />
                    <path d="M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" strokeLinecap="round" />
                  </svg>
                </div>
                <p className={styles.dropTitle}>
                  {dragging ? "Lepaskan file di sini" : `Seret dokumen ke rak ${activeShelf.name}`}
                </p>
                <p className={styles.dropSub}>
                  PDF, Word, Markdown, teks, atau CSV. Tersimpan di Mac ini; isinya dikirim ke AI saat kru membacanya.
                </p>
                <input
                  ref={fileInputRef}
                  type="file"
                  tabIndex={-1}
                  multiple
                  disabled={uploading}
                  className={styles.hiddenInput}
                  aria-label="Pilih dokumen untuk diunggah"
                  onChange={(e) => void uploadFiles(e.target.files)}
                />
                <Button
                  variant="primary"
                  size="sm"
                  disabled={uploading}
                  onClick={() => fileInputRef.current?.click()}
                >
                  {uploading ? "Mengunggah…" : "Pilih dokumen"}
                </Button>
              </div>

              {uploadProgress && (
                <div className={styles.progressWrap} role="status" aria-live="polite">
                  <div className={styles.progressTrack} aria-hidden="true">
                    <div className={styles.progressFill} style={{ width: `${progressPercent}%` }} />
                  </div>
                  <p className={styles.progressLabel}>
                    Mengunggah {uploadProgress.current} dari {uploadProgress.total}: {uploadProgress.fileName}
                  </p>
                </div>
              )}

              {uploadMessage && (
                <div className={`${styles.notice} ${styles.noticeOk}`} role="status">
                  {uploadMessage}
                </div>
              )}

              {uploadError && (
                <div className={`${styles.notice} ${styles.noticeErr}`} role="alert">
                  {uploadError}
                </div>
              )}
            </Panel>
          </div>
        </div>
      </main>
    </div>
  );
}
