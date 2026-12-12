import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { computeLayout } from "../layout";
import { MAX_LABELS, MOBILE_STATION_RADIUS, SCENE_COLORS, STARFIELD_COUNT } from "./colors";
import { beaconPosition, bezierPath, bezierPoint, fitDistance, fitLayout, pulse, stationLabelBudget } from "./math";
import { mockGalaxy } from "./mock";

const tokens = JSON.parse(readFileSync(resolve(__dirname, "../../../../docs/design-tokens.json"), "utf8"));

describe("warna scene = design tokens", () => {
  it("cocok dengan docs/design-tokens.json", () => {
    const c = tokens.color;
    expect(SCENE_COLORS).toEqual({
      space0: c.space["0"],
      space3: c.space["3"],
      textPrimary: c.text.primary,
      textSecondary: c.text.secondary,
      textMuted: c.text.muted,
      star: c.star,
      gold500: c.gold["500"],
      gold300: c.gold["300"],
      teal500: c.teal["500"],
      teal300: c.teal["300"],
      bad: c.status.bad,
    });
    expect(STARFIELD_COUNT).toEqual({ desktop: 4000, mobile: 1200 });
    expect(MAX_LABELS).toBe(30);
  });
});

describe("math", () => {
  it("bezier: ujung tepat dan jalur parsial", () => {
    const a = [0, 0, 0] as const;
    const c = [5, 4, 0] as const;
    const b = [10, 0, 0] as const;
    expect(bezierPoint(a, c, b, 0)).toEqual([0, 0, 0]);
    expect(bezierPoint(a, c, b, 1)).toEqual([10, 0, 0]);
    expect(bezierPoint(a, c, b, 0.5)).toEqual([5, 2, 0]);
    const half = bezierPath(a, c, b, 0.5, 20);
    expect(half[0]).toEqual([0, 0, 0]);
    expect(half.at(-1)).toEqual([5, 2, 0]);
    expect(bezierPath(a, c, b, 0, 20).length).toBeGreaterThanOrEqual(2);
  });

  it("beacon menuju pusat lalu diam; denyut 0..1", () => {
    const b = { from: [10, 0, 0] as const, to: [2, 0, 0] as const, progress: 0 };
    expect(beaconPosition(b, 0)).toEqual([10, 0, 0]);
    expect(beaconPosition(b, 900)).toEqual([6, 0, 0]);
    expect(beaconPosition(b, 99_999)).toEqual([2, 0, 0]);
    expect(pulse(0)).toBe(0);
    expect(pulse(900)).toBeCloseTo(1);
  });

  it("jatah label ≤ 30", () => {
    expect(stationLabelBudget(6, 1, 40)).toBe(22);
    expect(stationLabelBudget(6, 1, 3)).toBe(3);
    expect(1 + 6 + 1 + stationLabelBudget(6, 1, 100)).toBeLessThanOrEqual(MAX_LABELS);
  });

  it("fitDistance: layar sempit butuh kamera lebih jauh", () => {
    expect(fitDistance(10, 45, 0.46)).toBeGreaterThan(fitDistance(10, 45, 1.6));
  });

  it("fitLayout: HP memadatkan lingkar stasiun dengan sudut tetap; desktop tidak berubah", () => {
    const g = mockGalaxy(Date.parse("2026-12-11T06:00:00Z"));
    const desk = computeLayout(g, { now: Date.parse(g.now) });
    expect(fitLayout(desk)).toBe(desk);
    const phone = fitLayout(computeLayout(g, { now: Date.parse(g.now), mobile: true }));
    for (const s of phone.stations) {
      expect(Math.hypot(s.position[0], s.position[2])).toBeCloseTo(MOBILE_STATION_RADIUS);
    }
    const c = phone.comets.find((x) => x.targetStationId)!;
    const st = phone.stations.find((s) => s.id === c.targetStationId)!;
    expect(c.to[0]).toBeCloseTo(st.position[0]);
    expect(c.to[2]).toBeCloseTo(st.position[2]);
  });
});
