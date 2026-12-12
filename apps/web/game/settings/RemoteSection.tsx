"use client";
import { useApi } from "@/lib/client";
import { Button, Panel } from "../ui";
import { SectionHeader, StatusPill } from "./Controls";
import { remoteCheckLabel, remoteSettingsLink } from "./helpers";
import type { RemoteStatusDto } from "./types";
import styles from "./settings.module.css";

export function RemoteSection() {
  const { data, error, loading, reload } = useApi<RemoteStatusDto>("/remote/status");
  return <Panel as="section" id="komputer-jauh" className={styles.section} aria-labelledby="sec-komputer-jauh">
    <SectionHeader id="sec-komputer-jauh" title="Komputer jarak jauh"
      help="Buka layar Mac mini lewat Screen Sharing melalui Tailscale untuk memakai sesi interaktif dan login situs secara manual." />
    {loading && <p role="status" className={styles.helpText}>Memeriksa sambungan Mac mini…</p>}
    {error && <p role="alert" className={styles.inlineError}>{error}</p>}
    {data && <ul className={styles.remoteList}>
      {data.checks.filter((check) => check.id.startsWith("remote-") || check.id === "computer-use-accessibility" || check.id === "computer-use-screen-recording").map((check) => <li key={check.id}>
        <div className={styles.subCardHead}><h3 className={styles.subTitle}>{check.title}</h3>
          <StatusPill tone={check.status === "ok" ? "ok" : check.status === "skip" ? "muted" : "warn"}>{remoteCheckLabel(check.status)}</StatusPill></div>
        <p className={styles.helpText}>{check.detail}</p>
        {remoteSettingsLink(check.fix) && <a href={remoteSettingsLink(check.fix)!}>Buka pengaturan di Mac ini</a>}
      </li>)}
    </ul>}
    <p className={styles.helpText}>Status ini hanya pemeriksaan. Uji Screen Sharing dari perangkatmu; tautan pengaturan membuka Mac yang sedang kamu pakai.</p>
    <div className={styles.actions}><Button variant="ghost" size="sm" onClick={() => void reload()}>Periksa lagi</Button></div>
  </Panel>;
}
