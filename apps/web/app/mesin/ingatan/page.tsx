"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { api, fmtDate, useApi } from "@/lib/client";
import { ActionButton, Empty, ErrorNote, PageHeader } from "@/components/ui";
import {
  buildMemoryListPath,
  downloadMemoryExport,
  KIND_ORDER,
  type MemoryDto,
  type MemoryKind,
  type MemoryStatsDto,
  type MemoryStatus,
} from "@/game/memory";
import styles from "./ingatan.module.css";

interface PersonaOption {
  id: string;
  name: string;
}

export default function MesinIngatanPage() {
  const [persona, setPersona] = useState<string>("");
  const [kind, setKind] = useState<MemoryKind | "">("");
  const [status, setStatus] = useState<MemoryStatus | "">("");
  const [q, setQ] = useState("");
  const [includeForgotten, setIncludeForgotten] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);

  const personas = useApi<PersonaOption[]>("/personas");
  const stats = useApi<MemoryStatsDto>("/memories/stats");

  const listPath = useMemo(
    () =>
      buildMemoryListPath({
        persona: persona || undefined,
        kind: kind || undefined,
        status: status || undefined,
        q: q.trim() || undefined,
        includeForgotten: includeForgotten && !q.trim(),
        limit: 500,
      }),
    [persona, kind, status, q, includeForgotten],
  );

  const list = useApi<{ memories: MemoryDto[] }>(listPath);

  const reloadAll = async () => {
    await Promise.all([list.reload(), stats.reload()]);
  };

  const handleExport = async () => {
    setActionErr(null);
    setNotice(null);
    const filename = await downloadMemoryExport();
    setNotice(`Ekspor selesai: ${filename}`);
  };

  const handleRender = async () => {
    setActionErr(null);
    setNotice(null);
    await api("POST", "/memories/render", {});
    setNotice("Berkas shared/INGATAN.md dan ingatan.md semua persona telah dirender ulang.");
  };

  const rows = list.data?.memories ?? [];

  return (
    <div className="stack">
      <PageHeader
        title="Ingatan"
        sub="Tabel teknis tabel memories (ADR-13): cakupan, jenis, status, sumber, stempel waktu, dan catatan audit forgotten_at."
      >
        <ActionButton className="small" onClick={handleRender}>
          Render ulang ingatan.md
        </ActionButton>
        <ActionButton className="small primary" onClick={handleExport}>
          Ekspor JSON
        </ActionButton>
      </PageHeader>

      {stats.data && (
        <div className="grid g4" aria-label="Ringkasan tabel ingatan">
          <div className="card stat">
            <div className="muted small">Ingatan aktif</div>
            <div className="n">{stats.data.total.toLocaleString("id-ID")}</div>
            <div className="muted small">
              {stats.data.owner} pemilik · {stats.data.persona} persona
            </div>
          </div>
          <div className="card stat">
            <div className="muted small">Disematkan</div>
            <div className="n">{stats.data.pinned.toLocaleString("id-ID")}</div>
            <div className="muted small">Dimuat lewat @ingatan.md</div>
          </div>
          <div className="card stat">
            <div className="muted small">Usulan menunggu</div>
            <div className="n">{stats.data.usulan.toLocaleString("id-ID")}</div>
            <div className="muted small">{stats.data.jejak} jejak misi</div>
          </div>
          <div className="card stat">
            <div className="muted small">Dilupakan (audit)</div>
            <div className="n">{stats.data.forgotten.toLocaleString("id-ID")}</div>
            <div className="muted small">{stats.data.chars.toLocaleString("id-ID")} karakter aktif</div>
          </div>
        </div>
      )}

      <div className="card stack">
        <div className="grid g4">
          <div className="field">
            <label htmlFor="mesin-mem-q">Cari teks (FTS)</label>
            <input
              id="mesin-mem-q"
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Kata kunci ingatan…"
            />
          </div>
          <div className="field">
            <label htmlFor="mesin-mem-scope">Scope / Persona</label>
            <select id="mesin-mem-scope" value={persona} onChange={(e) => setPersona(e.target.value)}>
              <option value="">Semua (owner + persona)</option>
              <option value="owner">owner (Ingatan pemilik)</option>
              {personas.data?.map((p) => (
                <option key={p.id} value={p.id}>
                  persona: {p.id} ({p.name})
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="mesin-mem-kind">Kind</label>
            <select
              id="mesin-mem-kind"
              value={kind}
              onChange={(e) => setKind(e.target.value as MemoryKind | "")}
            >
              <option value="">Semua jenis</option>
              {KIND_ORDER.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="mesin-mem-status">Status</label>
            <select
              id="mesin-mem-status"
              value={status}
              onChange={(e) => setStatus(e.target.value as MemoryStatus | "")}
            >
              <option value="">Semua status</option>
              <option value="aktif">aktif</option>
              <option value="usulan">usulan</option>
            </select>
          </div>
        </div>

        <div className={styles.filterFooter}>
          <label
            htmlFor="mesin-mem-forgotten"
            className={styles.checkLabel}
            data-disabled={Boolean(q.trim())}
          >
            <input
              id="mesin-mem-forgotten"
              type="checkbox"
              checked={includeForgotten && !q.trim()}
              disabled={Boolean(q.trim())}
              onChange={(e) => setIncludeForgotten(e.target.checked)}
            />
            <span>
              Sertakan baris audit yang sudah dilupakan (<code>forgotten_at</code>)
              {q.trim() ? " — nonaktif saat pencarian FTS" : ""}
            </span>
          </label>
          <span className="muted small mono">{rows.length} baris</span>
        </div>
      </div>

      {notice && <div className="notice ok">{notice}</div>}
      <ErrorNote error={actionErr ?? list.error ?? stats.error} />

      {!list.loading && rows.length === 0 ? (
        <Empty>Tidak ada baris ingatan yang cocok dengan filter saat ini.</Empty>
      ) : (
        <>
          {/* Tabel desktop ringkas: seluruh 9 kolom muat tanpa terpotong di 1440×900 */}
          <div className={`card ${styles.tableCard}`}>
            <table className={styles.techTable}>
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Scope / Persona</th>
                  <th>Kind</th>
                  <th>Status</th>
                  <th>Teks</th>
                  <th>Source</th>
                  <th>Created / Updated</th>
                  <th>Forgotten at</th>
                  <th>Aksi</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((m) => {
                  const forgotten = Boolean(m.forgotten_at);
                  return (
                    <tr key={m.id} className={forgotten ? styles.rowForgotten : undefined}>
                      <td className="mono">#{m.id}</td>
                      <td className="mono">
                        <div>{m.scope}</div>
                        <div className={styles.timeMuted}>{m.persona_id ?? "—"}</div>
                      </td>
                      <td className="mono">{m.kind}</td>
                      <td>
                        <div className={styles.statusStack}>
                          {forgotten ? (
                            <span className="badge">dilupakan</span>
                          ) : (
                            <>
                              <span className={`badge ${m.status === "usulan" ? "warn" : "ok"}`}>
                                {m.status}
                              </span>
                              {m.pinned && <span className="badge info">pinned</span>}
                            </>
                          )}
                        </div>
                      </td>
                      <td className={styles.textCell}>
                        {forgotten ? (
                          <span className={styles.forgottenText}>(isi dihapus permanen)</span>
                        ) : (
                          m.text
                        )}
                      </td>
                      <td className="mono">
                        <div>{m.source}</div>
                        {m.job_id && <div className={styles.timeMuted}>{m.job_id}</div>}
                        {m.run_id && (
                          <div>
                            <Link href={`/mesin/aktivitas/${m.run_id}`}>run #{m.run_id}</Link>
                          </div>
                        )}
                      </td>
                      <td className={styles.timeCell}>
                        <div>{fmtDate(m.created_at)}</div>
                        {m.updated_at !== m.created_at && (
                          <div className={styles.timeMuted}>{fmtDate(m.updated_at)}</div>
                        )}
                      </td>
                      <td className={styles.timeCell}>
                        {m.forgotten_at ? fmtDate(m.forgotten_at) : "—"}
                      </td>
                      <td>
                        {forgotten ? (
                          <span className={styles.timeMuted}>—</span>
                        ) : (
                          <div className={styles.actionStack}>
                            {m.status === "usulan" ? (
                              <ActionButton
                                className="small primary"
                                onClick={async () => {
                                  await api("PATCH", `/memories/${m.id}`, { status: "aktif" });
                                  await reloadAll();
                                }}
                              >
                                Setujui
                              </ActionButton>
                            ) : (
                              <ActionButton
                                className="small"
                                onClick={async () => {
                                  await api("PATCH", `/memories/${m.id}`, { pinned: !m.pinned });
                                  await reloadAll();
                                }}
                              >
                                {m.pinned ? "Lepas" : "Pin"}
                              </ActionButton>
                            )}
                            <ActionButton
                              className="small danger"
                              confirm={`Lupakan permanen ingatan #${m.id}? Teks akan dikosongkan dan tidak bisa dikembalikan.`}
                              onClick={async () => {
                                await api("DELETE", `/memories/${m.id}`, {});
                                await reloadAll();
                              }}
                            >
                              Lupakan
                            </ActionButton>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Tampilan kartu teknis untuk layar HP (≤ 820px) agar seluruh kolom terbaca tanpa terpotong */}
          <div className={styles.mobileCards} aria-label="Daftar teknis ingatan">
            {rows.map((m) => {
              const forgotten = Boolean(m.forgotten_at);
              return (
                <article key={m.id} className={styles.mobileRow} data-forgotten={forgotten}>
                  <div className={styles.mobileHead}>
                    <span className="mono">
                      #{m.id} · {m.scope}
                      {m.persona_id ? ` / ${m.persona_id}` : ""}
                    </span>
                    <div className="row" style={{ gap: 6 }}>
                      {forgotten ? (
                        <span className="badge">dilupakan</span>
                      ) : (
                        <>
                          <span className={`badge ${m.status === "usulan" ? "warn" : "ok"}`}>
                            {m.status}
                          </span>
                          {m.pinned && <span className="badge info">pinned</span>}
                        </>
                      )}
                    </div>
                  </div>

                  <p className={styles.mobileText}>
                    {forgotten ? (
                      <span className={styles.forgottenText}>(isi dihapus permanen)</span>
                    ) : (
                      m.text
                    )}
                  </p>

                  <dl className={styles.mobileMetaGrid}>
                    <div className={styles.mobileMetaItem}>
                      <dt>Kind</dt>
                      <dd>{m.kind}</dd>
                    </div>
                    <div className={styles.mobileMetaItem}>
                      <dt>Source</dt>
                      <dd>
                        {m.source}
                        {m.run_id ? (
                          <>
                            {" · "}
                            <Link href={`/mesin/aktivitas/${m.run_id}`}>run #{m.run_id}</Link>
                          </>
                        ) : null}
                      </dd>
                    </div>
                    <div className={styles.mobileMetaItem}>
                      <dt>Created / Updated</dt>
                      <dd>{fmtDate(m.updated_at)}</dd>
                    </div>
                    <div className={styles.mobileMetaItem}>
                      <dt>Forgotten at</dt>
                      <dd>{m.forgotten_at ? fmtDate(m.forgotten_at) : "—"}</dd>
                    </div>
                  </dl>

                  {!forgotten && (
                    <div className={styles.mobileActions}>
                      {m.status === "usulan" ? (
                        <ActionButton
                          className="small primary"
                          onClick={async () => {
                            await api("PATCH", `/memories/${m.id}`, { status: "aktif" });
                            await reloadAll();
                          }}
                        >
                          Setujui
                        </ActionButton>
                      ) : (
                        <ActionButton
                          className="small"
                          onClick={async () => {
                            await api("PATCH", `/memories/${m.id}`, { pinned: !m.pinned });
                            await reloadAll();
                          }}
                        >
                          {m.pinned ? "Lepas pin" : "Pin"}
                        </ActionButton>
                      )}
                      <ActionButton
                        className="small danger"
                        confirm={`Lupakan permanen ingatan #${m.id}? Teks akan dikosongkan dan tidak bisa dikembalikan.`}
                        onClick={async () => {
                          await api("DELETE", `/memories/${m.id}`, {});
                          await reloadAll();
                        }}
                      >
                        Lupakan
                      </ActionButton>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
