// Course character: the numbers trail runners use to size up a race before
// they look at anything else. Pure module, no React.
//
// Two jobs:
//  1. Vocabulary. "70 km / 1130 m" means nothing to someone who has not run
//     Fontainebleau. "81 km-effort, rolling" places it instantly against every
//     other race they know. km-effort (km + D+/100) is the standard French /
//     ITRA-adjacent yardstick, and it is a DESCRIPTION, never an input to the
//     time model: the Minetti engine already prices every metre of climb.
//  2. Altitude. Minetti's cost data is sea-level data, and every other input
//     the user gives (their flat pace, a terrain factor fitted on home runs)
//     is almost always sea-level too. A race lived at 2500 m is genuinely
//     slower for the same athlete, and nothing else in the pipeline knows it.

// km-effort: distance in km plus one km per 100 m of climb. The lingua franca
// of French/Alpine race listings. Deliberately metric whatever the display
// units — like VO2max, it is a named quantity, not a converted one.
export function kmEffort(distanceKm: number, gainM: number): number {
  if (!Number.isFinite(distanceKm) || !Number.isFinite(gainM)) return 0;
  return distanceKm + Math.max(0, gainM) / 100;
}

export type DifficultyBand =
  | "flat"
  | "rolling"
  | "hilly"
  | "mountainous"
  | "alpine";

// Climb density (m of D+ per km) is what actually decides how a course feels;
// total D+ alone conflates a long flat race with a short vertical one.
// Bands set from how real races land: a road marathon is ~5 m/km, Fontainebleau
// ~16 m/km (rolling), a Jura/Vosges race ~30 m/km (hilly), UTMB ~50 m/km
// (mountainous), a vertical-heavy skyrace 80+ (alpine).
export const DIFFICULTY_THRESHOLDS: { band: DifficultyBand; minMPerKm: number }[] =
  [
    { band: "alpine", minMPerKm: 70 },
    { band: "mountainous", minMPerKm: 40 },
    { band: "hilly", minMPerKm: 22 },
    { band: "rolling", minMPerKm: 10 },
    { band: "flat", minMPerKm: 0 },
  ];

export function difficultyBand(
  distanceKm: number,
  gainM: number,
): DifficultyBand {
  if (!(distanceKm > 0)) return "flat";
  const density = Math.max(0, gainM) / distanceKm;
  return (
    DIFFICULTY_THRESHOLDS.find((t) => density >= t.minMPerKm)?.band ?? "flat"
  );
}

// Distance-weighted mean elevation of the course. Weighted, not a plain mean
// of the samples, so an unevenly sampled profile cannot bias it — though after
// resampleEven the samples are already evenly spaced, so this is belt and
// braces for callers passing raw profiles.
export function meanElevationM(
  profile: { km: number; ele: number }[],
): number {
  if (profile.length === 0) return 0;
  if (profile.length === 1) return profile[0].ele;
  let sum = 0;
  let span = 0;
  for (let i = 1; i < profile.length; i++) {
    const w = profile[i].km - profile[i - 1].km;
    if (!(w > 0)) continue;
    sum += ((profile[i].ele + profile[i - 1].ele) / 2) * w;
    span += w;
  }
  return span > 0 ? sum / span : profile[0].ele;
}

// Altitude slowdown, as a percent of moving time, from the course's mean
// elevation.
//
// Grounding: VO2max falls roughly 6-7% per 1000 m of altitude (Wehrlin &
// Hallén 2006), but endurance PACE degrades less than VO2max does, because an
// ultra is run at a fraction of VO2max and that fraction rises slightly with
// altitude. Field data on mountain races puts sustained-effort loss around
// 3% per 1000 m. We use 3%/1000 m above 1000 m, capped at 12% (beyond ~5000 m
// the linear model stops being the interesting problem).
//
// Deliberately CONSERVATIVE and deliberately keyed to MEAN elevation, not the
// summit: a course that touches 2500 m once is not a 2500 m course.
export const ALT_ONSET_M = 1000;
export const ALT_PCT_PER_1000M = 3;
export const ALT_PCT_CAP = 12;

export function altitudeSlowdownPct(meanEleM: number): number {
  if (!Number.isFinite(meanEleM)) return 0;
  const above = meanEleM - ALT_ONSET_M;
  if (above <= 0) return 0;
  return Math.min(ALT_PCT_CAP, (above / 1000) * ALT_PCT_PER_1000M);
}
