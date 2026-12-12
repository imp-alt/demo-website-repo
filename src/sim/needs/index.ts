export {
  type NeedKey,
  type NeedDynamics,
  type NeedConfig,
  type NeedsAccumulator,
} from "./types.js";

export { DEFAULT_NEED_CONFIG } from "./rates.js";
export { createNeedsAccumulator, accumulateNeeds } from "./accumulate.js";

export {
  type CriticalDurations,
  type CriticalAdvanceResult,
  NEED_CRITICAL_URGENCY,
  UNMET_NEED_CONSEQUENCE_SECONDS,
  UNMET_NEED_ENERGY_PENALTY,
  zeroCriticalDurations,
  advanceCriticalDurations,
} from "./critical.js";
