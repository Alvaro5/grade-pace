import { describe, expect, it, vi } from "vitest";
import {
  daysUntil,
  fetchRaceWeather,
  fetchUtcOffsetSec,
  heatFluidBumpMlPerH,
  heatSlopePctPerC,
  heatSlowdownPct,
  HEAT_PCT_CAP,
} from "./weather";

describe("daysUntil", () => {
  it("counts whole days, same day is 0", () => {
    expect(daysUntil("2026-09-12", "2026-09-12")).toBe(0);
    expect(daysUntil("2026-09-13", "2026-09-12")).toBe(1);
    expect(daysUntil("2026-10-01", "2026-09-24")).toBe(7);
  });

  it("is negative for past dates and crosses month/year boundaries", () => {
    expect(daysUntil("2026-09-11", "2026-09-12")).toBe(-1);
    expect(daysUntil("2027-01-02", "2026-12-31")).toBe(2);
  });

  it("rejects malformed dates", () => {
    expect(daysUntil("2026-9-12", "2026-09-12")).toBeNull();
    expect(daysUntil("someday", "2026-09-12")).toBeNull();
  });
});

describe("heatSlopePctPerC", () => {
  it("scales with pace: elites ~0.2, saturating at 1.0 by 5:00/km", () => {
    expect(heatSlopePctPerC(200)).toBeCloseTo(0.2, 5); // 3:20/km, clamped low
    expect(heatSlopePctPerC(210)).toBeCloseTo(0.2, 5); // 3:30/km anchor
    expect(heatSlopePctPerC(255)).toBeCloseTo(0.6, 5); // midpoint
    expect(heatSlopePctPerC(300)).toBeCloseTo(1.0, 5); // 5:00/km anchor
    // SATURATED past the data, never extrapolated: 6:00/km == 5:00/km.
    expect(heatSlopePctPerC(360)).toBeCloseTo(1.0, 5);
    expect(heatSlopePctPerC(NaN)).toBeCloseTo(1.0, 5); // safe default
  });
});

describe("heatSlowdownPct", () => {
  it("is zero at or below the onset", () => {
    expect(heatSlowdownPct(10, 360)).toBe(0);
    expect(heatSlowdownPct(16, 360)).toBe(0);
  });

  it("grows per °C above 16 °C at the pace-scaled slope", () => {
    // Mid-pack (≥5:00/km → 1.0%/°C): 22 °C feels-like costs 6%.
    expect(heatSlowdownPct(22, 360)).toBeCloseTo(6, 5);
    // The same day costs an elite (3:30/km → 0.2%/°C) five times less.
    expect(heatSlowdownPct(22, 210)).toBeCloseTo(1.2, 5);
  });

  it("caps at 8% and survives garbage", () => {
    expect(HEAT_PCT_CAP).toBe(8); // the largest well-sourced estimate
    expect(heatSlowdownPct(60, 360)).toBe(HEAT_PCT_CAP);
    expect(heatSlowdownPct(NaN, 360)).toBe(0);
  });
});

describe("heatFluidBumpMlPerH", () => {
  it("zero in the cool, +25 ml/h per °C above 18, capped at 250", () => {
    expect(heatFluidBumpMlPerH(15)).toBe(0);
    expect(heatFluidBumpMlPerH(24)).toBe(150);
    expect(heatFluidBumpMlPerH(40)).toBe(250);
  });
});

describe("fetchUtcOffsetSec", () => {
  it("resolves the course timezone from coordinates, rounded for privacy", async () => {
    const fetchFn = vi.fn(async () => ({
      ok: true,
      json: async () => ({ utc_offset_seconds: 7200 }),
    })) as unknown as typeof fetch;
    expect(await fetchUtcOffsetSec(48.404871, 2.691234, fetchFn)).toBe(7200);
    const url = (fetchFn as unknown as { mock: { calls: [string][] } }).mock
      .calls[0][0];
    expect(url).toContain("latitude=48.40");
    expect(url).toContain("timezone=auto");
    expect(url).not.toContain("48.404871");
  });

  it("returns null on failure so the caller keeps its device fallback", async () => {
    const bad = vi.fn(async () => ({ ok: false })) as unknown as typeof fetch;
    expect(await fetchUtcOffsetSec(48, 2, bad)).toBeNull();
    const missing = vi.fn(async () => ({
      ok: true,
      json: async () => ({}),
    })) as unknown as typeof fetch;
    expect(await fetchUtcOffsetSec(48, 2, missing)).toBeNull();
    const thrown = vi.fn(async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    expect(await fetchUtcOffsetSec(48, 2, thrown)).toBeNull();
  });

  it("handles a zero and a negative offset as real values, not falsy ones", async () => {
    const at = (v: number) =>
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ utc_offset_seconds: v }),
      })) as unknown as typeof fetch;
    expect(await fetchUtcOffsetSec(51, 0, at(0))).toBe(0); // London, winter
    expect(await fetchUtcOffsetSec(37, -122, at(-25200))).toBe(-25200); // PDT
  });
});

describe("fetchRaceWeather", () => {
  const daily = {
    temperature_2m_max: [27.3],
    temperature_2m_min: [13.9],
    apparent_temperature_max: [30.1],
    precipitation_probability_max: [20],
    wind_speed_10m_max: [18.4],
  };

  it("requests a rounded coordinate for the exact date and parses the day", async () => {
    const fetchFn = vi.fn(async () => ({
      ok: true,
      json: async () => ({ daily, utc_offset_seconds: 7200 }),
    })) as unknown as typeof fetch;
    const w = await fetchRaceWeather(48.404871, 2.691234, "2026-09-12", fetchFn);
    expect(w).toEqual({
      tMaxC: 27.3,
      tMinC: 13.9,
      feelsMaxC: 30.1,
      precipProbPct: 20,
      windMaxKmh: 18.4,
      // Resolved from the coordinates by the API (timezone=auto). The daylight
      // maths needs this: a browser cannot map lat/lon to a timezone.
      utcOffsetSec: 7200,
    });
    const url = (fetchFn as unknown as { mock: { calls: [string][] } }).mock
      .calls[0][0];
    // Privacy: two decimals only — never the full-precision midpoint.
    expect(url).toContain("latitude=48.40");
    expect(url).toContain("longitude=2.69");
    expect(url).not.toContain("48.404871");
    expect(url).toContain("start_date=2026-09-12");
    expect(url).toContain("end_date=2026-09-12");
  });

  it("returns null on HTTP errors, missing temps, and thrown fetches", async () => {
    const bad = vi.fn(async () => ({ ok: false })) as unknown as typeof fetch;
    expect(await fetchRaceWeather(48, 2, "2026-09-12", bad)).toBeNull();

    const empty = vi.fn(async () => ({
      ok: true,
      json: async () => ({ daily: { temperature_2m_max: [null] } }),
    })) as unknown as typeof fetch;
    expect(await fetchRaceWeather(48, 2, "2026-09-12", empty)).toBeNull();

    const boom = vi.fn(async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    expect(await fetchRaceWeather(48, 2, "2026-09-12", boom)).toBeNull();
  });

  it("tolerates a missing precipitation probability (late-horizon days)", async () => {
    const fetchFn = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        daily: {
          temperature_2m_max: [22],
          temperature_2m_min: [9],
          precipitation_probability_max: [null],
        },
      }),
    })) as unknown as typeof fetch;
    const w = await fetchRaceWeather(48, 2, "2026-09-12", fetchFn);
    expect(w?.tMaxC).toBe(22);
    expect(w?.feelsMaxC).toBeNull(); // heat model falls back to air max
    expect(w?.precipProbPct).toBeNull();
    expect(w?.windMaxKmh).toBeNull();
  });
});
