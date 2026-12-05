export {
  type TickId,
  type TickRate,
  type ClockState,
  type SimClock,
  type TickCallback,
  type Unsubscribe,
  makeTickId,
  makeTickRate,
} from "./types.js";

export { FixedTickClock } from "./fixed-tick-clock.js";
