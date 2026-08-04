import { expect, test } from "@playwright/test";

// A drinking-water node sitting exactly on the Imperial course (its first
// track point), so the corridor filter must keep it.
const OVERPASS_FIXTURE = {
  elements: [
    {
      type: "node",
      lat: 48.43198,
      lon: 2.68463,
      tags: { amenity: "drinking_water", name: "Fontaine du départ" },
    },
  ],
};

test.beforeEach(async ({ context }) => {
  // Determinism: no real tiles, no analytics, no real Overpass.
  await context.route(
    /opentopomap|arcgisonline|openstreetmap\.org|umami/,
    (route) => route.abort(),
  );
  // The export sheet auto-calls print(); a native dialog would hang headless.
  await context.addInitScript(() => {
    window.print = () => {};
  });
});

test("auto-loads the example and renders the full dashboard", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByText("Projected finish")).toBeVisible();
  await expect(page.getByText("Elevation gain")).toBeVisible();
  await expect(page.getByText("Example", { exact: true })).toBeVisible();
  // Splits table rendered with rows.
  expect(await page.locator("table tbody tr").count()).toBeGreaterThan(5);
});

test("Export PDF opens the printable plan sheet", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("Projected finish")).toBeVisible();
  const popupPromise = page.waitForEvent("popup");
  await page.getByRole("button", { name: "Export PDF" }).click();
  const popup = await popupPromise;
  await popup.waitForLoadState("domcontentloaded");
  await expect(popup).toHaveTitle(/GradePace/);
  await expect(popup.getByText("Pacing table")).toBeVisible();
});

test("POI toggle fetches and pins points of interest", async ({ page }) => {
  // All Overpass mirrors answer with the fixture (the app races them).
  await page.route(/interpreter|overpass/, (route) =>
    route.fulfill({ json: OVERPASS_FIXTURE }),
  );
  await page.goto("/");
  await expect(page.getByText("Projected finish")).toBeVisible();
  // Wait for the lazy Leaflet chunk: the basemap select appears with it.
  await expect(page.getByLabel("Map style")).toBeVisible();
  const markers = page.locator(".leaflet-marker-icon");
  const before = await markers.count();
  await page.getByRole("button", { name: "Points of interest" }).click();
  await expect(async () => {
    expect(await markers.count()).toBeGreaterThan(before);
  }).toPass({ timeout: 15_000 });
});

test("race replay animates a dot with a live readout", async ({ page }) => {
  await page.goto("/#rav=17,33,47&st=8:00");
  await expect(page.getByText("Projected finish")).toBeVisible();
  await expect(page.getByLabel("Map style")).toBeVisible();
  await page.getByRole("button", { name: /Replay the race/ }).click();
  // The readout chip fills and advances as the dot runs the course.
  const readout = page
    .locator("span.tabular-nums", { hasText: /km|mi/ })
    .first();
  await expect(readout).toBeVisible();
  const t1 = await readout.textContent();
  await page.waitForTimeout(2500);
  const t2 = await readout.textContent();
  expect(t1).toMatch(/km|mi/); // en-US locale renders miles
  expect(t2).not.toBe(t1); // it moved
  // Wall-clock present because a start time is set.
  expect(t2).toMatch(/\d{2}:\d{2}/);
  await page.getByRole("button", { name: /Stop replay/ }).click();
});

test("daylight: a race date and start time shade the night on the profile", async ({
  page,
}) => {
  // 19 Sep 2026 is far outside the 16-day forecast horizon, so this exercises
  // the closed-form path with no network at all. A 06:00 start at
  // Fontainebleau in September begins about an hour before civil dawn.
  await page.goto("/#st=6:00&rd=2026-09-19");
  await expect(page.getByText("Projected finish")).toBeVisible();
  await expect(page.getByText("Daylight", { exact: true })).toBeVisible();
  await expect(page.getByText(/Sunrise \d{2}:\d{2}, sunset \d{2}:\d{2}/)).toBeVisible();
  // The headlamp window is stated, and the legend names the band it draws.
  await expect(page.getByText(/Headlamp/)).toBeVisible();
  await expect(page.getByText("night", { exact: true })).toBeVisible();
  // The profile is a lazy chunk: wait for it to actually draw before looking
  // for the band it should be drawing behind.
  const band = page.locator("svg rect[fill='#6366f1'], svg rect[fill='#4f46e5']");
  await expect(band.first()).toBeAttached({ timeout: 15_000 });
  expect(Number(await band.first().getAttribute("width"))).toBeGreaterThan(10);
});

test("goal solver: a goal time produces a pace that reproduces it", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByText("Projected finish")).toBeVisible();
  await page.getByLabel("Goal finish").fill("9:00");
  await expect(page.getByText(/Needs \d+:\d\d\/(km|mi) on the flat/)).toBeVisible();
  await page.getByRole("button", { name: "Use it" }).click();
  // Applying the solved pace must land the plan on the goal (floored pace, so
  // at or just under 9:00 and never past it).
  const finish = page.locator("div", { hasText: /^\d:\d\d:\d\d$/ }).last();
  await expect(finish).toHaveText(/^8:5\d:\d\d$|^9:00:00$/);
});

test("3D flyover renders a rotating course ribbon", async ({ page }) => {
  await page.goto("/#rav=17,33,47");
  await expect(page.getByText("Projected finish")).toBeVisible();
  await page.getByRole("button", { name: "3D", exact: true }).click();
  const overlay = page.locator("body > div.fixed");
  await expect(overlay.getByText("3D flyover")).toBeVisible();
  // The ribbon paths get real geometry once the rAF loop draws…
  const path = overlay.locator("svg path").nth(2);
  await expect(path).toHaveAttribute("d", /M.+L.+/);
  // …and the auto-orbit keeps changing it.
  const d1 = await path.getAttribute("d");
  await page.waitForTimeout(800);
  expect(await path.getAttribute("d")).not.toBe(d1);
  await page.keyboard.press("Escape");
  await expect(overlay).toHaveCount(0);
});

test("DEM correction re-grounds elevation and can be reverted", async ({
  page,
}) => {
  // A flat 200 m terrarium tile: elevation = R×256 + G + B/256 − 32768, so
  // (128, 200, 0) encodes exactly 200 m everywhere. Correcting against it
  // must flatten the course (D+ → 0), which exercises the full path — tile
  // fetch, createImageBitmap decode, bilinear sample, rebuild — with an
  // outcome no partial failure could fake.
  const sharp = (await import("sharp")).default;
  const flatTile = await sharp({
    create: {
      width: 256,
      height: 256,
      channels: 3,
      background: { r: 128, g: 200, b: 0 },
    },
  })
    .png()
    .toBuffer();
  await page.route(/elevation-tiles-prod/, (route) =>
    route.fulfill({ body: flatTile, contentType: "image/png" }),
  );

  await page.goto("/");
  await expect(page.getByText("Projected finish")).toBeVisible();
  await page
    .getByRole("button", { name: "Check against the terrain model" })
    .click();
  await expect(
    page.getByText(/re-grounded on the terrain model/),
  ).toBeVisible();
  // en-US locale → imperial: the file's D+ in feet collapses to zero.
  await expect(page.getByText(/D\+ [\d,]+ ft → 0 ft/)).toBeVisible();
  // A 100% drop must trip the honesty caution.
  await expect(page.getByText(/Large difference/)).toBeVisible();

  await page.getByRole("button", { name: "Back to file elevation" }).click();
  await expect(page.getByText("from the GPX file.")).toBeVisible();
  await expect(page.getByText(/re-grounded/)).toHaveCount(0);
});

test("intervals.icu connect lists runs and feeds the calibration fit", async ({
  page,
}) => {
  // One 9 km flat run at exactly 3 m/s: 301 points, 10 s and ~30 m apart.
  // Against the default 6:00/km flat pace the fit must land at ×0.93
  // (3000 s moving ÷ 3240 s predicted) — a full-pipeline assertion no
  // stubbed-out shortcut could satisfy.
  const n = 301;
  const streams = [
    { type: "time", data: Array.from({ length: n }, (_, i) => i * 10) },
    {
      type: "latlng",
      data: Array.from({ length: n }, (_, i) => [48.4 + i * 0.00027, 2.6]),
    },
    { type: "altitude", data: Array.from({ length: n }, () => 100) },
  ];
  await page.route(/intervals\.icu\/api\/v1\/athlete\/0\/activities/, (route) =>
    route.fulfill({
      json: [
        {
          id: "i77",
          type: "Run",
          name: "Morning trail",
          start_date: "2026-07-28T06:00:00Z",
          distance: 9000,
          moving_time: 3000,
        },
      ],
    }),
  );
  await page.route(/intervals\.icu\/api\/v1\/activity\/i77\/streams/, (route) =>
    route.fulfill({ json: streams }),
  );

  await page.goto("/");
  await expect(page.getByText("Projected finish")).toBeVisible();
  await page.locator("summary", { hasText: "Calibrate from a real run" }).click();
  await page.getByRole("button", { name: "Or connect intervals.icu" }).click();
  await page.getByLabel("intervals.icu API key").fill("e2e-key");
  await page.getByRole("button", { name: "Connect", exact: true }).click();

  await expect(page.getByText("Morning trail")).toBeVisible();
  await page.getByRole("button", { name: "Add", exact: true }).click();
  // The added run joins the fit list with its measured factor (≈0.925,
  // right on the display-rounding boundary, so accept either side)…
  await expect(page.getByText(/×0\.9[23]/).first()).toBeVisible();
  // …and the median-apply button offers it for the plan.
  await expect(
    page.getByRole("button", { name: /Use ×0\.9[23]/ }),
  ).toBeVisible();
});
