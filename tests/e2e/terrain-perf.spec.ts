import { expect, test } from "@playwright/test";
import {
  attachErrorCollector,
  drainRejections,
  expectClean,
  saveScreenshot,
  waitForLiveCity,
} from "./helpers";

/** Measured window per run; long enough to average out first-frame stalls. */
const WINDOW_MS = 3_000;

/**
 * Sanity floor only. The ≥30 FPS acceptance number belongs to real-GPU
 * hardware; this headless run draws the whole city through SwiftShader at
 * ~1 FPS even without terrain (measured baseline: flat ground, same view).
 * The spec logs the measured rate honestly and merely fails if the frame
 * loop collapsed to a stall.
 */
const SANITY_FPS_FLOOR = 0.2;

test("live city renders the generated landscape at pop 120 without runtime errors", async ({
  page,
}) => {
  const collector = attachErrorCollector(page);

  const response = await page.goto("?seed=424242&population=120&paused=1");
  expect(response?.status(), "page responds").toBe(200);
  await waitForLiveCity(page);

  // Let the first frames (shader compilation, instance buffers) settle before
  // the measurement window opens.
  await page.waitForTimeout(2_000);

  const measured = await page.evaluate(
    (windowMs: number) =>
      new Promise<{ frames: number; elapsedMs: number }>((resolve) => {
        let frames = 0;
        const start = performance.now();
        const tick = (): void => {
          frames += 1;
          const elapsed = performance.now() - start;
          if (elapsed >= windowMs) {
            resolve({ frames, elapsedMs: elapsed });
          } else {
            requestAnimationFrame(tick);
          }
        };
        requestAnimationFrame(tick);
      }),
    WINDOW_MS
  );

  const fps = (measured.frames / measured.elapsedMs) * 1000;
  console.info(
    `[w5-perf] terrain render · seed 424242 · population 120 · ` +
      `${String(measured.frames)} frames in ${measured.elapsedMs.toFixed(0)} ms ` +
      `= ${fps.toFixed(1)} FPS · headless SwiftShader`
  );

  expect(fps, "frame loop keeps advancing").toBeGreaterThan(SANITY_FPS_FLOOR);

  await saveScreenshot(page, "terrain-live-city");

  await drainRejections(page, collector);
  expectClean(collector);
});
