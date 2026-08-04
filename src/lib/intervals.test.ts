import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fetchIntervalsRuns,
  IntervalsError,
  pointsFromStreams,
} from "./intervals";

const START = 1_750_000_000_000;

describe("pointsFromStreams", () => {
  const arrayShape = [
    { type: "time", data: [0, 10, 20, 30] },
    {
      type: "latlng",
      data: [
        [48.4, 2.6],
        [48.401, 2.6],
        null, // GPS gap — must be skipped, not zero-filled
        [48.402, 2.6],
      ],
    },
    { type: "altitude", data: [100, 110, 111, 105] },
  ];

  it("parses the array-of-streams shape into timed TrackPoints", () => {
    const pts = pointsFromStreams(arrayShape, START);
    expect(pts).toHaveLength(3); // the null latlng row dropped
    expect(pts[0]).toEqual({ lat: 48.4, lon: 2.6, ele: 100, time: START });
    expect(pts[2]).toEqual({
      lat: 48.402,
      lon: 2.6,
      ele: 105,
      time: START + 30_000,
    });
  });

  it("parses the object-map shape too", () => {
    const pts = pointsFromStreams(
      {
        time: [0, 5],
        latlng: {
          data: [
            [48.4, 2.6],
            [48.401, 2.61],
          ],
        },
        altitude: [90, 95],
      },
      START,
    );
    expect(pts).toHaveLength(2);
    expect(pts[1].ele).toBe(95);
    expect(pts[1].time).toBe(START + 5000);
  });

  it("forward-fills missing altitude samples", () => {
    const pts = pointsFromStreams(
      [
        { type: "time", data: [0, 10, 20] },
        {
          type: "latlng",
          data: [
            [48.4, 2.6],
            [48.401, 2.6],
            [48.402, 2.6],
          ],
        },
        { type: "altitude", data: [100, null, 120] },
      ],
      START,
    );
    expect(pts.map((p) => p.ele)).toEqual([100, 100, 120]);
  });

  it("refuses streams without altitude — grades are the whole point", () => {
    expect(() =>
      pointsFromStreams(
        [
          { type: "time", data: [0, 10] },
          {
            type: "latlng",
            data: [
              [48.4, 2.6],
              [48.401, 2.6],
            ],
          },
        ],
        START,
      ),
    ).toThrowError(expect.objectContaining({ code: "shape" }));
  });

  it("refuses a response with no usable streams", () => {
    expect(() => pointsFromStreams({ watts: [1, 2] }, START)).toThrowError(
      expect.objectContaining({ code: "shape" }),
    );
  });
});

describe("fetchIntervalsRuns", () => {
  afterEach(() => vi.unstubAllGlobals());

  const activity = (over: Record<string, unknown>) => ({
    id: 101,
    type: "Run",
    name: "Morning run",
    start_date: "2026-07-30T06:00:00Z",
    distance: 12_000,
    moving_time: 3600,
    ...over,
  });

  it("filters to runs, floors distance, sorts newest first", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => [
          activity({ id: 1, start_date: "2026-07-01T06:00:00Z" }),
          activity({ id: 2, type: "Ride" }), // wrong sport
          activity({ id: 3, distance: 900 }), // too short
          activity({ id: 4, type: "TrailRun", start_date: "2026-07-20T06:00:00Z" }),
        ],
      })),
    );
    const runs = await fetchIntervalsRuns("k3y");
    expect(runs.map((r) => r.id)).toEqual(["4", "1"]);
    expect(runs[0].distanceKm).toBeCloseTo(12, 5);
    // Basic auth with the documented literal username.
    const call = (fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(call[1].headers.Authorization).toBe("Basic " + btoa("API_KEY:k3y"));
  });

  it("maps 401/403 to an auth error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, status: 403, json: async () => ({}) })),
    );
    const err = await fetchIntervalsRuns("bad").catch((e) => e);
    expect(err).toBeInstanceOf(IntervalsError);
    expect(err.code).toBe("auth");
  });

  it("maps a non-array payload to a shape error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ error: "nope" }),
      })),
    );
    const err = await fetchIntervalsRuns("k").catch((e) => e);
    expect(err.code).toBe("shape");
  });

  it("maps a fetch rejection to a network error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    const err = await fetchIntervalsRuns("k").catch((e) => e);
    expect(err.code).toBe("network");
  });
});
