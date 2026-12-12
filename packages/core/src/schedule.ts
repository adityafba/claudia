import { Cron } from "croner";
import type { WorkingHours } from "./persona/schema.js";

const DAY_WORDS: Record<string, number> = {
  minggu: 0, ahad: 0, sun: 0, sunday: 0,
  senin: 1, mon: 1, monday: 1,
  selasa: 2, tue: 2, tuesday: 2,
  rabu: 3, wed: 3, wednesday: 3,
  kamis: 4, thu: 4, thursday: 4,
  jumat: 5, "jum'at": 5, fri: 5, friday: 5,
  sabtu: 6, sat: 6, saturday: 6,
};

const DAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;

/**
 * Ubah jadwal ramah manusia (Bahasa Indonesia) menjadi ekspresi cron 5 kolom.
 * Contoh: "Senin 07:00", "Senin, Kamis 16:00", "Senin-Jumat 07:30", "setiap hari 21:00",
 * "hari kerja 06:00", "setiap jam", "setiap 2 jam", "setiap 30 menit", "tanggal 1 08:00".
 * Ekspresi cron 5 kolom diteruskan apa adanya (setelah divalidasi).
 */
export function toCron(input: string): string {
  const raw = input.trim();
  const s = raw.toLowerCase().replace(/\s+/g, " ").replace(/\bpukul\b|\bjam\b(?=\s*\d)/g, "").trim();

  if (/^[\d*/,\-]+( [\d*/,\-a-z]+){4}$/i.test(raw)) return validateCron(raw);

  let m = s.match(/^(setiap|tiap) (\d+) menit$/);
  if (m) return validateCron(`*/${clampInt(m[2]!, 1, 59)} * * * *`);
  if (/^(setiap|tiap) jam$/.test(s)) return validateCron("0 * * * *");
  m = s.match(/^(setiap|tiap) (\d+) jam$/);
  if (m) return validateCron(`0 */${clampInt(m[2]!, 1, 23)} * * *`);

  const time = s.match(/(\d{1,2})[:.](\d{2})\s*$/);
  if (!time) throw new Error(`Jadwal "${raw}" tidak dikenali: sertakan jam, mis. "Senin 07:00".`);
  const hh = clampInt(time[1]!, 0, 23);
  const mm = clampInt(time[2]!, 0, 59);
  const head = s.slice(0, time.index).trim().replace(/,$/, "").trim();

  if (head === "" || /^(setiap|tiap) hari$/.test(head) || head === "harian") return validateCron(`${mm} ${hh} * * *`);
  if (/^(hari kerja|setiap hari kerja|tiap hari kerja)$/.test(head)) return validateCron(`${mm} ${hh} * * 1-5`);
  if (/^(akhir pekan|weekend)$/.test(head)) return validateCron(`${mm} ${hh} * * 0,6`);

  m = head.match(/^(setiap |tiap )?tanggal (\d{1,2})$/);
  if (m) return validateCron(`${mm} ${hh} ${clampInt(m[2]!, 1, 31)} * *`);

  const daysPart = head.replace(/^(setiap|tiap) /, "");
  const range = daysPart.match(/^([a-z']+)\s*(?:-|sampai|s\/d)\s*([a-z']+)$/);
  if (range) {
    const a = dayNum(range[1]!);
    const b = dayNum(range[2]!);
    return validateCron(`${mm} ${hh} * * ${a}-${b}`);
  }
  const list = daysPart.split(/\s*(?:,|dan|&)\s*/).filter(Boolean).map(dayNum);
  if (list.length) return validateCron(`${mm} ${hh} * * ${[...new Set(list)].sort().join(",")}`);

  throw new Error(`Jadwal "${raw}" tidak dikenali.`);
}

function dayNum(w: string): number {
  const n = DAY_WORDS[w.trim()];
  if (n === undefined) throw new Error(`Nama hari "${w}" tidak dikenali.`);
  return n;
}

function clampInt(v: string, min: number, max: number): number {
  const n = Number.parseInt(v, 10);
  if (!Number.isFinite(n) || n < min || n > max) throw new Error(`Angka ${v} di luar rentang ${min}–${max}.`);
  return n;
}

export function validateCron(expr: string): string {
  try {
    new Cron(expr, { paused: true });
  } catch (e) {
    throw new Error(`Ekspresi cron "${expr}" tidak valid: ${(e as Error).message}`);
  }
  return expr;
}

/** Waktu jadwal berikutnya setelah `from`. */
export function nextRun(cron: string, tz: string, from = new Date()): Date | null {
  return new Cron(cron, { timezone: tz, paused: true }).nextRun(from);
}

/**
 * Waktu jadwal TERAKHIR yang seharusnya terjadi dalam jendela (from, to].
 * Dipakai untuk catch-up setelah Mac mati.
 */
export function lastDueInWindow(cron: string, tz: string, from: Date, to: Date): Date | null {
  const c = new Cron(cron, { timezone: tz, paused: true });
  let cursor: Date | null = c.nextRun(from);
  let last: Date | null = null;
  let guard = 0;
  while (cursor && cursor <= to && guard < 10_000) {
    last = cursor;
    cursor = c.nextRun(cursor);
    guard++;
  }
  return last;
}

/* ---------------- jam kerja ---------------- */

interface LocalParts {
  day: number;
  minutes: number;
}

function localParts(d: Date, tz: string): LocalParts {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const parts = Object.fromEntries(fmt.formatToParts(d).map((p) => [p.type, p.value]));
  const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.weekday ?? "Mon");
  return { day, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

function hm(s: string): number {
  const [h, m] = s.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

export function isWithinWorkingHours(d: Date, wh: WorkingHours, tz: string): boolean {
  const { day, minutes } = localParts(d, tz);
  const key = DAY_KEYS[day]!;
  if (!(wh.days as readonly string[]).includes(key)) return false;
  return minutes >= hm(wh.start) && minutes < hm(wh.end);
}

/** Awal jam kerja berikutnya (dicari per menit-blok 15 menit, maksimum 8 hari). */
export function nextWorkingStart(d: Date, wh: WorkingHours, tz: string): Date {
  if (isWithinWorkingHours(d, wh, tz)) return d;
  const step = 15 * 60_000;
  let t = new Date(Math.ceil(d.getTime() / step) * step);
  for (let i = 0; i < 8 * 96; i++) {
    if (isWithinWorkingHours(t, wh, tz)) return t;
    t = new Date(t.getTime() + step);
  }
  return d;
}

/** Deskripsi jadwal yang bisa dibaca (dipakai di UI). */
export function describeCron(cron: string): string {
  const parts = cron.split(" ");
  if (parts.length !== 5) return cron;
  const [mi, h, dom, , dow] = parts;
  const names = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
  const time = /^\d+$/.test(h!) && /^\d+$/.test(mi!) ? `${h!.padStart(2, "0")}:${mi!.padStart(2, "0")}` : null;
  if (!time) return cron;
  if (dom !== "*") return `Tanggal ${dom} pukul ${time}`;
  if (dow === "*") return `Setiap hari pukul ${time}`;
  if (dow === "1-5") return `Hari kerja pukul ${time}`;
  const r = dow!.match(/^(\d)-(\d)$/);
  if (r) return `${names[Number(r[1])]}–${names[Number(r[2])]} pukul ${time}`;
  const days = dow!.split(",").map((x) => names[Number(x)] ?? x);
  return `${days.join(", ")} pukul ${time}`;
}
