"use client";
import { useCallback, useState } from "react";
import { api } from "@/lib/client";
import type { TransmissionKind } from "../store";
import { Button, Panel } from "../ui";
import {
  downloadMemoryExport,
  forgetPhraseConfirmState,
  kindLabel,
  MemoryPanel,
  scopeLabel,
  validateForgetPhrase,
  type ForgetPreviewDto,
} from "../memory";
import { SectionHeader, StatusPill } from "./Controls";
import styles from "./settings.module.css";

interface PhrasePreview extends ForgetPreviewDto {
  phrase: string;
}

export function OwnerMemorySection({
  onFeedback,
}: {
  onFeedback(text: string, kind?: TransmissionKind): void;
}) {
  const [summary, setSummary] = useState<{ total: number; pinned: number; proposals: number } | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  // Ekspor semua ingatan
  const [exportBusy, setExportBusy] = useState(false);
  const [exportErr, setExportErr] = useState<string | null>(null);

  // Lupakan semua tentang… (pratinjau jumlah dulu)
  const [phrase, setPhrase] = useState("");
  const [preview, setPreview] = useState<PhrasePreview | null>(null);
  const [phraseErr, setPhraseErr] = useState<string | null>(null);
  const [phraseBusy, setPhraseBusy] = useState(false);

  const handleSummary = useCallback((next: { total: number; pinned: number; proposals: number }) => {
    setSummary(next);
  }, []);

  const handleExport = async () => {
    setExportErr(null);
    setExportBusy(true);
    try {
      const filename = await downloadMemoryExport();
      onFeedback(`Semua ingatan diunduh (${filename}).`, "ok");
    } catch (err) {
      setExportErr((err as Error).message);
    } finally {
      setExportBusy(false);
    }
  };

  const handlePreviewForget = async (e: React.FormEvent) => {
    e.preventDefault();
    setPhraseErr(null);
    setPreview(null);
    const check = validateForgetPhrase(phrase);
    if (!check.ok) {
      setPhraseErr(check.error);
      return;
    }
    setPhraseBusy(true);
    try {
      const res = await api<ForgetPreviewDto>("POST", "/memories/forget", {
        about: check.phrase,
        dryRun: true,
      });
      setPreview({ phrase: check.phrase, count: res.count, preview: res.preview });
    } catch (err) {
      setPhraseErr((err as Error).message);
    } finally {
      setPhraseBusy(false);
    }
  };

  const handleConfirmForget = async () => {
    if (!preview || preview.count <= 0) return;
    setPhraseErr(null);
    setPhraseBusy(true);
    try {
      const res = await api<{ count: number }>("POST", "/memories/forget", {
        about: preview.phrase,
      });
      setPreview(null);
      setPhrase("");
      setReloadKey((k) => k + 1);
      onFeedback(`${res.count} ingatan tentang “${preview.phrase}” telah dilupakan permanen.`, "ok");
    } catch (err) {
      setPhraseErr((err as Error).message);
    } finally {
      setPhraseBusy(false);
    }
  };

  const confirmState = preview ? forgetPhraseConfirmState(preview.phrase, preview.count) : null;

  return (
    <Panel as="section" id="ingatan-pemilik" className={styles.section} aria-labelledby="sec-ingatan-pemilik">
      <SectionHeader
        id="sec-ingatan-pemilik"
        title="Ingatan pemilik"
        help="Berlaku untuk seluruh planet. Gunakan untuk fakta umum tentang dirimu, gaya komunikasi, atau keputusan yang ingin selalu diketahui semua persona."
        badge={
          summary ? (
            summary.proposals > 0 ? (
              <StatusPill tone="warn">{summary.proposals} usulan menunggu</StatusPill>
            ) : (
              <StatusPill tone={summary.total > 0 ? "teal" : "muted"}>
                {summary.total} ingatan{summary.pinned > 0 ? ` · ${summary.pinned} disematkan` : ""}
              </StatusPill>
            )
          ) : undefined
        }
      />

      <MemoryPanel
        key={reloadKey}
        scope="owner"
        onSummaryChange={handleSummary}
        onFeedback={onFeedback}
      />

      {/* Unduh semua ingatan */}
      <div className={styles.subCard}>
        <div className={styles.subCardHead}>
          <h3 className={styles.subTitle}>Unduh semua ingatan</h3>
          <Button variant="ghost" size="sm" disabled={exportBusy} onClick={() => void handleExport()}>
            {exportBusy ? "Menyiapkan…" : "Unduh semua ingatan"}
          </Button>
        </div>
        <p className={styles.helpText}>
          Mengunduh salinan semua ingatan aktif (ingatan pemilik dan seluruh planet) dalam berkas JSON. Ingatan yang
          sudah dilupakan tidak disertakan karena isinya telah dihapus permanen.
        </p>
        {exportErr && (
          <p className={styles.inlineError} role="alert">
            {exportErr}
          </p>
        )}
      </div>

      {/* Lupakan semua tentang… */}
      <div className={styles.subCard}>
        <h3 className={styles.subTitle}>Lupakan semua tentang…</h3>
        <p className={styles.helpText}>
          Cari dan hapus permanen semua ingatan aktif (pemilik maupun seluruh planet) yang memuat semua kata di bawah.
          Jumlah ingatan yang cocok ditampilkan dulu sebelum kamu menyetujui penghapusan.
        </p>
        <form onSubmit={handlePreviewForget} className={styles.field}>
          <label htmlFor="forget-phrase-input" className={styles.label}>
            Topik atau frasa
          </label>
          <div className={styles.actions}>
            <input
              id="forget-phrase-input"
              className={styles.input}
              style={{ flex: "1 1 240px" }}
              value={phrase}
              maxLength={300}
              disabled={phraseBusy}
              onChange={(e) => {
                setPhrase(e.target.value);
                if (preview) setPreview(null);
                if (phraseErr) setPhraseErr(null);
              }}
              placeholder="Misalnya: Ibu Rina atau nama proyek lama"
            />
            <Button type="submit" variant="ghost" size="sm" disabled={phraseBusy || !phrase.trim()}>
              {phraseBusy && !preview ? "Memeriksa…" : "Periksa jumlah"}
            </Button>
          </div>
        </form>

        {phraseErr && (
          <p className={styles.inlineError} role="alert">
            {phraseErr}
          </p>
        )}

        {preview && confirmState && !confirmState.canConfirm && (
          <p className={styles.inlineInfo} role="status">
            {confirmState.message}
          </p>
        )}

        {preview && confirmState && confirmState.canConfirm && (
          <div className={styles.confirmBar} role="alertdialog" aria-label="Konfirmasi lupakan semua ingatan cocok">
            <p className={styles.confirmText}>{confirmState.message}</p>
            {preview.preview.length > 0 && (
              <ul className={styles.notesList} aria-label="Contoh ingatan yang akan dilupakan">
                {preview.preview.map((item) => (
                  <li key={item.id}>
                    <strong>
                      {item.scope === "owner" ? scopeLabel(item.scope) : item.persona_id ?? "Persona"} ·{" "}
                      {kindLabel(item.kind)}:
                    </strong>{" "}
                    {item.text.length > 110 ? `${item.text.slice(0, 109).trimEnd()}…` : item.text}
                  </li>
                ))}
                {preview.count > preview.preview.length && (
                  <li>…dan {preview.count - preview.preview.length} ingatan lainnya.</li>
                )}
              </ul>
            )}
            <div className={styles.actions}>
              <Button variant="gold" size="sm" disabled={phraseBusy} onClick={() => void handleConfirmForget()}>
                {phraseBusy ? "Melupakan…" : confirmState.confirmLabel}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={phraseBusy}
                onClick={() => setPreview(null)}
              >
                Batal
              </Button>
            </div>
          </div>
        )}
      </div>
    </Panel>
  );
}
