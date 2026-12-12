"use client";
/**
 * Klien stream giliran wawancara: POST /api/d/interviews/:id/message?stream=1 → text/event-stream
 * (start, delta, reset, done, error). Token API tetap di server (proxy).
 */

export interface SseEvent {
  event: string;
  data: string;
}

/** Pecah buffer SSE menjadi event utuh; sisa yang belum lengkap dikembalikan. */
export function parseSseBuffer(buffer: string): { events: SseEvent[]; rest: string } {
  const normalized = buffer.replace(/\r\n/g, "\n");
  const parts = normalized.split("\n\n");
  const rest = parts.pop() ?? "";
  const events: SseEvent[] = [];
  for (const part of parts) {
    if (!part.trim()) continue;
    let event = "message";
    const data: string[] = [];
    for (const line of part.split("\n")) {
      if (line.startsWith(":")) continue;
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
    }
    events.push({ event, data: data.join("\n") });
  }
  return { events, rest };
}

/** Terapkan satu event teks ke isi gelembung yang sedang mengalir. */
export function applyTextEvent(current: string, event: string, text: string): string {
  if (event === "delta") return current + text;
  if (event === "reset") return text;
  return current;
}

export interface TurnBody {
  text: string;
  skip?: boolean;
  editLast?: boolean;
}

export interface StreamHandlers<T> {
  onText: (fullText: string) => void;
  onDone: (result: T) => void;
}

export async function streamInterviewTurn<T>(interviewId: string, body: TurnBody, handlers: StreamHandlers<T>, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`/api/d/interviews/${encodeURIComponent(interviewId)}/message?stream=1`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (res.status === 401) {
    window.location.href = "/login";
    throw new Error("Sesi habis.");
  }
  if (!res.ok || !res.body || !(res.headers.get("content-type") ?? "").includes("text/event-stream")) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error ?? `HTTP ${res.status}`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let text = "";
  let result: T | null = null;
  let failure: string | null = null;
  for (;;) {
    const { value, done } = await reader.read();
    if (value) buffer += decoder.decode(value, { stream: true });
    const parsed = parseSseBuffer(done ? `${buffer}\n\n` : buffer);
    buffer = parsed.rest;
    for (const ev of parsed.events) {
      let data: Record<string, unknown> = {};
      try {
        data = JSON.parse(ev.data || "{}") as Record<string, unknown>;
      } catch {
        continue;
      }
      if (ev.event === "delta" || ev.event === "reset") {
        text = applyTextEvent(text, ev.event, String(data.text ?? ""));
        handlers.onText(text);
      } else if (ev.event === "done") {
        result = data as T;
        handlers.onDone(result);
      } else if (ev.event === "error") {
        failure = String(data.error ?? "Claudia belum sempat menjawab.");
      }
    }
    if (done) break;
  }
  if (failure) throw new Error(failure);
  if (result === null) throw new Error("Sambungan terputus sebelum Claudia selesai menjawab. Muat ulang untuk melihat jawabannya.");
  return result;
}
