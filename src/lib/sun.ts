// Daylight, darkness and headlamp planning. Pure module, no React, no network.
//
// Why this belongs in a pacing tool: on any race that starts before dawn or
// runs past dusk, "when does it get dark" is a planning question with a
// concrete answer, and it is the one thing a roadbook never tells you in YOUR
// terms. The plan already knows when you reach every kilometre; add the sun
// and it knows which kilometres you run in the dark, so the headlamp goes in
// the right drop bag.
//
// Everything here is closed-form astronomy (the standard "sunrise equation"
// low-precision solution) — no API, no key, no network. Works months out,
// which is exactly when a race is planned and when a forecast cannot help.
// Measured against published tables it lands within ~2 minutes at trail-race
// latitudes (checked: London midsummer, Paris midwinter, NYC equinox). That
// is far inside the resolution of the question being asked — nobody packs a
// headlamp differently for a two-minute shift — so the simple solution is the
// right one; do not trade its size for decimals nobody can use.
//
// Timezone: the caller supplies the UTC offset. There is no lat/lon → timezone
// database in the browser, so App uses the forecast's offset when the race is
// inside the weather horizon and the runner's own device offset otherwise
// (right for the common case: people mostly plan races in their own zone).

const RAD = Math.PI / 180;
const OBLIQUITY_DEG = 23.4397; // Earth's axial tilt

// Sun altitudes that define each event, in degrees.
// −0.833° = the standard sunrise/sunset definition (refraction + solar radius).
// −6° = civil twilight: the practical "can you still see the trail" boundary,
// which is what a headlamp decision actually hinges on, not geometric sunset.
export const ALT_SUNRISE_DEG = -0.833;
export const ALT_CIVIL_DEG = -6;

export type SunTimes = {
  // Seconds after LOCAL midnight of the requested date. Values can fall
  // slightly outside [0, 86400) near timezone edges; that is meaningful, not
  // a bug, so they are never wrapped.
  dawnSec: number | null; // civil dawn
  sunriseSec: number | null;
  sunsetSec: number | null;
  duskSec: number | null; // civil dusk
  // Set when the sun never crosses the civil-twilight altitude that day:
  // "day" = it stays light around the clock, "night" = it never gets light.
  polar: "day" | "night" | null;
};

// Julian Date at 00:00 UTC of a "YYYY-MM-DD" calendar date.
function julianMidnightUTC(dateISO: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateISO);
  if (!m) return null;
  return Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86_400_000 + 2440587.5;
}

// Add whole days to a "YYYY-MM-DD" date (UTC arithmetic: a DST jump must not
// make a day count fractional).
export function addDays(dateISO: string, days: number): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateISO);
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]) + days * 86_400_000);
  return d.toISOString().slice(0, 10);
}

// Solar transit (local solar noon) as a Julian Date, plus the declination and
// the hour-angle term shared by every event that day.
function solarDay(lat: number, lon: number, jdLocalNoon: number) {
  // Whole days since J2000 for the transit nearest that local noon. J2000
  // (JD 2451545.0) is itself noon UTC, and transit ≈ J2000 + n − lon/360,
  // so n is the nearest integer to (jdLocalNoon − J2000 + lon/360).
  const n = Math.round(jdLocalNoon - 2451545.0 + lon / 360 + 0.0008);
  const jStar = n + 0.0009 - lon / 360; // mean solar time at this meridian
  const M = (357.5291 + 0.98560028 * jStar) % 360; // solar mean anomaly
  const C =
    1.9148 * Math.sin(M * RAD) +
    0.02 * Math.sin(2 * M * RAD) +
    0.0003 * Math.sin(3 * M * RAD); // equation of the center
  const lambda = (M + C + 180 + 102.9372) % 360; // ecliptic longitude
  const jTransit =
    2451545.0 +
    jStar +
    0.0053 * Math.sin(M * RAD) -
    0.0069 * Math.sin(2 * lambda * RAD);
  const sinDec = Math.sin(lambda * RAD) * Math.sin(OBLIQUITY_DEG * RAD);
  const cosDec = Math.sqrt(1 - sinDec * sinDec);
  const sinLat = Math.sin(lat * RAD);
  const cosLat = Math.cos(lat * RAD);
  return { jTransit, sinDec, cosDec, sinLat, cosLat };
}

// Hour angle (degrees) at which the sun sits at `altDeg`, or null when it
// never reaches that altitude on that day at that latitude.
function hourAngle(
  day: ReturnType<typeof solarDay>,
  altDeg: number,
): number | null {
  const cosW =
    (Math.sin(altDeg * RAD) - day.sinLat * day.sinDec) /
    (day.cosLat * day.cosDec);
  if (!Number.isFinite(cosW) || cosW > 1 || cosW < -1) return null;
  return Math.acos(cosW) / RAD;
}

// Sun events for one calendar date at one point, in seconds after local
// midnight. `utcOffsetSec` is the offset in force at the course on that date
// (e.g. +7200 for CEST). Returns null only on a malformed date.
export function sunTimes(
  lat: number,
  lon: number,
  dateISO: string,
  utcOffsetSec: number,
): SunTimes | null {
  const jdMidnight = julianMidnightUTC(dateISO);
  if (jdMidnight === null || !Number.isFinite(lat) || !Number.isFinite(lon))
    return null;
  const jdLocalNoon = jdMidnight + 0.5 - utcOffsetSec / 86_400;
  const day = solarDay(lat, lon, jdLocalNoon);
  // Julian Date → seconds after local midnight of this date.
  const toLocalSec = (jd: number) =>
    (jd - jdMidnight) * 86_400 + utcOffsetSec;

  const wSun = hourAngle(day, ALT_SUNRISE_DEG);
  const wCivil = hourAngle(day, ALT_CIVIL_DEG);
  // Polar classification keys off CIVIL twilight, because that is the
  // threshold the headlamp answer uses. Above the arctic circle in June the
  // sun may formally set while it never gets dark: that is polar "day".
  const polar =
    wCivil === null ? (day.sinLat * day.sinDec > 0 ? "day" : "night") : null;
  return {
    sunriseSec: wSun === null ? null : toLocalSec(day.jTransit - wSun / 360),
    sunsetSec: wSun === null ? null : toLocalSec(day.jTransit + wSun / 360),
    dawnSec: wCivil === null ? null : toLocalSec(day.jTransit - wCivil / 360),
    duskSec: wCivil === null ? null : toLocalSec(day.jTransit + wCivil / 360),
    polar,
  };
}

export type Span = { fromSec: number; toSec: number };

// Stretches of a race run in darkness, as RACE-ELAPSED seconds.
//
// `startSec` is seconds after local midnight on day 0; `dayTimes[d]` holds the
// sun events for race date + d days (index 0 = start day). Any day past the
// supplied array is treated as light, so a caller that supplies enough days
// for the race duration always gets a complete answer; supplying too few can
// only ever under-report darkness, never invent it.
export function darkSpans(
  startSec: number,
  durationSec: number,
  dayTimes: (SunTimes | null)[],
): Span[] {
  if (!(durationSec > 0)) return [];
  const raceStart = startSec;
  const raceEnd = startSec + durationSec;
  // Light windows in absolute seconds from day-0 local midnight.
  const light: Span[] = [];
  for (let d = 0; d < dayTimes.length; d++) {
    const t = dayTimes[d];
    const base = d * 86_400;
    if (!t) {
      light.push({ fromSec: base, toSec: base + 86_400 }); // unknown → assume light
      continue;
    }
    if (t.polar === "day") {
      light.push({ fromSec: base, toSec: base + 86_400 });
      continue;
    }
    if (t.polar === "night" || t.dawnSec === null || t.duskSec === null)
      continue; // no light window at all
    light.push({ fromSec: base + t.dawnSec, toSec: base + t.duskSec });
  }
  // Past the supplied days the sun is unknown, so assume light: a caller that
  // under-supplies days should lose darkness it never computed, not gain
  // darkness that was never checked.
  light.push({ fromSec: dayTimes.length * 86_400, toSec: Infinity });
  // Everything outside the light windows, clipped to the race, is dark.
  const merged = mergeSpans(light);
  const dark: Span[] = [];
  let cursor = raceStart;
  for (const w of merged) {
    if (w.toSec <= cursor) continue;
    if (w.fromSec >= raceEnd) break;
    if (w.fromSec > cursor) dark.push({ fromSec: cursor, toSec: w.fromSec });
    cursor = Math.max(cursor, w.toSec);
    if (cursor >= raceEnd) break;
  }
  if (cursor < raceEnd) dark.push({ fromSec: cursor, toSec: raceEnd });
  // Back to race-elapsed, dropping zero-length slivers.
  return dark
    .map((s) => ({
      fromSec: Math.max(0, s.fromSec - raceStart),
      toSec: Math.min(durationSec, s.toSec - raceStart),
    }))
    .filter((s) => s.toSec - s.fromSec > 1);
}

// Union of possibly-overlapping spans, in order.
function mergeSpans(spans: Span[]): Span[] {
  const sorted = [...spans]
    .filter((s) => s.toSec > s.fromSec)
    .sort((a, b) => a.fromSec - b.fromSec);
  const out: Span[] = [];
  for (const s of sorted) {
    const last = out[out.length - 1];
    if (last && s.fromSec <= last.toSec) last.toSec = Math.max(last.toSec, s.toSec);
    else out.push({ ...s });
  }
  return out;
}

// Convenience for the UI: sun events for the whole span a race covers.
export function raceDayTimes(
  lat: number,
  lon: number,
  dateISO: string,
  utcOffsetSec: number,
  startSec: number,
  durationSec: number,
): (SunTimes | null)[] {
  const days = Math.max(1, Math.ceil((startSec + durationSec) / 86_400) + 1);
  const out: (SunTimes | null)[] = [];
  for (let d = 0; d < days; d++) {
    const iso = addDays(dateISO, d);
    out.push(iso ? sunTimes(lat, lon, iso, utcOffsetSec) : null);
  }
  return out;
}
