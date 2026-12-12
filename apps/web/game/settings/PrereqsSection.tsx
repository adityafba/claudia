"use client";
import { useState } from "react";
import { api, useApi } from "@/lib/client";
import { Button, Panel } from "../ui";
import { SectionHeader, StatusPill } from "./Controls";
import styles from "./settings.module.css";

interface Item { id: string; name: string; purpose: string; required: boolean; ready: boolean; ownerAction?: string; commands: string[][] }
interface Status { items: Item[]; active: boolean; progress: Record<string, { state: string; detail: string }> }
export function PrereqsSection() {
  const { data, error, reload } = useApi<Status>("/prereqs", 2000);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  async function install(id: string) {
    setBusy(true); setActionError("");
    try { await api("POST", "/prereqs/install", { id }); await reload(); }
    catch (e) { setActionError((e as Error).message); }
    finally { setBusy(false); }
  }
  return <Panel as="section" id="perlengkapan" className={styles.section} aria-labelledby="sec-perlengkapan">
    <SectionHeader id="sec-perlengkapan" title="Perlengkapan" help="Alat yang diperlukan Claudia di Mac ini. Aman diperiksa dan disiapkan lagi." />
    {(error || actionError) && <p role="alert" className={styles.inlineError}>{actionError || error}</p>}
    {!data && !error && <p role="status">Memeriksa perlengkapan…</p>}
    {data?.items.map((item) => {
      const progress = data.progress[item.id];
      const installing = data.active && progress?.state === "installing";
      return <div key={item.id} className={styles.field}>
        <h3 className={styles.subTitle}>{item.name}{!item.required && " · pilihan"}</h3>
        <p className={styles.helpText}>Untuk {item.purpose}.</p>
        <StatusPill tone={item.ready ? "ok" : "muted"}>{item.ready ? "✓ Siap" : installing ? "Sedang dipasang…" : item.ownerAction ? "Perlu tindakanmu" : "Belum siap"}</StatusPill>
        {!item.ready && item.ownerAction ? <>
          <p>{item.ownerAction}</p>
          {item.commands.map((cmd, i) => <pre key={i} style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}><code>{cmd.map((arg) => `'${arg.replaceAll("'", "'\\''")}'`).join(" ")}</code></pre>)}
        </> : !item.ready && <Button variant="ghost" disabled={busy || data.active} onClick={() => void install(item.id)}>Pasang {item.name}</Button>}
        {progress && !item.ready && <p role="status">{progress.detail}</p>}
        {(item.id === "codex" || item.id === "gemini") && <p className={styles.helpText}>Setelah terpasang, jalankan {item.id} di Terminal untuk login sendiri. Lalu uji di Tim bantuan AI.</p>}
      </div>;
    })}
  </Panel>;
}
