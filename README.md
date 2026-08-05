# GradePace

**Grade-adjusted pacing plans for trail races.** Upload a course GPX, get a
per-kilometer plan that knows steep climbs are power-hikes, not runs, and an
honest finish *range* instead of a false-precision single number. Everything
runs in your browser. Your GPX never leaves your device.

[![CI](https://github.com/Alvaro5/grade-pace/actions/workflows/ci.yml/badge.svg)](https://github.com/Alvaro5/grade-pace/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-10b981)](./LICENSE)
[![Live demo](https://img.shields.io/badge/live-gradepace.vercel.app-10b981)](https://gradepace.vercel.app)
[![Client-side only](https://img.shields.io/badge/backend-none-1f2937)](#how-it-works)

### **[▸ Open the live app](https://gradepace.vercel.app)** &nbsp;·&nbsp; no signup, no upload, load an example and go

<p align="center">
  <a href="https://gradepace.vercel.app">
    <img src="docs/screenshots/profile.png" width="840"
         alt="Elevation profile of the Imperial Trail, colored by what you will do on each section: blue descents, green runnable, amber climbs, rose power-hikes, with R1-R3 aid-station lines and C1-C7 key-climb markers.">
  </a>
</p>

---

## Why GradePace

Most pace planners assume you run every hill. On real trails, steep climbs are
power-hikes, and pretending otherwise makes every plan wrong from the first big
wall. GradePace is built around three ideas the mainstream tools skip:

- **Power-hikes are planned, not ignored.** Above a transition grade (default
  18%), iso-effort running is physically unavailable, so the plan switches to
  hiking at a fixed vertical speed (VAM). The elevation profile is colored by
  what you'll actually *do* — descent, runnable, climb, power-hike.
- **Self-calibration instead of guessed knobs.** Upload a run you recorded and
  GradePace inverts its own model against it: it *measures* your personal terrain
  factor (with stopped time filtered out) rather than asking you to invent one.
  Runs can also come straight from [intervals.icu](https://intervals.icu) (free,
  syncs from Garmin, COROS, Suunto and Polar) with one pasted API key — no file
  export. Route exports with synthetic timestamps are detected and refused. This
  is the moat — Strava has the data to self-calibrate and doesn't.
- **Honest uncertainty.** Pre-race prediction can't beat day-of biology (sleep,
  heat, and fueling swing a 70 km race by 20–40 min). The finish is shown as a
  range — −8%/+10% uncalibrated, −5%/+7% once calibrated — with the model's
  central estimate in the middle. The range also widens with the share of the
  course steeper than ±10%, because that is where flat-pace scaling is
  documented to lose its grip (Lemire 2021/22). Admitting uncertainty is more
  state of the art, not less.

The [Minetti (2002)](https://doi.org/10.1152/japplphysiol.01177.2001) energy-cost
model is the foundation — with one correction: on descents, the lab treadmill
curve says you run a −20% grade at twice your flat speed, which nobody does
outdoors. GradePace prices descents with a curve shaped like
[Strava's GAP research](https://medium.com/strava-engineering/an-improved-gap-model-8b07ae8886c3)
(HR-derived from ~6M real runs: the benefit peaks near −9% and is gone by
−18%), corroborated by treadmill studies
([Lemire 2021](https://pmc.ncbi.nlm.nih.gov/articles/PMC8281813/)). Climbs stay
pure Minetti. The calibration layer is the product.

## See it

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/projection.png" alt="Stat cards: distance 68.75 km, elevation gain 1,193 m, power-hike 0.98 km, projected finish 7:43:26, expect 7:06 to 8:30, with a pace-sensitivity row and a note that a flat-pace calculator would promise 6:52."></td>
    <td width="50%"><img src="docs/screenshots/map.png" alt="Course map on a topographic basemap with the route colored by grade, numbered distance markers, amber aid-station markers, a checkered finish flag, and a Replay the race control."></td>
  </tr>
  <tr>
    <td>An <b>honest finish range</b>, a pace-sensitivity row, and the naive-planner contrast: "a flat-pace calculator would promise 6:52. This course makes it 7:43."</td>
    <td>A <b>grade-colored course map</b> (terrain / satellite / hybrid) with numbered distance markers, aid stations, opt-in POIs, and an animated race replay.</td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/climbs.png" alt="Key climbs table listing seven climbs C1 to C7 with start km, length, D+, average grade, climb time, target VAM, and projected arrival time."></td>
    <td><img src="docs/screenshots/nutrition.png" alt="Nutrition plan table with carbs, fluids, sodium and calories for each segment between aid stations, an optional caffeine rate, and totals."></td>
  </tr>
  <tr>
    <td>The <b>key climbs</b>, C1..C7, where the race is decided: length, D+, average grade, the time each one takes, and when you'll hit it.</td>
    <td>A <b>nutrition plan</b> sizing carbs, fluids, sodium (and optional caffeine) per segment by projected time, not distance.</td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/splits.png" alt="Per-kilometer splits table showing grade, D+, hike fraction, target pace, and elapsed plus wall-clock time."></td>
    <td><img src="docs/screenshots/flyover.png" alt="Hand-rolled 3D flyover: the course as a grade-colored ribbon floating above its ground shadow, with aid-station labels."></td>
  </tr>
  <tr>
    <td><b>Per-km (or per-mile) splits</b>: target pace, climb, hike share, elapsed and wall-clock time, all consistent with the projected finish.</td>
    <td>A hand-rolled <b>3D flyover</b> of the course (no three.js, ~5 kB) in the same grade colors, for studying the route before race day.</td>
  </tr>
</table>

Race logistics are part of the plan: a stop time per aid station (with
per-station overrides — `33(8)` means 8 minutes at that one), cutoff-barrier
warnings, wall-clock ETAs from your start time, and, within 16 days of your
race date, a race-day forecast that widens the slow end of the range when heat
is coming and suggests a fluid bump. The heat penalty runs on the feels-like
temperature (humidity counts) and scales with your pace: field data says a hot
day costs a mid-packer several times what it costs an elite, so it does here
too.

Set a race date and a start time and the plan also tells you **which kilometres
you run in the dark**: sunrise, sunset, and the headlamp window, shaded on the
elevation profile. It is closed-form astronomy rather than an API, so it works
months out, and it uses civil twilight rather than sunset, because that is when
you actually stop seeing the trail.

You can also run the model **backwards**. Type a goal finish and GradePace
solves the same engine for the flat pace that gets you there on that course —
or tells you the goal is out of reach and what the climbs alone cost, since
above the hike gate the time does not shrink no matter how fast you run. Miss a
cutoff and the warning says what pace would have made it. And if you don't know
your flat pace at all, enter a road race you have run: Riegel's endurance curve
projects it to your race distance.

Elevation itself is checkable: one click re-grounds the course on a 10–25 m
terrain model (free AWS terrain tiles, fetched as ~2 km map squares, never
your track), shows the D+ change, and lets you revert. Files with no
elevation at all, which used to be a dead end, get offered the same fix. A
caution appears when the model disagrees a lot with the file, because short
sharp hills can be invisible to a 25 m grid: trust a barometric recording
over the model on courses like the 25 Bosses.

You can share a plan as an image, a link that carries your settings, a
printable race-day PDF (which includes a **cut-out pace band** of round
distances and aid stations, times and clock, ready to tape to a bottle), or a
watch-ready GPX whose waypoints carry your
projected ETAs. The interface speaks English, French, Spanish, German, and
Italian.

## How it works

1. **Parse** — `<trkpt>` (or `<rtept>` fallback) → lat/lon/ele, plus optional
   timestamps for the calibration path.
2. **Distance** — cumulative Haversine.
3. **Resample** — even 10 m stations (kills gradient spikes from near-coincident
   GPS fixes).
4. **Smooth** — centered moving average over a fixed 30 m *physical* window.
5. **Gradient** — Δelevation / Δdistance per segment; D+ via a 5 m hysteresis
   deadband (density-stable, noise-robust).
6. **Cost → pace** — climbs use the Minetti energy-cost polynomial (clamped to
   its validated ±45% range); descents use a Strava-GAP-shaped correction
   (minimum cost ≈0.86 near −9.6%, back above flat cost by −20%), since the
   lab curve overstates real downhill speed. The ratio scales your flat pace;
   above the transition grade, segments hard-switch to power-hiking at fixed
   VAM.
7. **Fade** — past 4 h, a fixed 2%/h late-race fade applies, weighted by
   gradient: descents absorb 1.4× of it and climbs only 0.6×, matching the
   16,518-athlete UTMB/CCC/Javelina finding that second-half slowdown
   concentrates on downhills (quads, not lungs).
8. **Plan** — aggregate into km or mile splits, project the finish, wrap it in the
   uncertainty range.

Calibration inverts the same forward model: predicted total (at terrain ×1.00) vs.
your actual *moving* time → a measured terrain factor, applied with one click.

## Getting started

```sh
npm install
npm run dev      # local dev server
npm run build    # production build (also what CI runs)
npm run test     # engine + app tests (Vitest, 158 tests)
npm run lint
```

Useful scripts (run with `npx tsx` — the engine uses extensionless TS imports):

```sh
npx tsx scripts/gen-og.mjs                              # regenerate og.png from the live share card
npx tsx scripts/render-card-preview.mjs a.gpx out.png   # preview the share card for any course
npx tsx scripts/headline.mjs                            # projected finishes at app defaults (before/after diffs)
npx tsx scripts/dem-check.mjs [a.gpx ...]               # file vs terrain-model elevation on real tiles
node scripts/calibrate-scan.ts efforts/*.gpx            # fit terrain factors across recorded runs
node scripts/prior-scan.ts efforts/*.gpx                # course-signal vs factor analysis (negative result)
```

## Project structure

```text
src/
  lib/pacing.ts        Pure engine: parse, distance, resample, smoothing,
                       gradients, Minetti cost, splits, moving time,
                       calibration fit, finish range. No React. Unit-tested.
  lib/format.ts        Time/pace formatters shared by UI and share card.
  lib/shareCard.ts     Shareable plan image as a self-contained SVG.
  lib/rasterize.ts     SVG → PNG in the browser.
  lib/gradeColor.ts    Shared grade→color scale (chart + map + share card).
  lib/dem.ts           Terrain-model elevation: terrarium tile math, decode,
                       bilinear sampling (keyless AWS terrain tiles).
  lib/intervals.ts     intervals.icu bridge: recent runs + activity streams
                       with the user's own API key, for calibration.
  lib/basemaps.ts      Basemap catalog: terrain / standard / satellite / hybrid.
  lib/pois.ts          Overpass POIs (water, toilets, viewpoints): bbox query,
                       endpoint race, client-side route-corridor filter.
  lib/nutrition.ts     Nutrition plan: hourly carb/fluid/sodium targets applied
                       to each projected segment between aid stations.
  lib/logistics.ts     Race logistics: aid-station dwell time (per-station
                       overrides), wall-clock ETAs, cutoff-barrier warnings.
  lib/weather.ts       Race-day forecast (Open-Meteo) + heat adjustments:
                       slow-end range widening and a fluid-bump suggestion.
  lib/sun.ts           Sunrise/sunset/civil twilight (closed form, no API) and
                       the dark stretches of a race timeline.
  lib/course.ts        Course character: km-effort, difficulty band, mean
                       elevation and the altitude slowdown.
  lib/goal.ts          The model backwards: goal-time solver (bisection on the
                       forward engine) and a flat pace from a road result.
  lib/persistence.ts   Local save/restore of the last uploaded plan.
  lib/planSheet.ts     Printable race-day plan sheet (stats, profile, aid ETAs,
                       nutrition, full pacing table) for the PDF export.
  lib/planGpx.ts       Watch-ready GPX export: course track + aid waypoints
                       named with projected ETAs.
  lib/climbs.ts        Named-climb detection (hysteresis, relative dip
                       tolerance) behind the Key climbs card.
  lib/raceCompare.ts   Post-race check: recorded race vs the plan, drift
                       series and worst-stretch locator.
  lib/pseudo3d.ts      Projection math for the hand-rolled 3D course flyover
                       (orthographic camera, auto vertical exaggeration).
  App.tsx              UI: upload, effort inputs, calibration, share, table.
  ElevationChart.tsx   Grade-colored profile, hand-rolled SVG (lazy chunk).
  CourseMap.tsx        Map with the grade-colored route, aid stations, basemap
                       switcher, scale bar, opt-in POI overlay (lazy Leaflet).
  ErrorBoundary.tsx    Styled fallback instead of a white screen.
```

## Tech

Vite + React 19 + TypeScript, Tailwind v4, Leaflet, a hand-rolled SVG
chart, Vitest + Playwright. Installable PWA (the app shell works offline).
Client-side only — no backend, no database, no auth. Deployed on Vercel,
auto-deploy from `main`. The pure engine in `src/lib/pacing.ts` is the asset;
its Minetti anchors, clamp, and split invariants are locked by tests.

## Status & roadmap

Active development. Current technical state, decisions, and roadmap live in
[STATUS.md](./STATUS.md).

## Contributing

Issues and PRs welcome — see [CONTRIBUTING.md](./CONTRIBUTING.md). The short
version: keep the engine pure and tested, verify against reality (known race
lengths, published D+, the Minetti paper), and prefer honest uncertainty over
false precision.

## License

[MIT](./LICENSE) © Alvaro Serero

---

Built by [Alvaro Serero](https://x.com/AlvaroSerero) for his own race in the
Fontainebleau forest. If GradePace helps you plan yours, a ⭐ is appreciated.
