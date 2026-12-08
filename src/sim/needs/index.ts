export {
  type NeedKey,
  type NeedDynamics,
  type NeedConfig,
  type NeedsAccumulator,
} from "./types.js";

export { DEFAULT_NEED_CONFIG } from "./rates.js";
export { createNeedsAccumulator, accumulateNeeds } from "./accumulate.js";
