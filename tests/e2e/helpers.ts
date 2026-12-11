import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Page } from "@playwright/test";

/**
 * Runtime faults collected while a spec drives a page: thrown exceptions,
 * console errors, and unhandled promise rejections recorded before app code
 * runs so nothing escapes between navigations.
 */
export interface CollectedErrors {
  readonly pageErrors: string[];
  readonly consoleErrors: string[];
  readonly rejections: string[];
}

interface WindowWithRejections extends Window {
  __e2eRejections?: string[];
  __e2eNavEpoch?: number;
}

interface PerformanceWithMemory extends Performance {
  memory?: { usedJSHeapSize: number };
}

/** Starts collecting runtime faults on `page`; call before navigating. */
export function attachErrorCollector(page: Page): CollectedErrors {
  const collector: CollectedErrors = {
    pageErrors: [],
    consoleErrors: [],
    rejections: [],
  };
  page.on("pageerror", (error) => {
    collector.pageErrors.push(error.message);
  });
  page.on("console", (message) => {
    if (message.type() === "error") {
      collector.consoleErrors.push(message.text());
    }
  });
  void page.addInitScript(() => {
    const scope = window as WindowWithRejections;
    scope.__e2eRejections = [];
    // One increment per document load, so a spec can tell "still the old
    // page" from "the navigated-to page has mounted".
    const epoch = Number(sessionStorage.getItem("__e2eNavEpoch") ?? "0") + 1;
    sessionStorage.setItem("__e2eNavEpoch", String(epoch));
    scope.__e2eNavEpoch = epoch;
    window.addEventListener("unhandledrejection", (event) => {
      const reason = event.reason;
      scope.__e2eRejections?.push(
        reason instanceof Error
          ? `${reason.name}: ${reason.message}`
          : String(reason)
      );
    });
  });
  return collector;
}

/** Folds rejections recorded in the page into the collector. */
export async function drainRejections(
  page: Page,
  collector: CollectedErrors
): Promise<void> {
  const pending = await page.evaluate(() => {
    const scope = window as WindowWithRejections;
    return scope.__e2eRejections ?? [];
  });
  collector.rejections.push(...pending);
}

/** Asserts no runtime fault was collected during the drive. */
export function expectClean(collector: CollectedErrors): void {
  expect(collector.pageErrors, "uncaught page errors").toEqual([]);
  expect(collector.consoleErrors, "console errors").toEqual([]);
  expect(collector.rejections, "unhandled rejections").toEqual([]);
}

/** Waits until the Live City canvas and its controls panel are on screen. */
export async function waitForLiveCity(page: Page): Promise<void> {
  await expect(page.locator("canvas")).toBeVisible();
  await expect(
    page.locator('[aria-label="Simulation controls"]')
  ).toBeVisible();
}

/** Waits until a DOM view's navigation row is on screen. */
export async function waitForView(
  page: Page,
  navAriaLabel: string
): Promise<void> {
  await expect(page.locator(`nav[aria-label="${navAriaLabel}"]`)).toBeVisible();
}

const SCREENSHOT_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "screenshots"
);

/** Captures the current frame to tests/e2e/screenshots/<name>.png. */
export async function saveScreenshot(
  page: Page,
  name: string
): Promise<string> {
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const path = join(SCREENSHOT_DIR, `${name}.png`);
  await page.screenshot({ path });
  return path;
}

/** Reads the current document's navigation epoch, seeded per load. */
export async function currentNavEpoch(page: Page): Promise<number> {
  return page.evaluate(() => {
    const scope = window as WindowWithRejections;
    return scope.__e2eNavEpoch ?? 0;
  });
}

/** Waits until the page has actually navigated past `previousEpoch`. */
export async function waitForNewDocument(
  page: Page,
  previousEpoch: number
): Promise<void> {
  await expect
    .poll(
      async () => {
        try {
          return (await currentNavEpoch(page)) > previousEpoch;
        } catch {
          return false;
        }
      },
      { timeout: 30_000 }
    )
    .toBe(true);
}

/** Reads the JS heap size, or null where the browser does not expose it. */
export async function sampleHeapBytes(page: Page): Promise<number | null> {
  return page.evaluate(() => {
    const scope = performance as PerformanceWithMemory;
    return scope.memory?.usedJSHeapSize ?? null;
  });
}
