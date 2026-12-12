"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { titleMenu, titleStatus } from "../derive";
import { useGalaxy } from "../store";
import { ConnectionIndicator, Logo, ReducedMotionToggle, Transmissions } from "../ui";
import styles from "./title.module.css";

/** Bintang deterministik sebagai box-shadow satu elemen 1 px (tanpa canvas, tanpa three). */
function starShadows(count: number, seed: number, size: string): string {
  let s = seed;
  const rnd = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x1_0000_0000;
  };
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    const x = Math.round(rnd() * 2000);
    const y = Math.round(rnd() * 2000);
    const a = (0.35 + rnd() * 0.55).toFixed(2);
    out.push(`${x}px ${y}px 0 ${size} rgba(232,236,246,${a})`);
  }
  return out.join(",");
}

const FAR = starShadows(260, 7, "0px");
const NEAR = starShadows(90, 42, "0.6px");

/** L1 — Layar judul. Intro bisa dilewati dengan tombol apa pun / sentuhan. */
export function TitleScreen() {
  const galaxy = useGalaxy((s) => s.galaxy);
  const galaxyError = useGalaxy((s) => s.galaxyError);
  const items = useMemo(() => titleMenu(galaxy), [galaxy]);
  const status = titleStatus(galaxy);
  const [introDone, setIntroDone] = useState(false);
  const [active, setActive] = useState(0);
  const links = useRef<(HTMLAnchorElement | null)[]>([]);

  const finishIntro = useCallback(() => setIntroDone(true), []);

  // Intro selesai sendiri setelah durasi sinematik; tombol/sentuhan pertama melewatinya.
  useEffect(() => {
    if (introDone) return;
    const ms = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--motion-cinematic")) || 0;
    const t = setTimeout(finishIntro, ms + 900);
    const skip = (e: Event) => {
      if (e instanceof KeyboardEvent && (e.key === "Tab" || e.metaKey || e.ctrlKey)) return;
      if (e instanceof KeyboardEvent) e.preventDefault();
      finishIntro();
    };
    window.addEventListener("keydown", skip, { once: true });
    window.addEventListener("pointerdown", skip, { once: true });
    return () => {
      clearTimeout(t);
      window.removeEventListener("keydown", skip);
      window.removeEventListener("pointerdown", skip);
    };
  }, [introDone, finishIntro]);

  // Setelah intro, fokus ke item pertama agar ↑ ↓ Enter langsung bekerja.
  useEffect(() => {
    if (!introDone) return;
    if (document.activeElement === document.body || !document.activeElement) links.current[0]?.focus();
  }, [introDone]);

  useEffect(() => {
    if (active >= items.length) setActive(0);
  }, [active, items.length]);

  const move = (delta: number) => {
    const next = (active + delta + items.length) % items.length;
    setActive(next);
    links.current[next]?.focus();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      move(1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      move(-1);
    } else if (e.key === "Home") {
      e.preventDefault();
      move(-active);
    } else if (e.key === "End") {
      e.preventDefault();
      move(items.length - 1 - active);
    }
  };

  return (
    <main className={styles.screen} data-intro={introDone ? "done" : "playing"}>
      <div className={styles.sky} aria-hidden="true">
        <div className={`${styles.layer} ${styles.far}`}>
          <span style={{ boxShadow: FAR }} />
          <span style={{ boxShadow: FAR, top: 2000 }} />
        </div>
        <div className={`${styles.layer} ${styles.near}`}>
          <span style={{ boxShadow: NEAR }} />
          <span style={{ boxShadow: NEAR, top: 2000 }} />
        </div>
        <div className={styles.horizon} />
      </div>

      <div className={styles.center}>
        <h1 className={styles.logo}>
          <Logo size={88} />
        </h1>
        <p className={styles.status} aria-live="polite">
          {galaxyError && !galaxy ? "Claudia belum bisa dihubungi — mencoba lagi" : status}
        </p>

        <nav className={styles.menu} aria-label="Menu utama" onKeyDown={onKeyDown}>
          <ul>
            {items.map((item, i) => (
              <li key={item.key} style={{ ["--i" as string]: i }}>
                <Link
                  ref={(el) => {
                    links.current[i] = el;
                  }}
                  href={item.href}
                  className={styles.item}
                  data-gold={item.gold ? "true" : undefined}
                  data-active={i === active ? "true" : undefined}
                  onFocus={() => setActive(i)}
                  onMouseEnter={() => setActive(i)}
                  prefetch={false}
                >
                  <span className={styles.marker} aria-hidden="true" />
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </div>

      {!introDone && (
        <p className={styles.skip} aria-hidden="true">
          tekan tombol apa saja
        </p>
      )}

      <Transmissions />
      <div className={styles.corner}>
        <ConnectionIndicator />
        <ReducedMotionToggle />
      </div>
    </main>
  );
}
