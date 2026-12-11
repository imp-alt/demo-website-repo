import { expect, test } from "@playwright/test";
import {
  attachErrorCollector,
  drainRejections,
  expectClean,
  saveScreenshot,
  waitForLiveCity,
  waitForView,
} from "./helpers";

/** Every view state reachable under the Pages base path today. */
const STATES = [
  {
    name: "live-city",
    query: "?seed=424242&paused=1",
    navAriaLabel: null,
  },
  {
    name: "citizen-observatory",
    query: "?view=observatory&seed=424242&paused=1",
    navAriaLabel: "Observatory navigation",
  },
  {
    name: "economic-observatory",
    query: "?view=economic&seed=424242&paused=1",
    navAriaLabel: "Observatory navigation",
  },
  {
    name: "scenarios",
    query: "?view=scenarios&seed=424242&paused=1",
    navAriaLabel: "Demonstration navigation",
  },
] as const;

for (const state of STATES) {
  test(`${state.name} mounts under /demo-website-repo/ without runtime errors`, async ({
    page,
  }) => {
    const collector = attachErrorCollector(page);

    const response = await page.goto(state.query);
    expect(response?.status(), "page responds").toBe(200);
    // The app is served under the intended GitHub Pages subpath, not root.
    expect(new URL(page.url()).pathname).toBe("/demo-website-repo/");

    if (state.navAriaLabel === null) {
      await waitForLiveCity(page);
    } else {
      await waitForView(page, state.navAriaLabel);
    }

    await drainRejections(page, collector);
    expectClean(collector);

    await saveScreenshot(page, state.name);
  });
}
