"use client";
import Link from "next/link";
import { CLASS_LABEL, SESSION_LABEL, elapsedText, jobSchedule, planetSummary, shortTime } from "../derive";
import type { Galaxy, GalaxyStation } from "../types";
import { Panel } from "../ui";
import styles from "./hud.module.css";

const SEVERITY: Record<GalaxyStation["session"], number> = { active: 0, unknown: 1, error: 2, expired: 3 };

/**
 * Tampilan daftar: data peta yang sama sebagai daftar terstruktur — setara fungsinya dengan peta 3D
 * dan dipakai pembaca layar (keputusan, misi berjalan, persona + misi + stasiun).
 */
export function ListView({ galaxy, nowMs }: { galaxy: Galaxy; nowMs: number }) {
  const personaName = (id: string) => galaxy.personas.find((p) => p.id === id)?.name ?? id;
  const jobTitle = (pid: string, jid?: string | null) =>
    (jid && galaxy.personas.find((p) => p.id === pid)?.jobs.find((j) => j.id === jid)?.title) || "Perintah langsung";

  const stations = new Map<string, { station: GalaxyStation; users: string[] }>();
  for (const p of galaxy.personas) {
    for (const s of p.stations) {
      const e = stations.get(s.id);
      if (!e) stations.set(s.id, { station: s, users: [p.name] });
      else {
        e.users.push(p.name);
        if (SEVERITY[s.session] > SEVERITY[e.station.session]) e.station = s;
      }
    }
  }

  return (
    <main className={styles.listView} aria-labelledby="daftar-judul">
      <Panel as="section" className={styles.listPanel}>
        <h1 id="daftar-judul" className={styles.listTitle}>
          Galaksi {galaxy.owner.name}
        </h1>

        <section aria-labelledby="daftar-keputusan">
          <h2 id="daftar-keputusan" className={styles.listHeading}>
            Keputusan menunggu ({galaxy.pendingApprovals.length})
          </h2>
          {galaxy.pendingApprovals.length === 0 ? (
            <p className={styles.listEmpty}>Tidak ada keputusan yang menunggu.</p>
          ) : (
            <ul className={styles.listItems}>
              {galaxy.pendingApprovals.map((a) => (
                <li key={a.id}>
                  <Link href={`/keputusan/${a.id}`} className={styles.decisionLink} prefetch={false}>
                    {a.action}
                  </Link>
                  <span className={styles.listMeta}>
                    {personaName(a.personaId)}
                    {shortTime(a.expiresAt) ? ` · kedaluwarsa ${shortTime(a.expiresAt)}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="daftar-berjalan">
          <h2 id="daftar-berjalan" className={styles.listHeading}>
            Misi berjalan ({galaxy.activeRuns.length})
          </h2>
          {galaxy.paused && <p className={styles.listWarn}>Semua misi dijeda: {galaxy.paused}</p>}
          {galaxy.activeRuns.length === 0 ? (
            <p className={styles.listEmpty}>Tidak ada misi yang sedang berjalan.</p>
          ) : (
            <ul className={styles.listItems}>
              {galaxy.activeRuns.map((r) => (
                <li key={r.id}>
                  <span>
                    {personaName(r.personaId)}: {r.phase === "approved" || r.title?.startsWith("Lanjutan setelah izin") ? r.title || "Lanjutan setelah izin" : jobTitle(r.personaId, r.jobId)}
                  </span>
                  <span className={styles.listMeta}>
                    {elapsedText(r.startedAt, nowMs)}
                    {r.phase === "dry" ? " · uji coba" : r.phase === "approved" ? " · sudah disetujui" : ""}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="daftar-persona">
          <h2 id="daftar-persona" className={styles.listHeading}>
            Persona ({galaxy.personas.length})
          </h2>
          {galaxy.personas.length === 0 ? (
            <p className={styles.listEmpty}>
              Belum ada persona.{" "}
              <Link href="/persona-baru" prefetch={false}>
                Buat persona pertama
              </Link>
            </p>
          ) : (
            <ul className={styles.personaList}>
              {galaxy.personas.map((p) => (
                <li key={p.id} className={styles.personaItem}>
                  <h3 className={styles.personaName}>
                    <Link href={`/planet/${p.id}`} prefetch={false}>
                      {p.name}
                    </Link>{" "}
                    <span className={styles.listMeta}>{CLASS_LABEL[p.rolePack] ?? p.rolePack}</span>
                  </h3>
                  <p className={styles.listMeta}>{planetSummary(p, galaxy)}</p>
                  {p.jobs.length > 0 && (
                    <>
                      <h4 className={styles.subHeading}>Misi</h4>
                      <ul className={styles.listItems}>
                        {p.jobs.map((j) => (
                          <li key={j.id}>
                            <span>{j.title}</span>
                            <span className={styles.listMeta}>
                              {jobSchedule(j)}
                              {j.lastStatus === "failed" ? " · terakhir gagal" : ""}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                  {p.stations.length > 0 && (
                    <>
                      <h4 className={styles.subHeading}>Stasiun</h4>
                      <ul className={styles.listItems}>
                        {p.stations.map((s) => (
                          <li key={s.id}>
                            <span>{s.label}</span>
                            <span className={styles.listMeta} data-session={s.session}>
                              {SESSION_LABEL[s.session]}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        {stations.size > 0 && (
          <section aria-labelledby="daftar-stasiun">
            <h2 id="daftar-stasiun" className={styles.listHeading}>
              Semua stasiun ({stations.size})
            </h2>
            <ul className={styles.listItems}>
              {[...stations.values()].map(({ station, users }) => (
                <li key={station.id}>
                  <span>{station.label}</span>
                  <span className={styles.listMeta} data-session={station.session}>
                    {SESSION_LABEL[station.session]} · dipakai {users.join(", ")}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </Panel>
    </main>
  );
}
