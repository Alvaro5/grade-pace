// Running the model BACKWARDS: "I want to finish in 7:30 — what does that
// take?" Pure module, no React.
//
// Every other surface in the app answers "given this effort, what time?".
// This one answers the question runners actually arrive with, and it is the
// same engine either way: bisect on flat pace until the forward model lands on
// the target. No second model, so a goal and its plan can never disagree.
//
// The interesting part is that the answer can be IMPOSSIBLE, and honestly so:
// above the hike gate the model power-hikes at a fixed VAM, and that time does
// not shrink no matter how fast the flat pace gets. So every course has a hard
// floor, and on a steep course the floor is most of the day. Reporting that
// floor is more useful than reporting a fantasy pace.

import { computeSplits } from "./pacing";

// Bounds for the search, in seconds per km of FLAT pace. 1:00/km is faster
// than the world record for any distance; 40:00/km is slower than walking.
// Anything outside this is not a pacing question.
const PACE_MIN_SEC = 60;
const PACE_MAX_SEC = 2400;
const BISECT_STEPS = 44; // 2340 s span halved 44× — far past double precision

export type CourseModel = {
  dists: number[];
  grades: number[];
  vam: number;
  transitionGrade: number;
  terrainFactor: number;
  bucketMeters: number;
  fadeRatePerHour: number;
};

export type GoalSolution =
  | { kind: "ok"; flatPaceSecPerKm: number; movingSec: number }
  // The target is below what the course allows even at an infinitely fast
  // flat pace: `floorSec` is the time the climbs alone cost.
  | { kind: "impossible"; floorSec: number }
  // The target is so slow it falls outside the search range (a walk).
  | { kind: "too-slow"; ceilingSec: number };

function movingSecAt(c: CourseModel, flatPaceSecPerKm: number): number {
  const splits = computeSplits(
    c.dists,
    c.grades,
    flatPaceSecPerKm,
    Math.max(1, c.vam),
    c.transitionGrade,
    c.terrainFactor,
    c.bucketMeters,
    c.fadeRatePerHour,
  );
  return splits.length ? splits[splits.length - 1].elapsedSec : 0;
}

// The fastest this course can be covered under the model: flat pace pushed to
// the floor, so only the power-hiked climbs still cost time.
export function courseFloorSec(c: CourseModel): number {
  return movingSecAt(c, PACE_MIN_SEC);
}

// Flat pace that makes the model finish in `targetMovingSec` (MOVING time —
// the caller subtracts dwell first, exactly as everywhere else in the app).
//
// Total time is monotonically non-decreasing in flat pace (a slower flat pace
// never makes a segment faster), so bisection is exact and cannot get stuck.
export function solveFlatPace(
  c: CourseModel,
  targetMovingSec: number,
): GoalSolution {
  if (!(targetMovingSec > 0) || c.dists.length < 2)
    return { kind: "impossible", floorSec: 0 };
  const floorSec = movingSecAt(c, PACE_MIN_SEC);
  if (targetMovingSec <= floorSec) return { kind: "impossible", floorSec };
  const ceilingSec = movingSecAt(c, PACE_MAX_SEC);
  if (targetMovingSec >= ceilingSec) return { kind: "too-slow", ceilingSec };

  let lo = PACE_MIN_SEC; // fast pace → short time
  let hi = PACE_MAX_SEC; // slow pace → long time
  for (let i = 0; i < BISECT_STEPS; i++) {
    const mid = (lo + hi) / 2;
    if (movingSecAt(c, mid) > targetMovingSec) hi = mid;
    else lo = mid;
  }
  const flatPaceSecPerKm = (lo + hi) / 2;
  return {
    kind: "ok",
    flatPaceSecPerKm,
    movingSec: movingSecAt(c, flatPaceSecPerKm),
  };
}

// "H:MM" or "H:MM:SS" → seconds. For a GOAL FINISH, where two components mean
// hours and minutes: "7:30" is seven and a half hours, which is what someone
// typing a trail-race goal means.
export function parseDuration(text: string): number | null {
  const m = /^(\d{1,3}):([0-5]\d)(?::([0-5]\d))?$/.exec(text.trim());
  if (!m) return null;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3] ?? 0);
}

// "MM:SS" or "H:MM:SS" → seconds. For a ROAD RACE RESULT, where the same two
// components mean minutes and seconds: "45:00" for a 10 km is forty-five
// minutes, never forty-five hours. Same digits, opposite meaning, so the two
// parsers stay separate rather than sharing one that has to guess. (Reading a
// 10 km result as 45 h projects a 69:16/km flat pace, which is exactly the
// kind of silently-plausible number this app exists to not produce.)
export function parseRaceTime(text: string): number | null {
  const m = /^(\d{1,3}):([0-5]\d)(?::([0-5]\d))?$/.exec(text.trim());
  if (!m) return null;
  return m[3] === undefined
    ? Number(m[1]) * 60 + Number(m[2])
    : Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

// ---------------------------------------------------------------------------
// Cold start: a flat pace derived from a race the runner has actually run.
//
// The product thesis says the user should not have to GUESS their flat pace —
// that is the model pushing its gaps onto them. Calibration solves this when
// they have a GPX with timestamps. This solves the other half: almost every
// runner knows a road time, and a road time is a measurement too.
// ---------------------------------------------------------------------------

// Riegel's endurance exponent. 1.06 is the classic road value fitted from 5 km
// to the marathon; past the marathon the real fatigue exponent steepens
// (ultra field data puts it near 1.1), so the projection is piecewise rather
// than pretending one exponent covers 10 km to 100 km.
export const RIEGEL_EXPONENT = 1.06;
export const RIEGEL_EXPONENT_ULTRA = 1.1;
const MARATHON_KM = 42.195;

// Equivalent time for `targetKm` on flat ground, from a known result.
export function riegelTimeSec(
  refKm: number,
  refTimeSec: number,
  targetKm: number,
): number | null {
  if (!(refKm > 0) || !(refTimeSec > 0) || !(targetKm > 0)) return null;
  // Project to the marathon with the road exponent, then continue with the
  // ultra exponent. For targets under the marathon only the first leg runs.
  const firstLegKm = Math.min(targetKm, MARATHON_KM);
  let t = refTimeSec * Math.pow(firstLegKm / refKm, RIEGEL_EXPONENT);
  if (targetKm > MARATHON_KM)
    t *= Math.pow(targetKm / MARATHON_KM, RIEGEL_EXPONENT_ULTRA);
  return t;
}

// Mean fade multiplier the engine applies over a race of `durationSec`.
// Closed form of the engine's ramp: past the onset each hour costs
// `rate × hours-beyond`, so the average over the whole race is
// 1 + rate × (T − onset)² / (2T), in hours.
export function fadeAverageFactor(
  durationSec: number,
  ratePerHour: number,
  fadeOnsetSec = 4 * 3600,
): number {
  if (!(durationSec > 0) || !(ratePerHour > 0)) return 1;
  const T = durationSec / 3600;
  const onset = fadeOnsetSec / 3600;
  if (T <= onset) return 1;
  return 1 + (ratePerHour * (T - onset) ** 2) / (2 * T);
}

export type PaceEstimate = {
  paceSecPerKm: number; // what to put in the flat-pace field
  roadTimeSec: number; // the flat-road equivalent for the target distance
};

// Flat pace for the engine, from a past road/track result.
//
// Riegel returns an AVERAGE pace over the target distance, and that average
// already contains the fatigue of a race that long. The engine then applies
// its own late-race fade on top, so handing Riegel's average straight to the
// field would count the same fatigue twice. We divide it back out using the
// duration Riegel itself predicts, which is self-contained and small (under a
// percent for a road-equivalent race near the fade onset).
export function estimateFlatPace(
  refKm: number,
  refTimeSec: number,
  targetKm: number,
  fadeRatePerHour = 0,
  fadeOnsetSec = 4 * 3600,
): PaceEstimate | null {
  const roadTimeSec = riegelTimeSec(refKm, refTimeSec, targetKm);
  if (roadTimeSec === null) return null;
  const avgFade = fadeAverageFactor(roadTimeSec, fadeRatePerHour, fadeOnsetSec);
  return {
    paceSecPerKm: roadTimeSec / targetKm / avgFade,
    roadTimeSec,
  };
}

// The reference races people actually know their time for.
export const REFERENCE_RACES = [
  { key: "5k", km: 5 },
  { key: "10k", km: 10 },
  { key: "half", km: 21.0975 },
  { key: "marathon", km: MARATHON_KM },
] as const;
export type ReferenceRaceKey = (typeof REFERENCE_RACES)[number]["key"];
