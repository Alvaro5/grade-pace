// Race-day weather: forecast fetch + heat adjustments. Pure module, no React.
//
// Product stance: weather is the one day-of factor a desk plan CAN know in
// advance, but only inside the forecast horizon (~16 days on Open-Meteo).
// Outside it the feature stays quiet with a countdown; inside it the forecast
// widens the SLOW end of the honest range (heat never makes you faster) and
// suggests a fluid bump. The central estimate never moves: a forecast is a
// risk, not a measurement.
//
// Privacy: the request carries a course midpoint rounded to 0.01° (~1 km) and
// the race date. Never track points, never a bounding box tighter than that.
// Open-Meteo is keyless and CORS-open; this is the app's third external
// runtime dependency (map tiles, Overpass, weather).

export type RaceWeather = {
  tMinC: number;
  tMaxC: number;
  precipProbPct: number | null; // max daily probability; null when the model has none
  windMaxKmh: number | null;
  // The course's real UTC offset on race day, resolved by the API from the
  // coordinates (timezone=auto). The browser cannot map lat/lon to a timezone,
  // so this is the only trustworthy offset we can get for a remote race, and
  // the daylight/headlamp maths uses it when it is available.
  utcOffsetSec: number | null;
};

// Open-Meteo serves ~16 days of daily forecast. Beyond that the UI shows a
// countdown instead of fabricating climatology.
export const FORECAST_HORIZON_DAYS = 16;

// Whole days from today to the date (both "YYYY-MM-DD"); negative = past.
// UTC arithmetic so DST transitions can't make a day count fractional.
export function daysUntil(dateISO: string, todayISO: string): number | null {
  const parse = (s: string) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
  };
  const a = parse(dateISO);
  const b = parse(todayISO);
  if (a === null || b === null) return null;
  return Math.round((a - b) / 86_400_000);
}

// Expected slowdown from heat, as a percent of moving time, from the daily
// max. Grounded in marathon/ultra field data (Ely 2007, El Helou 2012):
// recreational pace degrades roughly half a percent to a percent per °C once
// air max clears the mid-teens; we use 0.6%/°C above 16 °C, capped at 12%.
// Conservative middle, applied ONLY to the slow end of the range.
export const HEAT_ONSET_C = 16;
export const HEAT_PCT_PER_C = 0.6;
export const HEAT_PCT_CAP = 12;

export function heatSlowdownPct(tMaxC: number): number {
  if (!Number.isFinite(tMaxC)) return 0;
  return Math.min(HEAT_PCT_CAP, Math.max(0, (tMaxC - HEAT_ONSET_C) * HEAT_PCT_PER_C));
}

// Suggested extra drinking in the heat: +25 ml/h per °C above 18 °C, capped
// at +250 ml/h (sweat-rate guidance tops out; beyond that it's per-athlete).
// A suggestion in copy only — the app never moves the user's slider itself.
export function heatFluidBumpMlPerH(tMaxC: number): number {
  if (!Number.isFinite(tMaxC)) return 0;
  return Math.round(Math.min(250, Math.max(0, (tMaxC - 18) * 25)));
}

// The course's UTC offset, resolved from its coordinates.
//
// Why this exists separately from the forecast: a browser cannot map lat/lon
// to a timezone, so without this the daylight maths has to fall back to the
// VIEWER's device offset. That is right for someone planning a race in their
// own country and quietly wrong for anyone flying to one, which is a large
// share of ultra runners, and wrong in a way nothing on screen would reveal.
// The forecast already carries the offset, but only inside its 16-day horizon,
// and races are planned months out.
//
// Same privacy posture as the forecast: a midpoint rounded to 0.01° and
// nothing else. Returns null on any failure, and the caller keeps its device
// fallback, so this can only ever improve the answer.
export async function fetchUtcOffsetSec(
  lat: number,
  lon: number,
  fetchFn: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<number | null> {
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(2)}` +
    `&longitude=${lon.toFixed(2)}&timezone=auto&forecast_days=1`;
  try {
    const res = await fetchFn(url, { signal });
    if (!res.ok) return null;
    const data = (await res.json()) as { utc_offset_seconds?: number };
    return typeof data.utc_offset_seconds === "number"
      ? data.utc_offset_seconds
      : null;
  } catch {
    return null;
  }
}

// One daily-forecast call for the race date at a rounded midpoint.
// Returns null on any failure — the UI treats weather as strictly optional.
export async function fetchRaceWeather(
  lat: number,
  lon: number,
  dateISO: string,
  fetchFn: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<RaceWeather | null> {
  const rLat = lat.toFixed(2);
  const rLon = lon.toFixed(2);
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${rLat}&longitude=${rLon}` +
    `&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,wind_speed_10m_max` +
    `&timezone=auto&start_date=${dateISO}&end_date=${dateISO}`;
  try {
    const res = await fetchFn(url, { signal });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      utc_offset_seconds?: number;
      daily?: {
        temperature_2m_max?: (number | null)[];
        temperature_2m_min?: (number | null)[];
        precipitation_probability_max?: (number | null)[];
        wind_speed_10m_max?: (number | null)[];
      };
    };
    const tMax = data.daily?.temperature_2m_max?.[0];
    const tMin = data.daily?.temperature_2m_min?.[0];
    if (typeof tMax !== "number" || typeof tMin !== "number") return null;
    const precip = data.daily?.precipitation_probability_max?.[0];
    const wind = data.daily?.wind_speed_10m_max?.[0];
    return {
      tMaxC: tMax,
      tMinC: tMin,
      precipProbPct: typeof precip === "number" ? precip : null,
      windMaxKmh: typeof wind === "number" ? wind : null,
      utcOffsetSec:
        typeof data.utc_offset_seconds === "number"
          ? data.utc_offset_seconds
          : null,
    };
  } catch {
    return null; // network/abort/parse — all non-events for the plan
  }
}
