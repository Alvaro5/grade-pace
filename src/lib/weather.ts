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
  // "Feels like" daily max (Open-Meteo apparent temperature: humidity, wind
  // and radiation folded in). The heat model's input — a 30 °C humid day
  // punishes like a 37 °C dry one, and air temp alone can't see that.
  feelsMaxC: number | null;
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

// Expected slowdown from heat, as a percent of moving time. Two evidence-
// backed refinements over the old flat 0.6%/°C (Ely 2007 quartiles,
// El Helou 2012's 1.79M performances, Running Writings' 2025 reanalysis):
// - The slope SCALES WITH PACE. Elites lose ~0.2%/°C; converted pace-band
//   field data gives ~0.9-1.0%/°C by 8:00/mile. Linear between 3:30/km and
//   5:00/km, then SATURATED — there is no data slower, so the curve stops
//   rather than extrapolates. Slower runners (most trail runners) now get
//   the penalty the field data actually shows for them.
// - The input is the FEELS-LIKE max when available (apparent temperature:
//   humidity/wind/radiation), since Ely's axis was WBGT, not dry air.
// - Cap dropped 12% → 8%: the largest well-sourced marathon estimate.
// Applied ONLY to the slow end of the range, as before.
export const HEAT_ONSET_C = 16;
export const HEAT_PCT_CAP = 8;
export const HEAT_SLOPE_MIN = 0.2; // %/°C at ≤3:30/km
export const HEAT_SLOPE_MAX = 1.0; // %/°C at ≥5:00/km

export function heatSlopePctPerC(paceSecPerKm: number): number {
  const lo = 210; // 3:30/km
  const hi = 300; // 5:00/km
  if (!Number.isFinite(paceSecPerKm)) return HEAT_SLOPE_MAX;
  const t = Math.min(1, Math.max(0, (paceSecPerKm - lo) / (hi - lo)));
  return HEAT_SLOPE_MIN + t * (HEAT_SLOPE_MAX - HEAT_SLOPE_MIN);
}

export function heatSlowdownPct(
  feelsMaxC: number,
  paceSecPerKm: number = 300,
): number {
  if (!Number.isFinite(feelsMaxC)) return 0;
  return Math.min(
    HEAT_PCT_CAP,
    Math.max(0, (feelsMaxC - HEAT_ONSET_C) * heatSlopePctPerC(paceSecPerKm)),
  );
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
    `&daily=temperature_2m_max,temperature_2m_min,apparent_temperature_max,precipitation_probability_max,wind_speed_10m_max` +
    `&timezone=auto&start_date=${dateISO}&end_date=${dateISO}`;
  try {
    const res = await fetchFn(url, { signal });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      utc_offset_seconds?: number;
      daily?: {
        temperature_2m_max?: (number | null)[];
        temperature_2m_min?: (number | null)[];
        apparent_temperature_max?: (number | null)[];
        precipitation_probability_max?: (number | null)[];
        wind_speed_10m_max?: (number | null)[];
      };
    };
    const tMax = data.daily?.temperature_2m_max?.[0];
    const tMin = data.daily?.temperature_2m_min?.[0];
    if (typeof tMax !== "number" || typeof tMin !== "number") return null;
    const feels = data.daily?.apparent_temperature_max?.[0];
    const precip = data.daily?.precipitation_probability_max?.[0];
    const wind = data.daily?.wind_speed_10m_max?.[0];
    return {
      tMaxC: tMax,
      tMinC: tMin,
      feelsMaxC: typeof feels === "number" ? feels : null,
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
