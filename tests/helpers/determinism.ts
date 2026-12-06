import { deepStrictEqual } from "node:assert";
import { runHeadless, type HarnessResult } from "./headless-harness.js";

/**
 * Runs the headless harness twice with the same inputs and asserts
 * identical outcomes via deep equality. Throws if results differ.
 */
export function assertDeterministic(ticksPerSecond: number, n: number): void {
  const result1: HarnessResult = runHeadless(ticksPerSecond, n);
  const result2: HarnessResult = runHeadless(ticksPerSecond, n);

  deepStrictEqual(result1, result2);
}
