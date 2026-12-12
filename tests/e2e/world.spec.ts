import { expect, test } from "@playwright/test";
import {
  attachErrorCollector,
  drainRejections,
  expectClean,
  saveScreenshot,
  waitForLiveCity,
  waitForView,
} from "./helpers";

/**
 * W14 browser gate: the app boots into the generated multi-settlement world,
 * the live scene renders it, and the observer surfaces show citizen needs
 * climbing off zero — the visible proof that the assembled simulation runs.
 */

test("live city renders the multi-settlement world without runtime errors", async ({
  page,
}) => {
  const collector = attachErrorCollector(page);

  const response = await page.goto("?seed=424242&population=120");
  expect(response?.status(), "page responds").toBe(200);
  // Canvas plus the simulation controls: the three.js scene mounted over the
  // generated terrain, roads, and the three settlement regions.
  await waitForLiveCity(page);

  // Let several frames draw before capturing so the screenshot shows a
  // settled scene rather than a first-frame blank.
  await page.waitForTimeout(3_000);
  await saveScreenshot(page, "w14-world-live-city");

  await drainRejections(page, collector);
  expectClean(collector);
});

test("citizen needs climb off zero in the observatory roster", async ({
  page,
}) => {
  const collector = attachErrorCollector(page);

  // Speed 4 shortens the wall-clock wait for the first whole-percent need;
  // needs accumulate per simulated second either way.
  const response = await page.goto(
    "?view=observatory&seed=424242&population=120&speed=4"
  );
  expect(response?.status(), "page responds").toBe(200);
  await waitForView(page, "Observatory navigation");

  const roster = page.locator('[aria-label="Citizen roster"]');
  await expect(roster).toBeVisible();

  // A roster subline reading "<Need> <n>%" with n ≥ 1 is a non-zero need
  // rendered from live sim state ("Needs met" and "… 0%" do not match).
  await expect
    .poll(async () => /[A-Za-z]+ [1-9]\d*%/.test(await roster.textContent()), {
      timeout: 90_000,
      message: "a non-zero need percent appears in the roster",
    })
    .toBe(true);

  await saveScreenshot(page, "w14-world-needs-roster");

  await drainRejections(page, collector);
  expectClean(collector);
});
