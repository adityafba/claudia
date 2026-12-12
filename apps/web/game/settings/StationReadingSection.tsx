"use client";
import Link from "next/link";
import { useApi } from "@/lib/client";
import { StatusPill } from "./Controls";
import { stationReadingLine, type StationReadingDto } from "./helpers";
import styles from "./settings.module.css";

/**
 * Keamanan → "Membaca di stasiun sensitif": dua jalan tengah (halaman langsung, izin klik per misi) dan batasnya.
 * Teks penjelasan datang dari daemon (satu sumber, sama dengan doctor); di sini hanya ditampilkan.
 */
export function StationReadingSection() {
  const reading = useApi<StationReadingDto>("/stations/reading");
  const data = reading.data;
  const stuck = data?.stations.filter((s) => s.missions > 0 && s.pages === 0 && s.browseMissions.length === 0).length ?? 0;
  return (
    <div className={styles.subCard} id="stasiun-baca">
      <div className={styles.subCardHead}>
        <h3 className={styles.subTitle}>{data?.help.title ?? "Membaca di stasiun sensitif"}</h3>
        {data && data.stations.length > 0 && <StatusPill tone={stuck ? "warn" : "ok"}>{stuck ? `${stuck} stasiun belum punya jalan baca` : "Siap dibaca"}</StatusPill>}
      </div>
      {reading.error && <p className={styles.inlineError} role="alert">{reading.error}</p>}
      {!data && !reading.error && <p role="status">Memuat penjelasan…</p>}
      {data && (
        <>
          <p>{data.help.intro}</p>
          <ol className={styles.readingOptions}>
            {data.help.options.map((option) => (
              <li key={option.id}>
                <b>{option.title}</b>
                <span>{option.text}</span>
              </li>
            ))}
          </ol>
          <p role="note">{data.help.limit}</p>
          {data.stations.length > 0 && (
            <ul className={styles.readingStations} aria-label="Keadaan tiap stasiun sensitif">
              {data.stations.map((s) => (
                <li key={`${s.personaId}/${s.stationId}`}>
                  <Link href={`/planet/${encodeURIComponent(s.personaId)}`}>{s.label} · {s.personaName}</Link>
                  <span>{stationReadingLine(s)}</span>
                </li>
              ))}
            </ul>
          )}
          {data.stations.length === 0 && <p className={styles.helpText}>Belum ada stasiun sensitif.</p>}
        </>
      )}
    </div>
  );
}
