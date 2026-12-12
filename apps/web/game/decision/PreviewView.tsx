"use client";
import type { PreviewModel, TableModel, TextModel, Opinion } from "./helpers";
import styles from "./decision.module.css";

function Table({ model, label }: { model: TableModel; label: string }) {
  return (
    <div className={styles.scrollBox} role="region" aria-label={label} tabIndex={0}>
      <table className={styles.table}>
        <caption className={styles.caption}>
          {model.rows.length} baris · {model.columns.length} kolom
        </caption>
        <thead>
          <tr>
            <th scope="col" className={styles.rowNo}>
              <span className={styles.srOnly}>Nomor baris</span>
              <span aria-hidden="true">#</span>
            </th>
            {model.columns.map((c, i) => (
              <th key={i} scope="col">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {model.rows.map((r, ri) => (
            <tr key={ri}>
              <th scope="row" className={styles.rowNo}>
                {ri + 1}
              </th>
              {r.map((v, ci) => (
                <td key={ci}>{v}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Pre({ model, label }: { model: TextModel; label: string }) {
  return (
    <div className={styles.scrollBox} role="region" aria-label={label} tabIndex={0}>
      <pre className={styles.pre}>{model.text}</pre>
    </div>
  );
}

/** Pratinjau data penuh: tabel (JSON/markdown) dengan header lengket dan gulir dua arah, atau teks monospace. Tidak pernah dipotong. */
export function PreviewView({ model }: { model: PreviewModel }) {
  if (model.kind === "empty") return null;
  if (model.kind === "table") {
    return <Table model={model} label={model.source === "json" ? "Pratinjau data (tabel)" : "Pratinjau data (tabel dari teks)"} />;
  }
  if (model.kind === "text") return <Pre model={model} label="Pratinjau data (teks)" />;
  return (
    <div className={styles.mixed}>
      {model.blocks.map((b, i) =>
        b.kind === "table" ? (
          <Table key={i} model={b} label={`Pratinjau data, tabel ${i + 1}`} />
        ) : (
          <p key={i} className={styles.mixedText}>
            {b.text}
          </p>
        ),
      )}
    </div>
  );
}

const VERDICT_TONE: Record<NonNullable<Opinion["verdict"]>, string> = {
  SETUJU: "ok",
  RAGU: "warn",
  "TIDAK SETUJU": "bad",
};

/** Pendapat add-on (pendapat kedua / dewan keputusan). Bagian ini tidak dipasang bila tidak ada pendapat. */
export function Opinions({ items }: { items: Opinion[] }) {
  if (items.length === 0) return null;
  return (
    <section className={styles.section} aria-labelledby="keputusan-pendapat">
      <h2 id="keputusan-pendapat" className={styles.sectionTitle}>
        Pendapat tambahan
      </h2>
      <ul className={styles.opinions}>
        {items.map((o, i) => (
          <li key={i} className={styles.opinion}>
            <div className={styles.opinionHead}>
              <strong>{o.source}</strong>
              {o.provider ? <span className={styles.muted}>({o.provider})</span> : null}
              {o.verdict ? (
                <span className={styles.verdict} data-tone={VERDICT_TONE[o.verdict]}>
                  {o.verdict === "SETUJU" ? "Setuju" : o.verdict === "RAGU" ? "Ragu" : "Tidak setuju"}
                </span>
              ) : null}
            </div>
            <p className={styles.opinionText}>{o.text}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
