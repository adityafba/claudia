"use client";
import { useState } from "react";
import { api } from "@/lib/client";
import { Button } from "../ui";
import styles from "./decision.module.css";
export function parseCustomerReplyPreview(
  raw: string | null,
): { customer: string; customerMessage: string; text: string; draftId: number } | null {
  try {
    const p = JSON.parse(raw ?? "null");
    return p?.tool === "customer_reply" &&
      typeof p.customer === "string" &&
      typeof p.customerMessage === "string" &&
      typeof p.text === "string" &&
      Number.isInteger(p.draftId)
      ? p
      : null;
  } catch {
    return null;
  }
}
export function CustomerReplyPreview({
  approvalId,
  preview,
  pending,
  onSaved,
  onDirty,
}: {
  approvalId: number;
  preview: NonNullable<ReturnType<typeof parseCustomerReplyPreview>>;
  pending: boolean;
  onSaved: () => Promise<void>;
  onDirty: (dirty: boolean) => void;
}) {
  const [text, setText] = useState(preview.text);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <section className={styles.section} aria-label="Pesan pelanggan dan draf">
      <h2 className={styles.sectionTitle}>Pelanggan {preview.customer}</h2>
      <p className={styles.summary} style={{ whiteSpace: "pre-wrap" }}>
        {preview.customerMessage}
      </p>
      <h3 className={styles.sectionTitle}>Draf balasan</h3>
      {pending ? (
        <>
          <label htmlFor="customer-reply-edit">Periksa atau ubah balasan sebelum memberi izin</label>
          <textarea
            id="customer-reply-edit"
            className={styles.textarea}
            rows={6}
            maxLength={4000}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              onDirty(e.target.value !== preview.text);
            }}
            disabled={busy}
          />
          <Button
            variant="ghost"
            disabled={busy || !text.trim() || text === preview.text}
            onClick={async () => {
              setBusy(true);
              setError("");
              try {
                await api("PATCH", `/inbox/drafts/${approvalId}`, { text });
                await onSaved();
                onDirty(false);
              } catch (e) {
                setError((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? "Menyimpan…" : "Simpan draf"}
          </Button>
          <p className={styles.muted}>
            Izin berlaku untuk draf yang tersimpan. Simpan perubahan dahulu, lalu tekan Setujui.
          </p>
        </>
      ) : (
        <p className={styles.summary} style={{ whiteSpace: "pre-wrap" }}>
          {preview.text}
        </p>
      )}
      {error ? (
        <p role="alert" className={styles.fieldError}>
          {error}
        </p>
      ) : null}
    </section>
  );
}
