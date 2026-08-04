// intervals.icu bridge — calibration without file juggling.
//
// intervals.icu is a free training platform that syncs FROM Garmin, COROS,
// Suunto, Polar, Wahoo and more, and exposes a per-user API key (Settings →
// Developer) over a CORS-open API. That combination makes it the one place a
// zero-backend app can pull a runner's recorded history from: no OAuth app
// registration, no client secret, no serverless middleman. (Strava-sourced
// activities are excluded from their API under Strava's terms; activities
// synced from the wearable platforms are fully available.)
//
// Auth is HTTP Basic with the literal username "API_KEY" and the key as the
// password. The key is the user's own credential for their own data and is
// sent only to intervals.icu, never anywhere else. `athlete/0` addresses
// the key's owner.
//
// The fetchers are thin; the parsing (`pointsFromStreams`) is pure and
// unit-tested, and deliberately tolerant of both stream response shapes
// seen in the wild (array of {type,data} and an object map) — this module
// cannot be live-verified without a real account, so it fails loud and
// typed instead of guessing.

import type { TrackPoint } from "./pacing";

export type IntervalsErrorCode = "auth" | "network" | "shape";

export class IntervalsError extends Error {
  readonly code: IntervalsErrorCode;
  constructor(code: IntervalsErrorCode, message: string) {
    super(message);
    this.code = code;
    this.name = "IntervalsError";
  }
}

export type IntervalsActivity = {
  id: string;
  name: string;
  startMs: number; // epoch ms (UTC start of the activity)
  distanceKm: number;
  movingSec: number;
  type: string;
};

const BASE = "https://intervals.icu/api/v1";

const authHeader = (apiKey: string) =>
  "Basic " + btoa(`API_KEY:${apiKey.trim()}`);

async function icuGet(
  path: string,
  apiKey: string,
  signal?: AbortSignal,
): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      headers: { Authorization: authHeader(apiKey) },
      signal,
    });
  } catch (err) {
    throw new IntervalsError("network", String(err));
  }
  if (res.status === 401 || res.status === 403) {
    throw new IntervalsError("auth", `HTTP ${res.status}`);
  }
  if (!res.ok) throw new IntervalsError("network", `HTTP ${res.status}`);
  return res.json();
}

// Recent run-type activities, newest first. Distance floor keeps treadmill
// blips and dog walks out of a list meant for calibration candidates.
export async function fetchIntervalsRuns(
  apiKey: string,
  daysBack = 120,
  signal?: AbortSignal,
): Promise<IntervalsActivity[]> {
  const oldest = new Date(Date.now() - daysBack * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const raw = await icuGet(
    `/athlete/0/activities?oldest=${oldest}`,
    apiKey,
    signal,
  );
  if (!Array.isArray(raw)) {
    throw new IntervalsError("shape", "activities: expected an array");
  }
  return raw
    .filter(
      (a): a is Record<string, unknown> =>
        !!a && typeof (a as Record<string, unknown>).type === "string",
    )
    .filter((a) => /run/i.test(a.type as string))
    .map((a) => ({
      id: String(a.id),
      name:
        typeof a.name === "string" && a.name.trim() ? a.name.trim() : "Run",
      startMs:
        Date.parse(String(a.start_date ?? a.start_date_local ?? "")) || 0,
      distanceKm: (Number(a.distance) || 0) / 1000,
      movingSec: Number(a.moving_time) || 0,
      type: a.type as string,
    }))
    .filter((a) => a.startMs > 0 && a.distanceKm >= 2)
    .sort((a, b) => b.startMs - a.startMs);
}

// Streams → timed TrackPoints, the exact shape the calibration engine eats.
// Accepts both response shapes: [{type, data}, …] and {time: [...]} /
// {time: {data: [...]}}. latlng entries can be null (GPS gaps) — those
// indexes are skipped across all streams so the arrays stay aligned.
export function pointsFromStreams(
  streams: unknown,
  startMs: number,
): TrackPoint[] {
  const get = (name: string): unknown[] | null => {
    if (Array.isArray(streams)) {
      const s = streams.find(
        (x) =>
          !!x && (x as Record<string, unknown>).type === name,
      ) as Record<string, unknown> | undefined;
      return Array.isArray(s?.data) ? (s.data as unknown[]) : null;
    }
    if (streams && typeof streams === "object") {
      const o = (streams as Record<string, unknown>)[name];
      if (Array.isArray(o)) return o;
      const d = (o as Record<string, unknown> | undefined)?.data;
      return Array.isArray(d) ? d : null;
    }
    return null;
  };

  const time = get("time");
  const latlng = get("latlng");
  const altitude = get("altitude");
  if (!time || !latlng) {
    throw new IntervalsError("shape", "missing time/latlng streams");
  }

  const points: TrackPoint[] = [];
  const n = Math.min(time.length, latlng.length);
  for (let i = 0; i < n; i++) {
    const t = time[i];
    const ll = latlng[i];
    if (typeof t !== "number" || !Array.isArray(ll) || ll.length < 2) continue;
    const [lat, lon] = ll as [unknown, unknown];
    if (typeof lat !== "number" || typeof lon !== "number") continue;
    const alt = altitude?.[i];
    points.push({
      lat,
      lon,
      ele: typeof alt === "number" ? alt : NaN,
      time: startMs + t * 1000,
    });
  }

  // Same discipline as parseGpx: forward-fill elevation gaps, refuse a track
  // with no elevation at all (grades are what calibration is FOR).
  let sawEle = false;
  let lastEle = 0;
  for (const p of points) {
    if (Number.isNaN(p.ele)) p.ele = lastEle;
    else {
      lastEle = p.ele;
      sawEle = true;
    }
  }
  if (points.length < 2 || !sawEle) {
    throw new IntervalsError("shape", "no usable GPS/altitude data");
  }
  return points;
}

export async function fetchIntervalsTrack(
  apiKey: string,
  activityId: string,
  startMs: number,
  signal?: AbortSignal,
): Promise<TrackPoint[]> {
  const raw = await icuGet(
    `/activity/${activityId}/streams?types=time,latlng,altitude`,
    apiKey,
    signal,
  );
  return pointsFromStreams(raw, startMs);
}
