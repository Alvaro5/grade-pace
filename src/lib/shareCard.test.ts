import { describe, it, expect } from "vitest";
import { buildShareCardSvg, type ShareCardData } from "./shareCard";
import { fmtClock } from "./format";

const base: ShareCardData = {
  title: "Imperial Trail",
  distanceKm: 25.4,
  gainM: 1234,
  timeSec: 12345,
  hikePct: 18,
  avgPaceSecPerKm: 360,
  profile: [
    { km: 0, ele: 100 },
    { km: 1, ele: 150 },
    { km: 2, ele: 120 },
  ],
  siteUrl: "trail-app-two.vercel.app",
};

describe("buildShareCardSvg", () => {
  it("renders a 1200x630 svg with brand, title, finish, and watermark", () => {
    const svg = buildShareCardSvg(base);
    expect(svg).toContain('width="1200"');
    expect(svg).toContain('height="630"');
    expect(svg).toContain("GradePace");
    expect(svg).toContain("Imperial Trail");
    expect(svg).toContain(fmtClock(12345));
    expect(svg).toContain("25.4 km");
    expect(svg).toContain("trail-app-two.vercel.app");
  });

  it("colors the profile stroke by grade, with a solid fallback when degenerate", () => {
    // Real profile → grade gradient referenced by the line stroke.
    const svg = buildShareCardSvg(base);
    expect(svg).toContain('id="gline"');
    expect(svg).toContain('stroke="url(#gline)"');
    // 100→150 over 1 km = +5% → climb color must appear among the stops.
    expect(svg).toContain("#fbbf24");
    // Single-point profile → no stops; solid emerald stroke, no invisible line.
    const flat = buildShareCardSvg({ ...base, profile: [{ km: 0, ele: 100 }] });
    expect(flat).not.toContain('id="gline"');
    expect(flat).toContain('stroke="#34d399"');
  });

  it("converts the stat strip to imperial units when asked", () => {
    const svg = buildShareCardSvg({ ...base, units: "imperial" });
    expect(svg).toContain("15.8 mi"); // 25.4 km
    expect(svg).toContain("4,049 ft"); // 1234 m
    expect(svg).toContain("/mi");
    expect(svg).not.toContain("25.4 km");
  });

  it("renders the expect-range line only when a range is provided", () => {
    expect(buildShareCardSvg(base)).not.toContain("expect");
    const withRange = buildShareCardSvg({
      ...base,
      rangeLowSec: 11357, // 3:09:17 → 3:09
      rangeHighSec: 13580, // 3:46:20 → 3:46
    });
    expect(withRange).toContain("expect 3:09 – 3:46");
  });

  it("escapes title markup and falls back when empty", () => {
    expect(buildShareCardSvg({ ...base, title: "A & B <x>" })).toContain(
      "A &amp; B &lt;x&gt;",
    );
    expect(buildShareCardSvg({ ...base, title: "  " })).toContain("Race plan");
  });

  it("handles empty / single-point profiles without producing NaN", () => {
    for (const profile of [[], [{ km: 0, ele: 100 }]]) {
      expect(buildShareCardSvg({ ...base, profile })).not.toContain("NaN");
    }
  });

  it("states the course character in the shorthand runners read races in", () => {
    // 25.4 km + 1234 m → 37.7 km-effort, 48.6 m/km → mountainous.
    expect(buildShareCardSvg(base)).toContain("38 km-effort · mountainous");
    // Stays English whatever language the app is in: one brand surface.
    expect(buildShareCardSvg({ ...base, distanceKm: 68.75, gainM: 1193 })).toContain(
      "81 km-effort · rolling",
    );
  });

  it("shades the dark stretches, clipped to the course", () => {
    const svg = buildShareCardSvg({
      ...base,
      nightSpans: [{ fromKm: 0, toKm: 5 }],
    });
    expect(svg).toContain('fill="#6366f1"');
    // A zero-width or reversed span draws nothing rather than a broken rect.
    expect(
      buildShareCardSvg({ ...base, nightSpans: [{ fromKm: 5, toKm: 5 }] }),
    ).not.toContain('fill="#6366f1"');
    expect(buildShareCardSvg(base)).not.toContain('fill="#6366f1"');
  });
});
