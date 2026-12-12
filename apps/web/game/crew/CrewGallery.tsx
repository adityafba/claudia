"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import { api } from "@/lib/client";
import { Button, ConnectionIndicator, Logo, Panel, ReducedMotionToggle, Transmissions } from "../ui";
import { CrewPortrait } from "./CrewPortrait";
import { classColorVar, extractCrewFromPersonas } from "./helpers";
import type { CrewMemberCard, PersonaDetailDto, PersonaListItemDto } from "./types";
import styles from "./crew.module.css";

interface PersonaFilterOption {
  id: string;
  name: string;
  rolePack: string;
}

export function CrewGallery() {
  const [crew, setCrew] = useState<CrewMemberCard[]>([]);
  const [personas, setPersonas] = useState<PersonaFilterOption[]>([]);
  const [selectedPersona, setSelectedPersona] = useState<string>("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [partialWarning, setPartialWarning] = useState<string | null>(null);

  const loadCrew = useCallback(async () => {
    setLoading(true);
    setError(null);
    setPartialWarning(null);
    try {
      const list = await api<PersonaListItemDto[]>("GET", "/personas");
      const valid = list.filter((p) => p.ok !== false);
      const settled = await Promise.allSettled(
        valid.map((p) => api<PersonaDetailDto>("GET", `/personas/${encodeURIComponent(p.id)}`)),
      );

      const details: PersonaDetailDto[] = [];
      let failedCount = list.length - valid.length;
      for (const r of settled) {
        if (r.status === "fulfilled") {
          details.push(r.value);
        } else {
          failedCount += 1;
        }
      }

      setPersonas(
        details
          .filter((d) => d.spec !== null)
          .map((d) => ({
            id: d.spec!.id,
            name: d.spec!.name || d.id,
            rolePack: d.spec!.role_pack || "umum",
          })),
      );
      setCrew(extractCrewFromPersonas(details));
      if (failedCount > 0) {
        setPartialWarning(`${failedCount} persona belum bisa dibaca rinciannya.`);
      }
    } catch (e) {
      setError((e as Error).message || "Daftar kru belum bisa dimuat.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCrew();
  }, [loadCrew]);

  const visibleCrew = useMemo(
    () => (selectedPersona === "all" ? crew : crew.filter((c) => c.personaId === selectedPersona)),
    [crew, selectedPersona],
  );

  const countText = useMemo(() => {
    if (loading) return "Memuat…";
    if (crew.length === 0) return "0 kru";
    if (selectedPersona === "all") {
      return `${crew.length} kru di ${personas.length} persona`;
    }
    return `${visibleCrew.length} dari ${crew.length} kru`;
  }, [loading, crew.length, personas.length, selectedPersona, visibleCrew.length]);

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
        <section className={styles.pageHeader} aria-labelledby="kru-title">
          <p className={styles.eyebrow}>Daftar Kru</p>
          <div className={styles.headingRow}>
            <h1 id="kru-title" className={styles.heading}>
              Kru
            </h1>
            <p className={styles.countMeta} aria-live="polite">
              {countText}
            </p>
          </div>
          <p className={styles.subtitle}>
            Setiap kru bekerja untuk satu persona, membawa peran khusus, izin stasiun, dan misi yang ditugaskan kepadanya.
          </p>
        </section>

        {personas.length > 1 && (
          <div className={styles.filterBar} role="group" aria-label="Saring kru menurut persona">
            <button
              type="button"
              className={styles.filterPill}
              aria-pressed={selectedPersona === "all"}
              onClick={() => setSelectedPersona("all")}
            >
              Semua persona
            </button>
            {personas.map((p) => (
              <button
                key={p.id}
                type="button"
                className={styles.filterPill}
                aria-pressed={selectedPersona === p.id}
                style={{ "--persona-color": classColorVar(p.rolePack) } as CSSProperties}
                onClick={() => setSelectedPersona(p.id)}
              >
                <span className={styles.personaDot} aria-hidden="true" />
                <span>{p.name}</span>
              </button>
            ))}
          </div>
        )}

        {error && (
          <div className={styles.alert} role="alert">
            <span>{error}</span>
            <Button variant="ghost" size="sm" onClick={() => void loadCrew()}>
              Coba lagi
            </Button>
          </div>
        )}

        {partialWarning && !error && (
          <div className={styles.alert} role="status">
            <span>{partialWarning}</span>
          </div>
        )}

        {loading ? (
          <div className={styles.grid} aria-busy="true" aria-label="Memuat daftar kru">
            {[0, 1, 2].map((i) => (
              <Panel key={i} className={styles.skeletonCard}>
                <div className={styles.skeletonBar} style={{ width: "48%" }} />
                <div className={styles.skeletonBar} style={{ width: "86%" }} />
                <div className={styles.skeletonBar} style={{ width: "68%" }} />
              </Panel>
            ))}
          </div>
        ) : !error && crew.length === 0 ? (
          <Panel className={styles.statePanel}>
            <h2 className={styles.stateTitle}>Belum ada kru bertugas</h2>
            <p className={styles.stateText}>
              Kru terbentuk otomatis saat kamu membuat persona pertama. Mulai susun persona agar Claudia bisa menyiapkan kru untukmu.
            </p>
            <Link href="/persona-baru" className={styles.stateActionLink}>
              Buat persona baru
            </Link>
          </Panel>
        ) : !error && visibleCrew.length === 0 ? (
          <Panel className={styles.statePanel}>
            <h2 className={styles.stateTitle}>Persona ini belum punya kru</h2>
            <p className={styles.stateText}>
              Belum ada kru khusus pada persona yang dipilih. Pilih persona lain atau lihat semua kru.
            </p>
            <Button variant="ghost" size="sm" onClick={() => setSelectedPersona("all")}>
              Tampilkan semua kru
            </Button>
          </Panel>
        ) : (
          <ul className={styles.grid} aria-label="Galeri kartu kru">
            {visibleCrew.map((member) => {
              const accent = classColorVar(member.rolePack);
              return (
                <Panel
                  as="li"
                  key={member.key}
                  className={styles.card}
                  style={{ "--persona-color": accent } as CSSProperties}
                >
                  <div className={styles.cardHead}>
                    <CrewPortrait id={member.key} accentColor={accent} />
                    <div className={styles.cardTitleGroup}>
                      <h2 className={styles.crewName}>{member.name}</h2>
                      <span className={styles.personaBadge}>
                        <span className={styles.personaDot} aria-hidden="true" />
                        <span>{member.personaName}</span>
                      </span>
                    </div>
                  </div>

                  <p className={styles.description}>{member.description}</p>

                  <div className={styles.metaSections}>
                    <div className={styles.metaBlock}>
                      <h3 className={styles.metaLabel}>Stasiun yang boleh dipakai</h3>
                      {member.stations.length > 0 ? (
                        <ul className={styles.chipList}>
                          {member.stations.map((st) => (
                            <li key={st.id} className={styles.chip}>
                              {st.label}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className={styles.emptyInline}>Tidak membutuhkan stasiun khusus</p>
                      )}
                    </div>

                    <div className={styles.metaBlock}>
                      <h3 className={styles.metaLabel}>Misi yang memakai kru ini</h3>
                      {member.missions.length > 0 ? (
                        <ul className={styles.chipList}>
                          {member.missions.map((m) => (
                            <li
                              key={m.id}
                              className={m.enabled ? styles.chip : `${styles.chip} ${styles.chipMuted}`}
                            >
                              <span>{m.title}</span>
                              {!m.enabled && <span className={styles.missionOff}>(nonaktif)</span>}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className={styles.emptyInline}>Belum terhubung ke misi terjadwal</p>
                      )}
                    </div>
                  </div>
                </Panel>
              );
            })}
          </ul>
        )}
      </main>
    </div>
  );
}
