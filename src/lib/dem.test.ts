import { describe, it, expect } from "vitest";
import {
  DEM_MAX_TILES,
  DEM_TILE_SIZE,
  DemError,
  demElevations,
  demTileUrl,
  mercatorPixel,
  sampleTile,
  terrariumElevation,
  type TilePixels,
} from "./dem";

describe("mercatorPixel", () => {
  it("puts the origin at the center of the world at z0", () => {
    const { x, y } = mercatorPixel(0, 0, 0);
    expect(x).toBeCloseTo(128, 6);
    expect(y).toBeCloseTo(128, 6);
  });

  it("scales with zoom", () => {
    const { x, y } = mercatorPixel(0, 0, 3);
    expect(x).toBeCloseTo(128 * 8, 6);
    expect(y).toBeCloseTo(128 * 8, 6);
  });

  it("maps west/north to smaller pixel values", () => {
    const paris = mercatorPixel(48.85, 2.35, 10);
    const london = mercatorPixel(51.5, -0.12, 10);
    expect(london.x).toBeLessThan(paris.x);
    expect(london.y).toBeLessThan(paris.y);
  });

  it("survives pole latitudes without producing Infinity", () => {
    expect(Number.isFinite(mercatorPixel(90, 0, 5).y)).toBe(true);
    expect(Number.isFinite(mercatorPixel(-90, 0, 5).y)).toBe(true);
  });
});

describe("terrariumElevation", () => {
  it("decodes the documented anchors", () => {
    expect(terrariumElevation(0, 0, 0)).toBe(-32768); // encoding floor
    expect(terrariumElevation(128, 0, 0)).toBe(0); // sea level
    expect(terrariumElevation(129, 134, 64)).toBeCloseTo(390.25, 6);
  });
});

// A tiny synthetic tile: size×size RGBA pixels whose elevation is set directly.
function tileOf(eles: number[][], size: number): TilePixels {
  const data = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const v = eles[y][x] + 32768;
      const i = (y * size + x) * 4;
      data[i] = Math.floor(v / 256);
      data[i + 1] = Math.floor(v % 256);
      data[i + 2] = Math.round((v % 1) * 256);
      data[i + 3] = 255;
    }
  }
  return { data, size };
}

describe("sampleTile", () => {
  const tile = tileOf(
    [
      [100, 200],
      [300, 400],
    ],
    2,
  );

  it("hits pixel centers exactly", () => {
    expect(sampleTile(tile, 0.5, 0.5)).toBeCloseTo(100, 4);
    expect(sampleTile(tile, 1.5, 0.5)).toBeCloseTo(200, 4);
    expect(sampleTile(tile, 0.5, 1.5)).toBeCloseTo(300, 4);
  });

  it("interpolates bilinearly between centers", () => {
    expect(sampleTile(tile, 1, 1)).toBeCloseTo(250, 4); // mean of all four
    expect(sampleTile(tile, 1, 0.5)).toBeCloseTo(150, 4); // top edge midpoint
  });

  it("clamps at tile borders instead of reading out of bounds", () => {
    expect(sampleTile(tile, 0, 0)).toBeCloseTo(100, 4);
    expect(sampleTile(tile, 2, 2)).toBeCloseTo(400, 4);
  });
});

describe("demElevations", () => {
  // Points straddling the tile border at lon 0 (z1: tiles 0 and 1 in x).
  const west = { lat: 0, lon: -10 };
  const east = { lat: 0, lon: 10 };

  it("fetches each covering tile once and samples per point", async () => {
    const calls: string[] = [];
    const flat = (ele: number) =>
      tileOf(
        Array.from({ length: DEM_TILE_SIZE }, () =>
          Array.from({ length: DEM_TILE_SIZE }, () => ele),
        ),
        DEM_TILE_SIZE,
      );
    const fetcher = async (z: number, x: number, y: number) => {
      calls.push(`${z}/${x}/${y}`);
      return x === 0 ? flat(111) : flat(222);
    };

    const { eles, tiles } = await demElevations(
      [west, east, west],
      fetcher,
      1,
    );
    expect(tiles).toBe(2);
    // lat 0 sits exactly on the z1 row boundary (global pixel y = 256), so
    // both points land in tile row 1.
    expect(calls.sort()).toEqual(["1/0/1", "1/1/1"]);
    expect(eles[0]).toBeCloseTo(111, 4);
    expect(eles[1]).toBeCloseTo(222, 4);
    expect(eles[2]).toBeCloseTo(111, 4);
  });

  it("refuses a course that would span too many tiles", async () => {
    // One point per tile across the world at a zoom that guarantees overflow.
    const points = Array.from({ length: DEM_MAX_TILES + 1 }, (_, i) => ({
      lat: 0,
      lon: -179 + (358 * i) / DEM_MAX_TILES,
    }));
    await expect(
      demElevations(points, async () => tileOf([[0]], 1), 10),
    ).rejects.toMatchObject({ code: "too-large" });
  });

  it("wraps a failed tile fetch in a DemError", async () => {
    const failing = async () => {
      throw new Error("HTTP 503");
    };
    const err = await demElevations([west], failing, 1).catch((e) => e);
    expect(err).toBeInstanceOf(DemError);
    expect(err.code).toBe("fetch-failed");
  });
});

describe("demTileUrl", () => {
  it("targets the terrarium bucket", () => {
    expect(demTileUrl(14, 8298, 5637)).toBe(
      "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/14/8298/5637.png",
    );
  });
});
