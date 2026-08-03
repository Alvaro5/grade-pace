// Print the projected finish for the bundled example courses with the app's
// exact defaults (mirrors gen-og.mjs's pipeline). Dev harness for measuring
// "headline moves" before/after an engine change — run it on main, run it on
// the branch, diff the two lines.
//
// Usage: npx tsx scripts/headline.mjs
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { Window } from "happy-dom";

const win = new Window();
globalThis.DOMParser = win.DOMParser;

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const {
  parseGpx,
  cumulativeDistances,
  resampleEven,
  smoothElevationByDistance,
  gradients,
  computeSplits,
} = await import("../src/lib/pacing.ts");

const fmt = (s) => {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = Math.round(s % 60);
  return `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
};

// App defaults: 6:00/km, VAM 750, gate 18%, terrain ×1.00, fade 2%/h.
for (const file of ["example-imperial-trail.gpx", "example-25-bosses.gpx"]) {
  const points = parseGpx(
    readFileSync(join(root, "public", file), "utf8"),
  );
  const resampled = resampleEven(points, cumulativeDistances(points), 10);
  const dists = resampled.dists;
  const smoothed = smoothElevationByDistance(resampled.points, dists, 30);
  const grades = gradients(smoothed, dists);

  const splits = computeSplits(dists, grades, 360, 750, 0.18, 1.0, 1000, 0.02);
  const finish = splits[splits.length - 1].elapsedSec;

  // Pure engine (terrain ×1.00, no fade) alongside, to separate model shape
  // from the knobs sitting on top of it.
  const raw = computeSplits(dists, grades, 360, 750, 0.18, 1, 1000, 0);
  const rawFinish = raw[raw.length - 1].elapsedSec;

  console.log(
    `${file}: finish ${fmt(finish)} (defaults) · pure engine ${fmt(rawFinish)}`,
  );
}
