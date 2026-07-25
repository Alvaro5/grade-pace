import { describe, it, expect } from "vitest";
import {
  ALT_ONSET_M,
  ALT_PCT_CAP,
  altitudeSlowdownPct,
  difficultyBand,
  kmEffort,
  meanElevationM,
} from "./course";

describe("kmEffort", () => {
  it("adds one km per 100 m of climb", () => {
    expect(kmEffort(70, 1130)).toBeCloseTo(81.3, 5);
    expect(kmEffort(42.195, 0)).toBeCloseTo(42.195, 5);
  });
  it("ignores negative or non-finite inputs instead of producing NaN", () => {
    expect(kmEffort(10, -500)).toBe(10);
    expect(kmEffort(NaN, 100)).toBe(0);
  });
});

describe("difficultyBand", () => {
  it("places real races in the band a runner would call them", () => {
    expect(difficultyBand(42.195, 200)).toBe("flat"); // road marathon, ~5 m/km
    expect(difficultyBand(68.75, 1193)).toBe("rolling"); // Imperial, ~17 m/km
    expect(difficultyBand(15.16, 808)).toBe("mountainous"); // 25 Bosses, ~53 m/km
    expect(difficultyBand(171, 10000)).toBe("mountainous"); // UTMB, ~58 m/km
    expect(difficultyBand(30, 2400)).toBe("alpine"); // skyrace, 80 m/km
    expect(difficultyBand(50, 1200)).toBe("hilly"); // 24 m/km
  });
  it("is safe on a degenerate course", () => {
    expect(difficultyBand(0, 500)).toBe("flat");
  });
});

describe("meanElevationM", () => {
  it("weights by distance, not by sample count", () => {
    // 9 km flat at 100 m, then 1 km climbing to 1100 m. Trapezoid weighting
    // gives (900 + 600) / 10 = 150 m, where a naive mean of the three samples
    // would claim 433 m.
    const profile = [
      { km: 0, ele: 100 },
      { km: 9, ele: 100 },
      { km: 10, ele: 1100 },
    ];
    expect(meanElevationM(profile)).toBeCloseTo(150, 6);
  });
  it("handles trivial profiles", () => {
    expect(meanElevationM([])).toBe(0);
    expect(meanElevationM([{ km: 0, ele: 742 }])).toBe(742);
    expect(meanElevationM([{ km: 0, ele: 5 }, { km: 0, ele: 9 }])).toBe(5);
  });
  it("returns the constant elevation of a flat course", () => {
    const flat = Array.from({ length: 50 }, (_, i) => ({ km: i / 10, ele: 300 }));
    expect(meanElevationM(flat)).toBeCloseTo(300, 6);
  });
});

describe("altitudeSlowdownPct", () => {
  it("is exactly zero for lowland courses", () => {
    expect(altitudeSlowdownPct(80)).toBe(0); // Fontainebleau
    expect(altitudeSlowdownPct(ALT_ONSET_M)).toBe(0);
    expect(altitudeSlowdownPct(-5)).toBe(0);
  });
  it("grows 3% per 1000 m above the onset", () => {
    expect(altitudeSlowdownPct(2000)).toBeCloseTo(3, 5);
    expect(altitudeSlowdownPct(2500)).toBeCloseTo(4.5, 5);
    expect(altitudeSlowdownPct(1500)).toBeCloseTo(1.5, 5);
  });
  it("caps so extreme altitude cannot run away", () => {
    expect(altitudeSlowdownPct(9000)).toBe(ALT_PCT_CAP);
    // Non-finite input is bad data, not a very tall mountain: return 0 rather
    // than silently slowing someone's plan by the cap.
    expect(altitudeSlowdownPct(Infinity)).toBe(0);
    expect(altitudeSlowdownPct(NaN)).toBe(0);
  });
});
