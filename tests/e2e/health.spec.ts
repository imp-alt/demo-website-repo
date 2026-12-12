import { expect, test } from "@playwright/test";
import {
  attachErrorCollector,
  currentNavEpoch,
  drainRejections,
  expectClean,
  sampleHeapBytes,
  waitForLiveCity,
  waitForNewDocument,
  waitForView,
} from "./helpers";

// Generous bounds: the check catches unbounded growth, not steady-state noise
// under software GL.
const WARMUP_MS = 8_000;
const SAMPLE_INTERVAL_MS = 20_000;
const MAX_HEAP_GROWTH_BYTES = 96 * 1024 * 1024;

test("Live City keeps JS heap growth bounded while running at speed", async ({
  page,
}) => {
  const collector = attachErrorCollector(page);
  await page.goto("?seed=424242&speed=4");
  await waitForLiveCity(page);

  const cdp = await page.context().newCDPSession(page);
  await cdp.send("HeapProfiler.enable");

  // Warm up first: geometry upload and early simulation churn are startup
  // cost, not a leak signature.
  await page.waitForTimeout(WARMUP_MS);
  await cdp.send("HeapProfiler.collectGarbage");
  const baseline = await sampleHeapBytes(page);
  expect(baseline, "heap size readable").not.toBeNull();

  await page.waitForTimeout(SAMPLE_INTERVAL_MS);
  await cdp.send("HeapProfiler.collectGarbage");
  const after = await sampleHeapBytes(page);
  expect(after, "heap size readable").not.toBeNull();

  const growth = (after as number) - (baseline as number);
  expect(
    growth,
    `heap grew ${growth} bytes over ${SAMPLE_INTERVAL_MS}ms`
  ).toBeLessThan(MAX_HEAP_GROWTH_BYTES);

  await drainRejections(page, collector);
  expectClean(collector);
});

test("view switcher navigates both ways over the running world and keeps world params", async ({
  page,
}) => {
  const collector = attachErrorCollector(page);

  await page.goto("?seed=424242&paused=1");
  await waitForLiveCity(page);
  // An in-page switch must not reload: the document epoch stays put, so the
  // world object — and everything it holds — survives the trip.
  const epoch = await currentNavEpoch(page);

  await page.getByRole("button", { name: "Observatory", exact: true }).click();
  await waitForView(page, "Observatory navigation");
  expect(await currentNavEpoch(page)).toBe(epoch);
  let params = new URL(page.url()).searchParams;
  expect(params.get("view")).toBe("observatory");
  expect(params.get("seed")).toBe("424242");
  expect(params.get("paused")).toBe("1");

  await page.getByRole("button", { name: "Live City", exact: true }).click();
  await waitForLiveCity(page);
  expect(await currentNavEpoch(page)).toBe(epoch);
  params = new URL(page.url()).searchParams;
  expect(params.get("view")).toBeNull();
  expect(params.get("seed")).toBe("424242");
  expect(params.get("paused")).toBe("1");

  // A reload mid-session must land on the same seeded city, never a blank or
  // stuck shell.
  await page.reload();
  await waitForLiveCity(page);
  params = new URL(page.url()).searchParams;
  expect(params.get("seed")).toBe("424242");
  expect(params.get("paused")).toBe("1");

  await drainRejections(page, collector);
  expectClean(collector);
});

test("save, load, and reset round-trip the city without corrupting state", async ({
  page,
}) => {
  // Two full world regenerations plus browser boots under software GL each
  // take tens of wall-clock seconds; the default 120 s test budget cannot
  // hold three navigations. Doubled via test.slow(), assertions unchanged.
  test.slow();
  // Panel action clicks run with `force`: after a world regenerates, the
  // software-GL render loop posts frames ~1.5 s apart, so Playwright's
  // "two consecutive stable frames" actionability wait can starve past the
  // test budget even though the button is neither hidden nor moving. Forcing
  // still dispatches the real handler, and every assertion below reads the
  // genuine post-action state.
  const collector = attachErrorCollector(page);
  await page.goto("?seed=777&population=120&paused=1");
  await waitForLiveCity(page);
  let epoch = await currentNavEpoch(page);

  const panel = page.locator('[aria-label="World persistence"]');
  const seedField = panel.locator("#world-seed-input");
  const populationField = panel.locator("#world-population-input");

  // Save the starting world; saving never navigates, so its status shows.
  await panel.getByRole("button", { name: "Save" }).click({ force: true });
  await expect(panel.getByText("World saved.")).toBeVisible();

  // Move to a different world first, so Load must genuinely restore the
  // saved snapshot rather than inherit whatever is already on screen.
  await seedField.fill("31337");
  await populationField.fill("240");
  await panel.getByRole("button", { name: "New World" }).click({ force: true });
  await waitForNewDocument(page, epoch);
  epoch = await currentNavEpoch(page);
  await waitForLiveCity(page);
  await expect(seedField).toHaveValue("31337");
  let params = new URL(page.url()).searchParams;
  expect(params.get("seed")).toBe("31337");
  expect(params.get("population")).toBe("240");

  // Load restores the saved world and regenerates it from the snapshot.
  await panel.getByRole("button", { name: "Load" }).click({ force: true });
  await waitForNewDocument(page, epoch);
  epoch = await currentNavEpoch(page);
  await waitForLiveCity(page);
  await expect(seedField).toHaveValue("777");
  await expect(populationField).toHaveValue("120");
  params = new URL(page.url()).searchParams;
  expect(params.get("seed")).toBe("777");
  expect(params.get("population")).toBe("120");

  // Reset clears storage and regenerates the default city.
  await panel.getByRole("button", { name: "Reset" }).click({ force: true });
  await waitForNewDocument(page, epoch);
  await waitForLiveCity(page);
  await expect(seedField).toHaveValue("424242");
  await expect(populationField).toHaveValue("1000");
  params = new URL(page.url()).searchParams;
  expect(params.get("seed")).toBe("424242");
  expect(params.get("population")).toBe("1000");

  await drainRejections(page, collector);
  expectClean(collector);
});
