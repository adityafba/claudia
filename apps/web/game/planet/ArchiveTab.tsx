"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, fileToBase64 } from "@/lib/client";
import { useGalaxy } from "../store";
import { Button } from "../ui/Button";
import { guardBase64, guardFile } from "./helpers";
import type { ArchiveDoc, SearchResult } from "./types";
import styles from "./planet.module.css";

export function ArchiveTab({ id }: { id: string }) {
  const path = `/knowledge/${encodeURIComponent(id)}`;
  const [docs, setDocs] = useState<ArchiveDoc[]>([]);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [note, setNote] = useState("");
  const [keepFromAi, setKeepFromAi] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const lock = useRef(false);
  const searchVersion = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  const reload = useCallback(async () => {
    const data = await api<ArchiveDoc[]>("GET", path); setDocs(data);
  }, [path]);
  useEffect(() => {
    let live = true;
    api<ArchiveDoc[]>("GET", path).then((data) => { if (live) setDocs(data); })
      .catch((e: Error) => { if (live) setError(e.message); }).finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [path]);
  useEffect(() => {
    const version = ++searchVersion.current;
    if (!query.trim()) { setSearching(false); setResults([]); return; }
    setSearching(true); setResults([]);
    const timer = setTimeout(() => {
      api<{ results: SearchResult[] }>("GET", `${path}/search?q=${encodeURIComponent(query.trim())}`)
        .then((data) => { if (version === searchVersion.current) { setResults(data.results); setError(null); } })
        .catch((e: Error) => { if (version === searchVersion.current) setError(e.message); })
        .finally(() => { if (version === searchVersion.current) setSearching(false); });
    }, 300);
    return () => { clearTimeout(timer); searchVersion.current++; };
  }, [path, query]);
  async function upload(files: File[]) {
    if (!files.length || lock.current) return;
    lock.current = true; setBusy(true); setError(null);
    try {
      files.forEach(guardFile);
      for (const [index, file] of files.entries()) {
        setProgress(`Membaca ${file.name} (${index + 1}/${files.length})…`);
        const base64 = guardBase64(await fileToBase64(file), file.size);
        setProgress(`Mengunggah ${file.name} (${index + 1}/${files.length})…`);
        const result = await api<{ indexed: boolean; private?: boolean }>("POST", path, { name: file.name, base64, ...(note.trim() ? { note: note.trim() } : {}), ...(keepFromAi ? { private: true } : {}) });
        useGalaxy.getState().transmit({ kind: "ok", text: result.private ? `${file.name} disimpan dan tidak dikirim ke AI.` : result.indexed ? `${file.name} disimpan di Arsip.` : `${file.name} disimpan. Isinya belum bisa dicari otomatis.` });
      }
      setNote(""); setQuery("");
    } catch (e) { setError((e as Error).message); }
    finally {
      try { await reload(); await useGalaxy.getState().refreshGalaxy(); } catch (e) { setError((e as Error).message); }
      lock.current = false; setBusy(false); setProgress(""); if (input.current) input.current.value = "";
    }
  }
  async function setPrivate(name: string, makePrivate: boolean) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(null);
    try {
      await api("PATCH", `${path}/${encodeURIComponent(name)}`, { private: makePrivate });
      await reload();
      useGalaxy.getState().transmit({ kind: "ok", text: makePrivate ? `${name} tidak lagi dikirim ke AI.` : `${name} kembali bisa dibuka kru lewat AI.` });
    } catch (e) { setError((e as Error).message); }
    finally { lock.current = false; setBusy(false); }
  }
  async function remove(name: string) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(null);
    try {
      await api("DELETE", `${path}/${encodeURIComponent(name)}`, {});
      setDeleting(null); setQuery(""); await reload(); await useGalaxy.getState().refreshGalaxy();
      useGalaxy.getState().transmit({ kind: "ok", text: `${name} dihapus dari Arsip.` });
    } catch (e) { setError((e as Error).message); }
    finally { lock.current = false; setBusy(false); }
  }
  return <><h2>Arsip planet</h2><p className={styles.muted}>Dokumen rujukan untuk membantu kru bekerja.</p>
    <div className={styles.drop} data-dragging={dragging} onDragOver={(e) => { e.preventDefault(); if (!busy) setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={(e) => { e.preventDefault(); setDragging(false); void upload(Array.from(e.dataTransfer.files)); }}>
      <p>Seret dokumen ke sini atau pilih dari perangkatmu.</p>
      <label className={styles.field}>Catatan pemakaian (opsional)<input value={note} maxLength={500} disabled={busy} onChange={(e) => setNote(e.target.value)} placeholder="Misalnya, rubrik untuk tugas esai" /></label>
      <label className={styles.check}><input type="checkbox" checked={keepFromAi} disabled={busy} onChange={(e) => setKeepFromAi(e.target.checked)} /><span>Jangan kirim ke AI<small className={styles.muted}>Dokumen hanya disimpan. Kru tidak bisa membuka atau mencarinya.</small></span></label>
      <div className={styles.field}><span>Unggah dokumen</span><div className={styles.filePicker}>
        <input ref={input} className={styles.fileInput} aria-label="Pilih dokumen" tabIndex={-1} type="file" multiple disabled={busy} onChange={(e) => void upload(Array.from(e.target.files ?? []))} />
        <Button variant="ghost" disabled={busy} onClick={() => input.current?.click()}>Pilih dokumen</Button>
      </div></div>
      <p className={styles.muted}>Maksimal 50 MB per dokumen. Disimpan di Mac mini; isinya dikirim ke AI saat kru membacanya.</p>
    </div>
    {progress && <p role="status" aria-live="polite">{progress}</p>}
    {error && <div role="alert" className={styles.error}><p>{error}</p><Button variant="ghost" disabled={busy} onClick={() => { setError(null); void reload().catch((e: Error) => setError(e.message)); }}>Coba lagi</Button></div>}
    <label className={styles.field}>Cari isi Arsip<input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Cari planet ini dan Arsip Bersama" /></label>
    {loading && <p role="status">Memuat Arsip…</p>}
    {query.trim() ? <div aria-live="polite">{searching ? <p>Mencari…</p> : results.length ? results.map((r) => <article key={r.path} className={styles.row}><h3>{r.title}</h3><p>{r.snippet}</p></article>) : <p>Tidak ada dokumen yang cocok.</p>}</div>
      : <>{!loading && !docs.length && <p>Belum ada dokumen. Tambahkan rujukan pertamamu di atas.</p>}
        {docs.map((doc) => <article key={doc.name} className={styles.row}>
          <h3>{doc.name}</h3><p className={styles.muted}>{new Intl.NumberFormat("id-ID", { maximumFractionDigits: 1 }).format(doc.size / 1024)} KB{doc.private ? " · Tidak dikirim ke AI" : ""}</p>
          {deleting === doc.name ? <div role="group" aria-label="Konfirmasi hapus"><p>Hapus {doc.name} dari Arsip? Dokumen ini tidak dapat dikembalikan.</p><div className={styles.actions}><Button disabled={busy} onClick={() => void remove(doc.name)}>Ya, hapus</Button><Button variant="ghost" disabled={busy} onClick={() => setDeleting(null)}>Batal</Button></div></div>
            : <div className={styles.actions}><Button variant="ghost" aria-label={doc.private ? `Izinkan ${doc.name} dibuka AI` : `Jangan kirim ${doc.name} ke AI`} disabled={busy} onClick={() => void setPrivate(doc.name, !doc.private)}>{doc.private ? "Izinkan untuk AI" : "Jangan kirim ke AI"}</Button><Button variant="ghost" aria-label={`Hapus ${doc.name}`} disabled={busy} onClick={() => setDeleting(doc.name)}>Hapus</Button></div>}
        </article>)}</>}
  </>;
}
