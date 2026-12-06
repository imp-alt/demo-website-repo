import type { Position } from "../core/types/index.js";
import type { BuildingEntryPoint } from "../nav/index.js";
import type { School, SchoolSchedule } from "./school-types.js";

/** Static default timetable: classes from 08:00 to 15:00. */
const DEFAULT_SCHEDULE: readonly SchoolSchedule[] = [
  { startHour: 8, endHour: 15, activity: "Classes" },
];

/**
 * Creates a civic school entity.
 *
 * The school satisfies the frozen `Building` interface (type="civic")
 * and adds a schedule of time-of-day activity slots, a seed for
 * procedural variation, and physical dimensions for the mesh generator.
 * The schedule is data only; school-day behavior belongs to a later
 * milestone.
 *
 * Entry is on the south face (+Z), exit on the north face (-Z), both at
 * ground level (y = 0) one unit clear of the walls, following the
 * convention in `src/core/types/position.ts`. The same points are exposed
 * as S4 `BuildingEntryPoint` descriptors so the navigation graph can
 * register them.
 *
 * @param id - Unique identifier for the school.
 * @param position - World-space position (center of the footprint).
 * @param capacity - Maximum number of students (typically 80–200).
 * @param schedule - Optional timetable; defaults to classes 08:00–15:00.
 * @param seed - Optional seed for procedural variation (defaults to 0).
 */
export function createSchool(
  id: string,
  position: Position,
  capacity: number,
  schedule: readonly SchoolSchedule[] = DEFAULT_SCHEDULE,
  seed: number = 0
): School {
  const dimensions = {
    width: 12,
    depth: 8,
    height: 4,
  };

  const entryPoint: Position = {
    x: position.x,
    y: 0,
    z: position.z + dimensions.depth / 2 + 1,
  };

  const exitPoint: Position = {
    x: position.x,
    y: 0,
    z: position.z - dimensions.depth / 2 - 1,
  };

  const entry: BuildingEntryPoint = {
    buildingId: id,
    position: entryPoint,
    nodeId: `${id}-entry`,
  };

  const exit: BuildingEntryPoint = {
    buildingId: id,
    position: exitPoint,
    nodeId: `${id}-exit`,
  };

  return {
    id,
    type: "civic",
    position,
    entryPoint,
    exitPoint,
    capacity,
    occupants: [],
    schedule,
    seed,
    dimensions,
    entry,
    exit,
  };
}
