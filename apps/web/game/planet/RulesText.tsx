import React from "react";
import { markdownLite } from "./helpers";

/** Render hanya elemen yang dikenal. Semua isi diperlakukan sebagai teks oleh React. */
export function RulesText({ source }: { source: string }) {
  return <>{markdownLite(source).map((block, i) => block.kind === "heading"
    ? <h3 key={i}>{block.lines[0]}</h3>
    : block.kind === "list" ? <ul key={i}>{block.lines.map((line, n) => <li key={n}>{line}</li>)}</ul>
      : <p key={i}>{block.lines.join(" ")}</p>)}</>;
}
