import { expect, test } from "@playwright/test";
import {
  attachErrorCollector,
  drainRejections,
  expectClean,
  saveScreenshot,
  waitForLiveCity,
} from "./helpers";

/**
 * R8 visual-QA gate: the integrated 1200×1200 world renders at multiple
 * zoom levels — default orbit, full zoom-out over the whole map, a mid
 * distance, and street level — without clipping or runtime faults. The
 * camera poses ride the shareable URL parameters (cx/cy/cz/tx/tz), the same
 * ones the address bar sync writes, so each shot is a reproducible load.
 */

const SEED = 424242;
const POPULATION = 120;

/** Poses exercised by this pass: name plus camera params for the load URL. */
const POSES: ReadonlyArray<{ readonly name: string; readonly search: string }> =
  [
    {
      // Default orbit pose: no camera params, the suite's start view.
      name: "r8-default-orbit",
      search: "",
    },
    {
      // Near-maximum zoom-out (within ORBIT_MAX_DISTANCE) looking down over
      // the entire region: hills, river, lakes, and all three settlements.
      name: "r8-full-zoom-out",
      search: "cx=0&cy=1150&cz=40&tx=0&ty=0&tz=0",
    },
    {
      // Mid-range diorama view across the capital district.
      name: "r8-mid-distance",
      search: "cx=350&cy=300&cz=450&tx=0&ty=0&tz=0",
    },
    {
      // Street-level view: low over the open countryside facing the city
      // core, high enough to clear any local rise at the vantage point.
      name: "r8-street-level",
      search: "cx=180&cy=16&cz=240&tx=0&ty=6&tz=0",
    },
  ];

for (const pose of POSES) {
  test(`live city renders the expanded world at ${pose.name}`, async ({
    page,
  }) => {
    const collector = attachErrorCollector(page);

    const response = await page.goto(
      `?seed=${String(SEED)}&population=${String(POPULATION)}&paused=1` +
        (pose.search === "" ? "" : `&${pose.search}`)
    );
    expect(response?.status(), "page responds").toBe(200);
    await waitForLiveCity(page);

    // Let the first frames (shader compilation, instance buffers) settle so
    // the screenshot shows a drawn scene rather than a blank canvas.
    await page.waitForTimeout(3_000);
    await saveScreenshot(page, pose.name);

    await drainRejections(page, collector);
    expectClean(collector);
  });
}
