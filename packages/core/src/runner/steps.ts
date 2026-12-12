import type { StepKind } from "../events.js";

export interface RunStep {
  kind: StepKind;
  text: string;
}

/**
 * Ubah satu baris/pesan stream-json Claude Code (atau catatan `claudia` di log run)
 * menjadi langkah yang bisa dibaca pemilik.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function stepsFromStreamEvent(ev: any): RunStep[] {
  const out: RunStep[] = [];
  if (!ev || typeof ev !== "object") return out;
  if (ev.type === "assistant") {
    for (const c of ev.message?.content ?? []) {
      if (c.type === "text" && c.text) out.push({ kind: "teks", text: c.text });
      if (c.type === "tool_use") out.push({ kind: "tool", text: `${c.name} ${JSON.stringify(c.input).slice(0, 400)}` });
    }
  } else if (ev.type === "user") {
    for (const c of ev.message?.content ?? []) {
      if (c.type === "tool_result") {
        const t = typeof c.content === "string" ? c.content : JSON.stringify(c.content);
        out.push({ kind: c.is_error ? "error" : "hasil", text: String(t).slice(0, 600) });
      }
    }
  } else if (ev.claudia) {
    out.push({ kind: "sistem", text: `${ev.claudia}${ev.outcome ? `: ${ev.outcome}` : ""}${ev.error ? ` — ${ev.error}` : ""}` });
  }
  return out;
}

/** Baca semua langkah dari isi file log jsonl run (baris rusak dilewati). */
export function stepsFromLog(content: string): RunStep[] {
  const steps: RunStep[] = [];
  for (const l of content.split("\n")) {
    if (!l.trim()) continue;
    try {
      steps.push(...stepsFromStreamEvent(JSON.parse(l)));
    } catch {
      /* baris rusak dilewati */
    }
  }
  return steps;
}
