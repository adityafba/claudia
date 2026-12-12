"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, fmtDate, useApi } from "@/lib/client";
import { Button, Panel } from "../ui";
import { inboxStatus, type InboxData, type InboxDetail } from "./types";
import styles from "./inbox.module.css";
export function InboxScreen() {
  const { data: personas, error: personaError } = useApi<{ id: string; name: string }[]>("/personas");
  const [selectedPersona, setSelectedPersona] = useState("");
  const persona = selectedPersona || personas?.[0]?.id || "";
  const { data, error, loading, reload } = useApi<InboxData>(persona ? `/inbox/${persona}` : null, 10000);
  const [selected, setSelected] = useState<number | null>(null);
  const [detail, setDetail] = useState<InboxDetail | null>(null);
  const [detailError, setDetailError] = useState("");
  const [draftText, setDraftText] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setSelected(null);
    setDetail(null);
  }, [persona]);
  useEffect(() => {
    let cancelled = false;
    setDetail(null);
    setDetailError("");
    if (selected !== null)
      api<InboxDetail>("GET", `/inbox/${persona}/conversations/${selected}`)
        .then((d) => {
          if (!cancelled) {
            setDetail(d);
            setDraftText(d.drafts[0]?.text ?? "");
          }
        })
        .catch((e) => {
          if (!cancelled) setDetailError((e as Error).message);
        });
    return () => {
      cancelled = true;
    };
  }, [persona, selected]);
  const draft = detail?.drafts[0];
  async function save() {
    if (!draft?.approval_id) return;
    setBusy(true);
    setDetailError("");
    try {
      await api("PATCH", `/inbox/drafts/${draft.approval_id}`, { text: draftText });
      setDetail((old) =>
        old ? { ...old, drafts: old.drafts.map((d) => (d.id === draft.id ? { ...d, text: draftText } : d)) } : old,
      );
    } catch (e) {
      setDetailError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className={styles.screen}>
      <main className={styles.main}>
        <header className={styles.header}>
          <h1 className={styles.title}>Kotak masuk pelanggan</h1>
          <Link href="/peta" className={styles.link}>
            Kembali ke peta
          </Link>
        </header>
        <p className={styles.help}>
          Pertanyaan pelanggan menjadi draf. Kamu memeriksa dan memberi izin sebelum balasan dikirim. Isi yang dipakai
          AI dikirim ke Anthropic.
        </p>
        <div className={styles.actions}>
          <label className={styles.field}>
            Persona
            <select className={styles.input} value={persona} onChange={(e) => setSelectedPersona(e.target.value)}>
              {personas?.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <Button variant="ghost" onClick={() => void reload()}>
            Perbarui daftar
          </Button>
          <Link href="/pengaturan#kotak-masuk" className={styles.link}>
            Atur sambungan
          </Link>
        </div>
        {error || personaError ? (
          <p role="alert" className={styles.error}>
            {error || personaError}
          </p>
        ) : null}
        {persona && data ? (
          <p className={styles.help}>
            {data.connections.some((c) => c.enabled)
              ? "WhatsApp Business aktif untuk persona ini."
              : "Sambungan belum aktif. Buka pengaturan untuk menerima pesan."}
          </p>
        ) : null}
        <div className={styles.columns}>
          <Panel as="section" aria-label="Daftar percakapan">
            <ul className={styles.list}>
              {!data?.conversations.length ? (
                <li className={styles.detail}>
                  {loading && persona ? "Memuat percakapan…" : "Belum ada pertanyaan pelanggan."}
                </li>
              ) : (
                data.conversations.map((c) => (
                  <li key={c.id}>
                    <button className={styles.item} aria-pressed={selected === c.id} onClick={() => setSelected(c.id)}>
                      <strong>{c.customer_mask}</strong>
                      <span>
                        {c.channel === "whatsapp-cloud" ? "WhatsApp Business" : "Kanal uji"} · {fmtDate(c.updated_at)}
                      </span>
                    </button>
                  </li>
                ))
              )}
            </ul>
          </Panel>
          <Panel
            as="section"
            className={styles.detail}
            aria-label="Isi percakapan"
            aria-busy={selected !== null && !detail && !detailError}
          >
            {detailError ? (
              <p role="alert" className={styles.error}>
                {detailError}
              </p>
            ) : null}
            {!detail ? (
              <p className={styles.help}>
                {selected === null
                  ? "Pilih percakapan untuk membaca pesan dan memeriksa draf."
                  : "Memuat isi percakapan…"}
              </p>
            ) : (
              <>
                <h2>{detail.conversation.customer_mask}</h2>
                {detail.messages.map((m) => (
                  <article key={m.id} className={styles.message}>
                    <strong>{m.direction === "inbound" ? "Pelanggan" : "Balasan terkirim"}</strong>
                    <p>{m.text}</p>
                    <small>{fmtDate(m.created_at)}</small>
                  </article>
                ))}
                {draft ? (
                  <>
                    <h3>{inboxStatus[draft.status] ?? inboxStatus[draft.approval_status ?? ""] ?? "Draf balasan"}</h3>
                    {draft.approval_status === "pending" ? (
                      <>
                        <div className={styles.field}>
                          <label htmlFor="inbox-draft">Draf balasan</label>
                          <textarea
                            id="inbox-draft"
                            rows={6}
                            className={styles.input}
                            maxLength={4000}
                            value={draftText}
                            onChange={(e) => setDraftText(e.target.value)}
                          />
                        </div>
                        <div className={styles.actions}>
                          <Button
                            disabled={busy || !draftText.trim() || draftText === draft.text}
                            onClick={() => void save()}
                          >
                            {busy ? "Menyimpan…" : "Simpan perubahan"}
                          </Button>
                          <Link className={styles.link} href={`/keputusan/${draft.approval_id}`}>
                            Periksa dan putuskan
                          </Link>
                        </div>
                        <p className={styles.help}>
                          Simpan perubahan sebelum membuka keputusan. Persetujuan hanya berlaku untuk teks terakhir yang
                          tersimpan.
                        </p>
                      </>
                    ) : (
                      <p className={styles.message}>{draft.text}</p>
                    )}
                  </>
                ) : (
                  <p className={styles.help}>
                    Claudia sedang menyiapkan draf. Perbarui daftar dan buka kembali percakapan sebentar lagi.
                  </p>
                )}
              </>
            )}
          </Panel>
        </div>
      </main>
    </div>
  );
}
