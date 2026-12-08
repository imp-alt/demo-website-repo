import type { NeedConfig } from "./types.js";

/**
 * Default per-need dynamics for the seven citizen needs.
 *
 * All needs start at 0 (fully satisfied) and rise over time. The
 * default rates are tuned so every need reaches full urgency within
 * roughly 10–40 simulated minutes; the exact values are tunable and
 * the accumulation logic depends only on the shape (rate + bounds),
 * not on any particular number.
 */
export const DEFAULT_NEED_CONFIG: NeedConfig = {
  hunger: { rate: 1 / 1200, lower: 0, upper: 1 },
  thirst: { rate: 1 / 900, lower: 0, upper: 1 },
  energy: { rate: 1 / 1500, lower: 0, upper: 1 },
  hygiene: { rate: 1 / 1800, lower: 0, upper: 1 },
  comfort: { rate: 1 / 2400, lower: 0, upper: 1 },
  social: { rate: 1 / 2000, lower: 0, upper: 1 },
  leisure: { rate: 1 / 1000, lower: 0, upper: 1 },
};
