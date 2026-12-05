import type { Citizen } from "../core/types/index.js";
import type { Position } from "../core/types/index.js";

/**
 * Creates a minimal citizen entity for the reference slice.
 *
 * The citizen has no needs, no decision logic, no economy — just identity
 * and position. All fields required by the Citizen interface are populated
 * with neutral values.
 */
export function createCitizen(
  id: string,
  name: string,
  position: Position
): Citizen {
  return {
    id,
    name,
    position,
    needs: {},
    money: { amount: 0, currency: "USD" },
    currentActivity: "walking",
    homeBuildingId: null,
    workBuildingId: null,
  };
}
