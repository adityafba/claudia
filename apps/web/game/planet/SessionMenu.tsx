"use client";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/client";
import { Button, Panel } from "../ui";
import { useGalaxy } from "../store";
import styles from "./planet.module.css";

export function SessionMenu({ id }: { id: string }) {
  const [expanded, setExpanded] = useState(false);
  const [orca, setOrca] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const focusTrigger = () => root.current?.querySelector<HTMLButtonElement>("button")?.focus();
  useEffect(() => {
    if (!expanded) return;
    let current = true;
    void api<{ orcaAvailable: boolean }>("GET", "/remote/status").then((value) => {
      if (current) setOrca(value.orcaAvailable);
    }).catch(() => { if (current) setOrca(false); });
    const close = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setExpanded(false); };
    document.addEventListener("pointerdown", close);
    return () => { current = false; document.removeEventListener("pointerdown", close); };
  }, [expanded]);

  const open = async (via: "terminal" | "orca") => {
    setBusy(true); setError(null);
    try {
      const result = await api<{ message: string }>("POST", `/personas/${encodeURIComponent(id)}/session`, { via });
      useGalaxy.getState().transmit({ text: result.message, kind: "info" });
      setExpanded(false); requestAnimationFrame(focusTrigger);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };
  return <div ref={root} className={styles.session} onKeyDown={(event) => {
    if (event.key === "Escape") { setExpanded(false); focusTrigger(); }
  }}>
    <Button variant="ghost" size="sm" aria-expanded={expanded} aria-controls="pilihan-sesi" disabled={busy}
      onClick={() => setExpanded(!expanded)}>Sesi interaktif</Button>
    {expanded && <Panel id="pilihan-sesi" className={styles.sessionMenu} aria-label="Buka sesi interaktif">
      <p>Tempat membuka sesi di Mac mini</p>
      <Button size="sm" disabled={busy} onClick={() => void open("terminal")}>{busy ? "Membuka…" : "Terminal"}</Button>
      {orca === true && <Button variant="ghost" size="sm" disabled={busy} onClick={() => void open("orca")}>Orca</Button>}
      {orca === null && <p role="status" className={styles.muted}>Memeriksa Orca…</p>}
      {error && <p role="alert" className={styles.error}>{error}</p>}
    </Panel>}
  </div>;
}
