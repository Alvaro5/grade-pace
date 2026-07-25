import { describe, it, expect } from "vitest";
import {
  addDays,
  darkSpans,
  raceDayTimes,
  sunTimes,
  type SunTimes,
} from "./sun";

// Published-table checks use a 3-minute tolerance: that is the honest accuracy
// of the low-precision solution (see the module header), and it is far below
// the resolution of the decision it feeds.
const TOLERANCE_SEC = 3 * 60;
const atClock = (sec: number | null, hh: number, mm: number) => {
  expect(sec).not.toBeNull();
  expect(Math.abs(sec! - (hh * 3600 + mm * 60))).toBeLessThan(TOLERANCE_SEC);
};

describe("sunTimes", () => {
  it("matches published London midsummer times (UTC+1 BST)", () => {
    // London, 2026-06-21. Published: sunrise 04:43, sunset 21:21 BST.
    const t = sunTimes(51.5074, -0.1278, "2026-06-21", 3600)!;
    expect(t).not.toBeNull();
    atClock(t.sunriseSec, 4, 43);
    atClock(t.sunsetSec, 21, 21);
  });

  it("matches published Paris midwinter times (UTC+1 CET)", () => {
    // Paris, 2026-12-21. Published: sunrise 08:42, sunset 16:56 CET.
    const t = sunTimes(48.8566, 2.3522, "2026-12-21", 3600)!;
    atClock(t.sunriseSec, 8, 42);
    atClock(t.sunsetSec, 16, 56);
  });

  it("matches published New York equinox times (UTC-4 EDT)", () => {
    // New York, 2026-03-20. Published: sunrise 06:59, sunset 19:09 EDT.
    const t = sunTimes(40.7128, -74.006, "2026-03-20", -4 * 3600)!;
    atClock(t.sunriseSec, 6, 59);
    atClock(t.sunsetSec, 19, 9);
  });

  it("gives a 12 h 07 equinox day at the equator", () => {
    // At the equinox on the equator the day is 12 h plus the ~7 min refraction
    // adds across the two horizons. Note the midpoint is NOT 12:00 at offset 0:
    // the equation of time puts apparent noon ~7 min late on 20 March, which is
    // exactly the correction this model carries.
    const t = sunTimes(0, 0, "2026-03-20", 0)!;
    const dayLengthH = (t.sunsetSec! - t.sunriseSec!) / 3600;
    expect(dayLengthH).toBeGreaterThan(12.05);
    expect(dayLengthH).toBeLessThan(12.2);
    const noonH = (t.sunsetSec! + t.sunriseSec!) / 2 / 3600;
    expect(Math.abs(noonH - 12)).toBeLessThan(0.3); // |equation of time| < 18 min
  });

  it("orders civil dawn before sunrise and civil dusk after sunset", () => {
    const t = sunTimes(45, 6, "2026-09-12", 7200)!;
    expect(t.dawnSec!).toBeLessThan(t.sunriseSec!);
    expect(t.duskSec!).toBeGreaterThan(t.sunsetSec!);
    // Civil twilight at mid-latitudes in September lasts roughly half an hour.
    expect(t.sunriseSec! - t.dawnSec!).toBeGreaterThan(20 * 60);
    expect(t.sunriseSec! - t.dawnSec!).toBeLessThan(45 * 60);
  });

  it("is symmetric about solar noon", () => {
    const t = sunTimes(48.4, 2.7, "2026-09-19", 7200)!;
    const noonFromSun = (t.sunriseSec! + t.sunsetSec!) / 2;
    const noonFromCivil = (t.dawnSec! + t.duskSec!) / 2;
    expect(Math.abs(noonFromSun - noonFromCivil)).toBeLessThan(60);
  });

  it("reports polar night and midnight sun above the arctic circle", () => {
    const dec = sunTimes(78, 15, "2026-12-21", 3600)!;
    expect(dec.polar).toBe("night");
    expect(dec.sunriseSec).toBeNull();
    const jun = sunTimes(78, 15, "2026-06-21", 3600)!;
    expect(jun.polar).toBe("day");
  });

  it("returns null on a malformed date", () => {
    expect(sunTimes(48, 2, "not-a-date", 0)).toBeNull();
    expect(sunTimes(48, 2, "2026-9-1", 0)).toBeNull();
  });

  it("shifts with the supplied UTC offset, hour for hour", () => {
    const a = sunTimes(48.8566, 2.3522, "2026-06-21", 3600)!;
    const b = sunTimes(48.8566, 2.3522, "2026-06-21", 7200)!;
    expect(b.sunriseSec! - a.sunriseSec!).toBeCloseTo(3600, 0);
  });
});

describe("addDays", () => {
  it("crosses month and year boundaries", () => {
    expect(addDays("2026-09-30", 1)).toBe("2026-10-01");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });
  it("returns null on a malformed date", () => {
    expect(addDays("nope", 1)).toBeNull();
  });
});

describe("darkSpans", () => {
  // A simple day: light from 07:00 to 20:00 local.
  const day = (dawnH: number, duskH: number): SunTimes => ({
    dawnSec: dawnH * 3600,
    sunriseSec: (dawnH + 0.5) * 3600,
    sunsetSec: (duskH - 0.5) * 3600,
    duskSec: duskH * 3600,
    polar: null,
  });

  it("finds no darkness for a race entirely inside daylight", () => {
    expect(darkSpans(8 * 3600, 6 * 3600, [day(7, 20)])).toEqual([]);
  });

  it("marks the pre-dawn start of an early race", () => {
    // Start 05:00, run 4 h; dawn at 07:00 → first 2 h are dark.
    const spans = darkSpans(5 * 3600, 4 * 3600, [day(7, 20)]);
    expect(spans).toHaveLength(1);
    expect(spans[0].fromSec).toBe(0);
    expect(spans[0].toSec).toBeCloseTo(2 * 3600, 5);
  });

  it("marks the post-dusk end of a long race", () => {
    // Start 08:00, run 14 h → finish 22:00, dusk at 20:00 → last 2 h dark.
    const spans = darkSpans(8 * 3600, 14 * 3600, [day(7, 20), day(7, 20)]);
    expect(spans).toHaveLength(1);
    expect(spans[0].fromSec).toBeCloseTo(12 * 3600, 5);
    expect(spans[0].toSec).toBeCloseTo(14 * 3600, 5);
  });

  it("handles an overnight race: dark at both ends of the night", () => {
    // Start 18:00 day 0, run 20 h → finish 14:00 day 1.
    const spans = darkSpans(18 * 3600, 20 * 3600, [day(7, 20), day(7, 20)]);
    expect(spans).toHaveLength(1);
    expect(spans[0].fromSec).toBeCloseTo(2 * 3600, 5); // 20:00
    expect(spans[0].toSec).toBeCloseTo(13 * 3600, 5); // 07:00 next day
  });

  it("splits two nights on a multi-day race", () => {
    // Start 06:00 day 0, run 40 h.
    const spans = darkSpans(6 * 3600, 40 * 3600, [
      day(7, 20),
      day(7, 20),
      day(7, 20),
    ]);
    // dark: 06:00-07:00 (1 h), 20:00-07:00, 20:00-22:00
    expect(spans).toHaveLength(3);
    expect(spans[0].fromSec).toBe(0);
    expect(spans[0].toSec).toBeCloseTo(3600, 5);
    expect(spans[1].fromSec).toBeCloseTo(14 * 3600, 5);
    expect(spans[2].toSec).toBeCloseTo(40 * 3600, 5);
  });

  it("treats polar night as fully dark and midnight sun as fully light", () => {
    const polarNight: SunTimes = {
      dawnSec: null,
      sunriseSec: null,
      sunsetSec: null,
      duskSec: null,
      polar: "night",
    };
    const midnightSun: SunTimes = { ...polarNight, polar: "day" };
    expect(darkSpans(0, 12 * 3600, [polarNight])).toEqual([
      { fromSec: 0, toSec: 12 * 3600 },
    ]);
    expect(darkSpans(0, 12 * 3600, [midnightSun])).toEqual([]);
  });

  it("assumes light for days it was not given (never invents darkness)", () => {
    expect(darkSpans(8 * 3600, 30 * 3600, [day(7, 20)])[0].toSec).toBeCloseTo(
      24 * 3600 - 8 * 3600,
      5,
    );
  });

  it("returns nothing for a zero-length race", () => {
    expect(darkSpans(0, 0, [day(7, 20)])).toEqual([]);
  });
});

describe("raceDayTimes", () => {
  it("covers every calendar day the race can touch", () => {
    const days = raceDayTimes(48.4, 2.7, "2026-09-19", 7200, 6 * 3600, 30 * 3600);
    expect(days.length).toBeGreaterThanOrEqual(2);
    expect(days[0]).not.toBeNull();
    expect(days[1]).not.toBeNull();
    // Consecutive dates: sunrise moves by minutes, not hours.
    expect(
      Math.abs(days[1]!.sunriseSec! - days[0]!.sunriseSec!),
    ).toBeLessThan(10 * 60);
  });
});
