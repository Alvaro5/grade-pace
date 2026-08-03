// DEM elevation correction — terrarium-encoded terrain tiles.
//
// Source: the AWS Open Data "Terrain Tiles" bucket (Mapzen heritage) —
// keyless, free, CORS-open PNG tiles whose RGB channels encode elevation:
//   elevation = R × 256 + G + B / 256 − 32768   (meters)
// The dataset merges the best available DEM per region (3DEP ~10 m in the
// US, EU-DEM 25 m in Europe, SRTM elsewhere), which is exactly the trade we
// want: GPS elevation from a phone is noise; a 10–25 m DEM re-grounds the
// track and makes gradients (the engine's core input) trustworthy.
//
// Privacy: fetching a tile reveals only a ~2–5 km map square — the same
// granularity the basemap tiles already expose when the course map renders —
// never the track itself. Sampling and interpolation all happen client-side.
//
// Pure math + an injectable tile fetcher, so everything except the actual
// PNG decode is unit-testable without a browser. The browser fetcher lives
// at the bottom (fetch → createImageBitmap → canvas → RGBA), mirroring how
// pois.ts owns its Overpass calls.

export const DEM_ZOOM = 14; // ~9.6 m/px at the equator — finer than any source DEM
export const DEM_TILE_SIZE = 256;
// A 200 km point-to-point course crosses ~90 tiles at z14 worst case; the cap
// exists so a corrupt file spanning a continent fails fast, like the POI
// overlay's bbox area guard.
export const DEM_MAX_TILES = 128;

export type DemErrorCode = "too-large" | "fetch-failed";

export class DemError extends Error {
  readonly code: DemErrorCode;
  constructor(code: DemErrorCode, message: string) {
    super(message);
    this.code = code;
    this.name = "DemError";
  }
}

// RGBA pixel buffer of one decoded tile (row-major, 4 bytes per pixel).
export type TilePixels = {
  data: Uint8ClampedArray | Uint8Array;
  size: number;
};

export type TileFetcher = (
  z: number,
  x: number,
  y: number,
) => Promise<TilePixels>;

export const demTileUrl = (z: number, x: number, y: number) =>
  `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;

// Web-mercator position in GLOBAL pixel coordinates at zoom z (256 px/tile).
// Latitude is clamped to the mercator singularity so a corrupt ±90° point
// yields an edge pixel instead of Infinity.
export function mercatorPixel(
  lat: number,
  lon: number,
  z: number,
): { x: number; y: number } {
  const scale = DEM_TILE_SIZE * 2 ** z;
  const x = ((lon + 180) / 360) * scale;
  const s = Math.min(0.9999, Math.max(-0.9999, Math.sin((lat * Math.PI) / 180)));
  const y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * scale;
  return { x, y };
}

export function terrariumElevation(r: number, g: number, b: number): number {
  return r * 256 + g + b / 256 - 32768;
}

// Bilinear elevation sample at a continuous pixel position inside one tile
// (px, py in [0, size]). Pixels are point samples at their centers, so the
// half-pixel shift puts (0.5, 0.5) exactly on pixel (0, 0). Clamped at tile
// edges rather than reaching into the neighbor tile: the worst case is a
// half-pixel (~5 m at z14) flattening right at a border — far below the
// 10–25 m resolution of the source data, and not worth quadrupling fetches.
export function sampleTile(tile: TilePixels, px: number, py: number): number {
  const n = tile.size;
  const d = tile.data;
  const at = (ix: number, iy: number) => {
    const i = (iy * n + ix) * 4;
    return terrariumElevation(d[i], d[i + 1], d[i + 2]);
  };
  const cx = Math.min(Math.max(px - 0.5, 0), n - 1);
  const cy = Math.min(Math.max(py - 0.5, 0), n - 1);
  const x0 = Math.min(Math.floor(cx), n - 2);
  const y0 = Math.min(Math.floor(cy), n - 2);
  const fx = cx - x0;
  const fy = cy - y0;
  const top = at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx;
  const bot = at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx;
  return top * (1 - fy) + bot * fy;
}

// DEM elevation for every point: group points by covering tile, fetch each
// tile once (in parallel), bilinear-sample. Returns the elevations plus the
// tile count (analytics wants to know how big real courses run).
export async function demElevations(
  points: { lat: number; lon: number }[],
  fetchTile: TileFetcher,
  z: number = DEM_ZOOM,
): Promise<{ eles: number[]; tiles: number }> {
  const need = new Map<string, { tx: number; ty: number }>();
  const locs = points.map((p) => {
    const { x, y } = mercatorPixel(p.lat, p.lon, z);
    const tx = Math.floor(x / DEM_TILE_SIZE);
    const ty = Math.floor(y / DEM_TILE_SIZE);
    need.set(`${tx}/${ty}`, { tx, ty });
    return { tx, ty, px: x - tx * DEM_TILE_SIZE, py: y - ty * DEM_TILE_SIZE };
  });
  if (need.size > DEM_MAX_TILES) {
    throw new DemError(
      "too-large",
      `course spans ${need.size} tiles (max ${DEM_MAX_TILES})`,
    );
  }

  const tiles = new Map<string, TilePixels>();
  try {
    await Promise.all(
      [...need.entries()].map(async ([key, { tx, ty }]) => {
        tiles.set(key, await fetchTile(z, tx, ty));
      }),
    );
  } catch (err) {
    throw new DemError("fetch-failed", String(err));
  }

  return {
    eles: locs.map((l) => sampleTile(tiles.get(`${l.tx}/${l.ty}`)!, l.px, l.py)),
    tiles: need.size,
  };
}

// Browser tile fetcher: PNG bytes → RGBA via createImageBitmap + canvas.
// Kept out of demElevations so tests can inject synthetic pixels; kept in
// this module so the URL, the decode, and the encoding contract live in one
// place. The caller owns the AbortSignal (same pattern as the POI fetch) —
// aborting cancels every in-flight tile.
export function makeBrowserTileFetcher(signal?: AbortSignal): TileFetcher {
  return async (z, x, y) => {
    const res = await fetch(demTileUrl(z, x, y), { signal });
    if (!res.ok) throw new Error(`tile ${z}/${x}/${y}: HTTP ${res.status}`);
    const bmp = await createImageBitmap(await res.blob());
    const canvas =
      typeof OffscreenCanvas !== "undefined"
        ? new OffscreenCanvas(bmp.width, bmp.height)
        : (() => {
            const c = document.createElement("canvas");
            c.width = bmp.width;
            c.height = bmp.height;
            return c;
          })();
    const ctx = canvas.getContext("2d") as CanvasRenderingContext2D | null;
    if (!ctx) throw new Error("no 2d canvas context for tile decode");
    ctx.drawImage(bmp, 0, 0);
    const img = ctx.getImageData(0, 0, bmp.width, bmp.height);
    bmp.close?.();
    return { data: img.data, size: bmp.width };
  };
}
