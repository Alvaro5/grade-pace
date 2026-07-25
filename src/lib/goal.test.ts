import { describe, it, expect } from "vitest";
import { computeSplits, gradients, cumulativeDistances } from "./pacing";
import {
  courseFloorSec,
  estimateFlatPace,
  fadeAverageFactor,
  parseDuration,
  parseRaceTime,
  riegelTimeSec,
  solveFlatPace,
  type CourseModel,
} from "./goal";

// A synthetic course: 10 km of flat, then 2 km of 20% wall (above any sane
// hike gate), then 3 km of gentle descent. Built the same way the app does.
function buildCourse(overrides: Partial<CourseModel> = {}): CourseModel {
  const pts: { lat: number; lon: number; ele: number }[] = [];
  let ele = 100;
  for (let m = 0; m <= 15000; m += 10) {
    if (m > 10000 && m <= 12000) ele += 2; // 20% grade
    else if (m > 12000) ele -= 1; // -10% grade
    pts.push({ lat: 45 + m / 1_000_000, lon: 6, ele });
  }
  const dists = pts.map((_, i) => i * 10);
  return {
    dists,
    grades: gradients(pts, dists),
    vam: 750,
    transitionGrade: 0.18,
    terrainFactor: 1,
    bucketMeters: 1000,
    fadeRatePerHour: 0,
    ...overrides,
  };
}

// Flat-only course for the exact-arithmetic checks.
function flatCourse(km = 10): CourseModel {
  const n = km * 100;
  const pts = Array.from({ length: n + 1 }, (_, i) => ({
    lat: 45,
    lon: 6 + i / 1_000_000,
    ele: 50,
  }));
  const dists = pts.map((_, i) => i * 10);
  return {
    dists,
    grades: gradients(pts, dists),
    vam: 750,
    transitionGrade: 0.18,
    terrainFactor: 1,
    bucketMeters: 1000,
    fadeRatePerHour: 0,
  };
}

const finishOf = (c: CourseModel, pace: number) => {
  const s = computeSplits(
    c.dists,
    c.grades,
    pace,
    c.vam,
    c.transitionGrade,
    c.terrainFactor,
    c.bucketMeters,
    c.fadeRatePerHour,
  );
  return s[s.length - 1].elapsedSec;
};

describe("solveFlatPace", () => {
  it("recovers the pace that produced a known finish (round trip)", () => {
    const c = buildCourse();
    const known = finishOf(c, 330); // 5:30/km
    const sol = solveFlatPace(c, known);
    expect(sol.kind).toBe("ok");
    if (sol.kind !== "ok") return;
    expect(sol.flatPaceSecPerKm).toBeCloseTo(330, 2);
    expect(sol.movingSec).toBeCloseTo(known, 2);
  });

  it("is exact on a flat course, where the answer is plain arithmetic", () => {
    // 10 km flat at terrain 1.0: a 50 minute target is exactly 5:00/km.
    const sol = solveFlatPace(flatCourse(10), 50 * 60);
    expect(sol.kind).toBe("ok");
    if (sol.kind !== "ok") return;
    expect(sol.flatPaceSecPerKm).toBeCloseTo(300, 4);
  });

  it("honours the terrain factor", () => {
    const sol = solveFlatPace(
      { ...flatCourse(10), terrainFactor: 1.25 },
      50 * 60,
    );
    expect(sol.kind).toBe("ok");
    if (sol.kind !== "ok") return;
    expect(sol.flatPaceSecPerKm).toBeCloseTo(240, 3); // 300 / 1.25
  });

  it("reports impossible targets with the floor the climbs impose", () => {
    const c = buildCourse();
    const floor = courseFloorSec(c);
    expect(floor).toBeGreaterThan(0);
    const sol = solveFlatPace(c, floor * 0.5);
    expect(sol.kind).toBe("impossible");
    if (sol.kind !== "impossible") return;
    expect(sol.floorSec).toBeCloseTo(floor, 5);
  });

  it("has a floor made of hiking time, not zero", () => {
    // The 2 km wall climbs 400 m; at VAM 750 that is 32 minutes no matter how
    // fast the flat pace is. The floor must be at least that.
    const floor = courseFloorSec(buildCourse());
    expect(floor).toBeGreaterThan(30 * 60);
  });

  it("reports a target slower than the search range as too-slow", () => {
    const sol = solveFlatPace(flatCourse(10), 40 * 3600);
    expect(sol.kind).toBe("too-slow");
  });

  it("returns impossible on a degenerate course or target", () => {
    expect(
      solveFlatPace({ ...flatCourse(10), dists: [0] }, 3600).kind,
    ).toBe("impossible");
    expect(solveFlatPace(flatCourse(10), 0).kind).toBe("impossible");
  });

  it("solves with fade on, and the solved plan really lands on the target", () => {
    const c = buildCourse({ fadeRatePerHour: 0.02 });
    const target = 5.5 * 3600;
    const sol = solveFlatPace(c, target);
    expect(sol.kind).toBe("ok");
    if (sol.kind !== "ok") return;
    // Re-run the FORWARD model at the solved pace: it must reproduce the goal.
    expect(finishOf(c, sol.flatPaceSecPerKm)).toBeCloseTo(target, 1);
  });

  it("is monotone: a slower goal needs a slower pace", () => {
    const c = buildCourse();
    const fast = solveFlatPace(c, 2 * 3600);
    const slow = solveFlatPace(c, 3 * 3600);
    expect(fast.kind).toBe("ok");
    expect(slow.kind).toBe("ok");
    if (fast.kind !== "ok" || slow.kind !== "ok") return;
    expect(slow.flatPaceSecPerKm).toBeGreaterThan(fast.flatPaceSecPerKm);
  });
});

describe("parseDuration", () => {
  it("accepts H:MM and H:MM:SS", () => {
    expect(parseDuration("7:30")).toBe(7 * 3600 + 30 * 60);
    expect(parseDuration("7:30:45")).toBe(7 * 3600 + 30 * 60 + 45);
    expect(parseDuration(" 12:05 ")).toBe(12 * 3600 + 5 * 60);
    expect(parseDuration("100:00")).toBe(100 * 3600);
  });
  it("rejects nonsense instead of guessing", () => {
    expect(parseDuration("")).toBeNull();
    expect(parseDuration("7")).toBeNull();
    expect(parseDuration("7:60")).toBeNull();
    expect(parseDuration("7:30:70")).toBeNull();
    expect(parseDuration("abc")).toBeNull();
  });
});

describe("parseRaceTime", () => {
  it("reads two components as MINUTES and seconds, unlike parseDuration", () => {
    // The distinction that matters: a 10 km in "45:00" is 45 minutes. Reading
    // it as 45 hours projects a nonsense flat pace that still looks like a
    // number, which is the worst kind of bug this app can ship.
    expect(parseRaceTime("45:00")).toBe(45 * 60);
    expect(parseDuration("45:00")).toBe(45 * 3600);
    expect(parseRaceTime("18:30")).toBe(18 * 60 + 30);
  });
  it("reads three components as H:MM:SS", () => {
    expect(parseRaceTime("1:32:10")).toBe(3600 + 32 * 60 + 10);
    expect(parseRaceTime("3:05:00")).toBe(3 * 3600 + 5 * 60);
  });
  it("rejects nonsense", () => {
    expect(parseRaceTime("")).toBeNull();
    expect(parseRaceTime("45")).toBeNull();
    expect(parseRaceTime("45:60")).toBeNull();
    expect(parseRaceTime("abc")).toBeNull();
  });
  it("turns a real 10 km result into a sane ultra flat pace", () => {
    const est = estimateFlatPace(10, parseRaceTime("45:00")!, 70, 0.02)!;
    // Sanity, not precision: somewhere in the 5-6 min/km range, never 69.
    expect(est.paceSecPerKm).toBeGreaterThan(300);
    expect(est.paceSecPerKm).toBeLessThan(400);
  });
});

describe("riegelTimeSec", () => {
  it("reproduces the textbook 10 km → marathon projection", () => {
    // Riegel: 40:00 for 10 km → 42.195 km in 40 × 4.2195^1.06 ≈ 3:05:5x.
    const t = riegelTimeSec(10, 40 * 60, 42.195)!;
    expect(t / 3600).toBeGreaterThan(3.05);
    expect(t / 3600).toBeLessThan(3.15);
  });

  it("is the identity at the reference distance", () => {
    expect(riegelTimeSec(10, 2400, 10)).toBeCloseTo(2400, 6);
  });

  it("steepens past the marathon", () => {
    // Projecting 42.195 → 70 km must cost MORE than the road exponent alone.
    const road = riegelTimeSec(42.195, 3 * 3600, 70)!;
    const flatExponent = 3 * 3600 * Math.pow(70 / 42.195, 1.06);
    expect(road).toBeGreaterThan(flatExponent);
  });

  it("rejects impossible inputs", () => {
    expect(riegelTimeSec(0, 3600, 10)).toBeNull();
    expect(riegelTimeSec(10, 0, 10)).toBeNull();
    expect(riegelTimeSec(10, 3600, -1)).toBeNull();
  });
});

describe("fadeAverageFactor", () => {
  it("is 1 before the onset and with fade off", () => {
    expect(fadeAverageFactor(3 * 3600, 0.02)).toBe(1);
    expect(fadeAverageFactor(8 * 3600, 0)).toBe(1);
  });
  it("matches a numeric integration of the engine's ramp", () => {
    const rate = 0.02;
    const onset = 4 * 3600;
    const T = 9 * 3600;
    let sum = 0;
    const steps = 200_000;
    for (let i = 0; i < steps; i++) {
      const t = ((i + 0.5) / steps) * T;
      sum += 1 + rate * Math.max(0, (t - onset) / 3600);
    }
    expect(fadeAverageFactor(T, rate, onset)).toBeCloseTo(sum / steps, 5);
  });
});

describe("estimateFlatPace", () => {
  it("turns a 45 minute 10 km into a plausible 70 km flat pace", () => {
    const est = estimateFlatPace(10, 45 * 60, 70)!;
    // Road-equivalent 70 km for a 45:00 10 km runner sits around 6 hours,
    // i.e. a flat pace in the 5-6 min/km range. Sanity, not false precision.
    expect(est.paceSecPerKm).toBeGreaterThan(280);
    expect(est.paceSecPerKm).toBeLessThan(400);
    expect(est.roadTimeSec / 3600).toBeGreaterThan(5);
    expect(est.roadTimeSec / 3600).toBeLessThan(7.5);
  });

  it("divides out the fade the engine will add back", () => {
    const plain = estimateFlatPace(10, 45 * 60, 70, 0)!;
    const faded = estimateFlatPace(10, 45 * 60, 70, 0.02)!;
    expect(faded.paceSecPerKm).toBeLessThan(plain.paceSecPerKm);
    // The correction is small: this is a nudge, not a second model.
    expect(plain.paceSecPerKm - faded.paceSecPerKm).toBeLessThan(15);
  });

  it("is faster for a faster reference runner", () => {
    const quick = estimateFlatPace(10, 35 * 60, 70)!;
    const steady = estimateFlatPace(10, 55 * 60, 70)!;
    expect(quick.paceSecPerKm).toBeLessThan(steady.paceSecPerKm);
  });

  it("returns null on bad input", () => {
    expect(estimateFlatPace(0, 3600, 70)).toBeNull();
  });
});

describe("cumulativeDistances sanity for the synthetic courses", () => {
  it("keeps the test fixtures honest", () => {
    const c = buildCourse();
    expect(c.dists[c.dists.length - 1]).toBe(15000);
    expect(cumulativeDistances([{ lat: 0, lon: 0, ele: 0 }])).toEqual([0]);
  });
});
