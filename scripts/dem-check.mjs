// Verify the DEM path against real terrain tiles: fetch terrarium tiles for
// the bundled courses, re-ground their elevation, and print file-vs-DEM D+
// and projected finish through the exact app pipeline. Uses sharp as the
// tile decoder (node has no canvas), which also proves the TileFetcher
// injection seam works.
//
// Usage: npx tsx scripts/dem-check.mjs [file.gpx ...]
import sharp from "sharp";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, basename } from "node:path";
import { Window } from "happy-dom";

const win = new Window();
globalThis.DOMParser = win.DOMParser;

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const {
  parseGpx,
  cumulativeDistances,
  resampleEven,
  smoothElevationByDistance,
  cumulativeGain,
  gradients,
  computeSplits,
} = await import("../src/lib/pacing.ts");
const { demElevations, demTileUrl } = await import("../src/lib/dem.ts");

const fetchTile = async (z, x, y) => {
  const res = await fetch(demTileUrl(z, x, y));
  if (!res.ok) throw new Error(`tile ${z}/${x}/${y}: HTTP ${res.status}`);
  const { data, info } = await sharp(Buffer.from(await res.arrayBuffer()))
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data, size: info.width };
};

const fmt = (s) => {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h}:${String(m).padStart(2, "0")}:${String(Math.round(s % 60)).padStart(2, "0")}`;
};

const files = process.argv.slice(2).length
  ? process.argv.slice(2)
  : [
      join(root, "public", "example-imperial-trail.gpx"),
      join(root, "public", "example-25-bosses.gpx"),
    ];

for (const file of files) {
  const points = parseGpx(readFileSync(file, "utf8"), true);
  const t0 = Date.now();
  const { eles, tiles } = await demElevations(points, fetchTile);
  const ms = Date.now() - t0;

  const run = (pts) => {
    const resampled = resampleEven(pts, cumulativeDistances(pts), 10);
    const smoothed = smoothElevationByDistance(resampled.points, resampled.dists, 30);
    const gain = cumulativeGain(smoothed.map((p) => p.ele), 5);
    const grades = gradients(smoothed, resampled.dists);
    const splits = computeSplits(resampled.dists, grades, 360, 750, 0.18, 1.0, 1000, 0.02);
    return { gain, finish: splits[splits.length - 1].elapsedSec };
  };

  const fileRes = run(points);
  const demRes = run(points.map((p, i) => ({ ...p, ele: eles[i] })));

  console.log(
    `${basename(file)}: ${tiles} tiles in ${ms} ms · ` +
      `D+ file ${Math.round(fileRes.gain)} m → DEM ${Math.round(demRes.gain)} m · ` +
      `finish ${fmt(fileRes.finish)} → ${fmt(demRes.finish)}`,
  );
}
