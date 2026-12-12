"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { api } from "@/lib/client";
import { resolveColorKey } from "../layout";
import { useGalaxy } from "../store";
import { Button, ConnectionIndicator, Logo, Panel, Transmissions } from "../ui";
import { ArchiveTab } from "./ArchiveTab";
import { ResultsTab } from "./ResultsTab";
import { MissionTab, StationTab } from "./Actions";
import { moveTab, TABS, type PlanetTab } from "./helpers";
import { RulesText } from "./RulesText";
import { SessionMenu } from "./SessionMenu";
import { ComputerUseEditor } from "./ComputerUseEditor";
import { AlwaysReadyCrew } from "./AlwaysReadyCrew";
import { MemoryPanel } from "../memory";
import type { PersonaDetail } from "./types";
import styles from "./planet.module.css";

const CLASS_LABEL = { dosen: "Dosen", bisnis: "Bisnis", developer: "Pengembang", umum: "Umum" };

export function PlanetScreen({ id }: { id: string }) {
  const galaxy = useGalaxy((s) => s.galaxy);
  const galaxyError = useGalaxy((s) => s.galaxyError);
  const persona = galaxy?.personas.find((p) => p.id === id);
  const [tab, setTab] = useState<PlanetTab>("Misi");
  const [detail, setDetail] = useState<PersonaDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const request = useRef(0);
  const reload = useCallback(async () => {
    const version = ++request.current;
    setLoading(true);
    try {
      const value = await api<PersonaDetail>("GET", `/personas/${encodeURIComponent(id)}`);
      if (version === request.current) { setDetail(value); setError(value.error || null); }
    } catch (e) { if (version === request.current) setError((e as Error).message); }
    finally { if (version === request.current) setLoading(false); }
  }, [id]);
  useEffect(() => {
    void reload();
    void useGalaxy.getState().refreshGalaxy();
    return () => { request.current++; };
  }, [reload]);
  const color = resolveColorKey(persona?.rolePack ?? "umum");
  const crew = detail?.spec?.agents ?? persona?.agents ?? [];

  return <main className={styles.screen} style={{ "--planet-color": `var(--color-class-${color})` } as CSSProperties}>
    <header className={styles.header}>
      <Link href="/peta" className={styles.back}>← Peta</Link>
      <Logo size={28} />
      <SessionMenu key={id} id={id} />
      <ConnectionIndicator />
    </header>
    <p className={styles.sessionHint}>Aplikasi desktop dan login situs berlangsung di sesi ini pada Mac mini; dari jauh, gunakan Screen Sharing.</p>
    <div className={styles.layout}>
      <section className={styles.world} aria-labelledby="planet-name">
        <div className={styles.scene} aria-hidden="true">
          <div className={styles.orbit} />
          <div className={styles.planet} />
          {crew.map((agent, i) => <span key={agent.id} className={styles.moon} style={{
            left: `${50 + Math.cos(i * Math.PI * 2 / crew.length - .6) * 41}%`,
            top: `${50 + Math.sin(i * Math.PI * 2 / crew.length - .6) * 34}%`,
          }}><span />{agent.name}</span>)}
        </div>
        <h1 id="planet-name">{persona?.name ?? detail?.spec?.name ?? "Planet"}</h1>
        <p className={styles.className}>Kelas {CLASS_LABEL[color]}</p>
        {detail?.spec?.summary && <p className={styles.summary}>{detail.spec.summary}</p>}
        {persona && <p className={styles.summary}>{persona.jobs.filter((j) => j.enabled).length} misi aktif · {crew.length} kru</p>}
        {persona && persona.jobs.length > 0 && <ul className={styles.satellites} aria-label="Misi di orbit">
          {persona.jobs.map((job) => <li key={job.id}><span aria-hidden="true" /><span>{job.title}<small>{job.label || "Saat diperlukan"}</small></span></li>)}
        </ul>}
      </section>
      <Panel as="section" className={styles.panel} aria-label="Kelola planet">
        <div role="tablist" aria-label="Isi planet" className={styles.tabs}>
          {TABS.map((name, i) => <button type="button" key={name} ref={(node) => { tabs.current[i] = node; }}
            id={`tab-${name}`} role="tab" aria-selected={tab === name} aria-controls={`isi-${name}`} tabIndex={tab === name ? 0 : -1}
            onClick={() => setTab(name)} onKeyDown={(e) => {
              if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(e.key)) return;
              e.preventDefault(); const next = moveTab(name, e.key); setTab(next); tabs.current[TABS.indexOf(next)]?.focus();
            }}>{name}</button>)}
        </div>
        <div role="tabpanel" id={`isi-${tab}`} aria-labelledby={`tab-${tab}`} tabIndex={0} className={styles.content}>
          {(error || galaxyError) && <div role="alert" className={styles.error}><p>{error ?? galaxyError}</p><Button variant="ghost" onClick={() => { void reload(); void useGalaxy.getState().refreshGalaxy(); }}>Coba lagi</Button></div>}
          {loading && !detail && <p role="status">Memuat planet…</p>}
          {!loading && galaxy && !persona && <p>Planet ini tidak ditemukan. <Link href="/peta">Kembali ke peta</Link></p>}
          {persona && tab === "Misi" && <MissionTab persona={persona} detail={detail} onChanged={reload} />}
          {persona && tab === "Kru" && <><h2>Kru planet</h2><p className={styles.muted}>Rekan yang menjalankan misimu.</p>
            <AlwaysReadyCrew scheduled={detail?.spec?.jobs.filter((job) => job.trigger === "schedule").length ?? 0}
              events={detail?.spec?.jobs.filter((job) => job.trigger === "event").length ?? 0} />
            {!detail && !loading && <p>Data kru belum tersedia. Coba muat ulang.</p>}
            {detail?.spec?.agents.length === 0 && <p>Belum ada kru di planet ini.</p>}
            {detail?.spec?.agents.map((agent, i) => <article key={agent.id} className={styles.row}>
              <div className={styles.crewHeading}><div className={styles.portrait} aria-hidden="true" style={{ transform: `rotate(${i * 30}deg)` }}><span /></div><h3>{agent.name}</h3></div>
              <p>{agent.description}</p><p className={styles.muted}>Stasiun yang boleh dipakai: {agent.profiles.length ? agent.profiles.map((p) => persona.stations.find((s) => s.id === p)?.label ?? p).join(", ") : "Tidak ada"}</p>
            </article>)}</>}
          {persona && tab === "Ingatan" && <><h2>Ingatan planet</h2><p className={styles.muted}>Hal yang diingat Claudia khusus untuk planet ini. Yang disematkan selalu dimuat saat kru bekerja.</p>
            <MemoryPanel key={id} scope="persona" personaId={id} scopeTitle={persona.name} />
            <p className={styles.memoryFootnote}>Ingatan umum yang berlaku untuk semua planet dapat diatur di <Link href="/pengaturan#ingatan-pemilik">Pengaturan → Ingatan pemilik</Link>.</p></>}
          {persona && tab === "Hasil" && <ResultsTab id={id} />}
          {persona && tab === "Arsip" && <ArchiveTab id={id} />}
          {persona && tab === "Stasiun" && <StationTab stations={persona.stations} profiles={detail?.spec?.browser_profiles ?? []} onChanged={reload} />}
          {persona && tab === "Aturan" && <><h2>Aturan planet</h2><div className={styles.rules}>
            {detail?.spec && <ComputerUseEditor key={id} id={id} spec={detail.spec} onSaved={reload} />}
            {detail && !detail.files["rules/aturan.md"] && <p>Belum ada aturan tertulis.</p>}
            <RulesText source={detail?.files["rules/aturan.md"] ?? ""} />
          </div><Link href={`/mesin/persona/${encodeURIComponent(id)}`}>Ubah di Ruang mesin →</Link></>}
        </div>
        {TABS.filter((name) => name !== tab).map((name) => <div key={name} role="tabpanel" id={`isi-${name}`} aria-labelledby={`tab-${name}`} hidden />)}
      </Panel>
    </div>
    <Transmissions />
  </main>;
}
