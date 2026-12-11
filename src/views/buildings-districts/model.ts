import type { Position } from "../../core/types/index.js";
import type { LiveWorld } from "../../sim/live-world.js";
import type { WasteContainerState } from "../../sim/waste/generation/index.js";
import { entryAtHour, normalizeHour } from "../../world/districts/activity.js";
import { getProfile } from "../../world/districts/profiles.js";
import type {
  DistrictKind,
  DistrictScheduleEntry,
} from "../../world/districts/types.js";

/**
 * World units within which a citizen counts as being at a building's door.
 * The shared world records no enter/exit events, so occupancy is derived
 * from citizen positions relative to each entrance — a read-only estimate
 * of presence near the building, never tracker truth.
 */
export const ENTRANCE_PRESENCE_RADIUS = 5;

/** One building row: its facts, derived presence, and wired storage state. */
export interface BuildingReadout {
  /** The building entity id. */
  readonly id: string;
  /** The building kind ("house", "grocery", ...). */
  readonly type: string;
  /** Id of the district whose block contains this placement. */
  readonly districtId: string;
  /** Maximum occupants the entity declares. */
  readonly capacity: number;
  /** Ground position of the footprint. */
  readonly position: Position;
  /** Citizens currently standing at the entrance, derived from positions. */
  readonly citizensAtEntrance: number;
  /**
   * The shared world's waste-storage snapshot for this building, or null
   * when no storage is registered for it. This is the only stored-stock
   * truth the shared world tracks; other inventories are untracked.
   */
  readonly storage: WasteContainerState | null;
}

/** One district row: identity, schedule state at the hour, and live reads. */
export interface DistrictReadout {
  /** The district identifier from the world definition. */
  readonly id: string;
  /** Neighbourhood kind driving the district's day/night activity. */
  readonly kind: DistrictKind;
  /** Human-readable kind label from the district profile. */
  readonly kindLabel: string;
  /** Band label active at the snapshot hour ("morning trade", ...). */
  readonly activity: string;
  /** Street-activity level at the hour, 0 (quiet) to 1 (peak). */
  readonly level: number;
  /** Whether visiting venues operate at the snapshot hour. */
  readonly open: boolean;
  /** The kind's full-day schedule bands, tiling [0, 24). */
  readonly schedule: readonly DistrictScheduleEntry[];
  /** Current cleanliness 0–100, or null when the district is unregistered. */
  readonly cleanliness: number | null;
  /** Waste units the district's containers hold, or null when unregistered. */
  readonly wasteHeld: number | null;
  /** Citizens whose positions fall inside any of the district's blocks. */
  readonly citizensWithinBlocks: number;
  /** Ids of every building placed inside the district. */
  readonly buildingIds: readonly string[];
}

/** A full read of the districts and buildings at one hour of the day. */
export interface BuildingsDistrictsSnapshot {
  /** The normalized hour [0, 24) the snapshot was read at. */
  readonly hour: number;
  /** Total residents in the shared world. */
  readonly population: number;
  /** Total building entities in the shared world. */
  readonly buildingCount: number;
  /** Every generated district, in definition order. */
  readonly districts: readonly DistrictReadout[];
  /** Every building entity joined with its placement and storage. */
  readonly buildings: readonly BuildingReadout[];
}

/**
 * Reads the shared world into one deterministic snapshot: per-district
 * schedule band, activity level, openness, cleanliness, and the citizens
 * currently inside its blocks; per-building type, district, capacity,
 * derived entrance presence, and the wired waste-storage contents. Pure
 * observation — nothing here writes to the simulation or touches the DOM.
 */
export function readBuildingsDistricts(
  world: LiveWorld,
  hour: number
): BuildingsDistrictsSnapshot {
  const h = normalizeHour(hour);
  const { scaleWorld, populationSim, wasteStorageSystem, cleanlinessSystem } =
    world;

  // Derived presence: count citizens standing within the radius of each
  // building's entrance. Squared distances keep the pass cheap over the
  // whole city without changing which citizens qualify.
  const radiusSquared = ENTRANCE_PRESENCE_RADIUS * ENTRANCE_PRESENCE_RADIUS;
  const presenceByBuilding = new Map<string, number>();
  for (const building of scaleWorld.buildings) {
    let count = 0;
    for (const citizen of populationSim.citizens) {
      const dx = citizen.position.x - building.entryPoint.x;
      const dz = citizen.position.z - building.entryPoint.z;
      if (dx * dx + dz * dz <= radiusSquared) {
        count++;
      }
    }
    presenceByBuilding.set(building.id, count);
  }

  // District presence: a citizen belongs to the district owning the block
  // their position falls in; blocks tile the grid disjointly, so a citizen
  // on a road corridor between blocks belongs to no district.
  const blocksByDistrict = new Map<string, typeof scaleWorld.city.blocks>();
  for (const block of scaleWorld.city.blocks) {
    const list = blocksByDistrict.get(block.districtId);
    if (list === undefined) {
      blocksByDistrict.set(block.districtId, [block]);
    } else {
      list.push(block);
    }
  }
  const presenceByDistrict = new Map<string, number>();
  for (const district of scaleWorld.city.districts) {
    presenceByDistrict.set(district.id, 0);
  }
  for (const citizen of populationSim.citizens) {
    for (const [districtId, blocks] of blocksByDistrict) {
      const inside = blocks.some(
        (block) =>
          citizen.position.x >= block.minX &&
          citizen.position.x <= block.maxX &&
          citizen.position.z >= block.minZ &&
          citizen.position.z <= block.maxZ
      );
      if (inside) {
        presenceByDistrict.set(
          districtId,
          (presenceByDistrict.get(districtId) ?? 0) + 1
        );
        break;
      }
    }
  }

  const buildingsById = new Map(
    scaleWorld.buildings.map((building) => [building.id, building])
  );
  const buildingIdsByDistrict = new Map<string, string[]>();

  const buildings: BuildingReadout[] = scaleWorld.city.buildings.map(
    (placement) => {
      const ids = buildingIdsByDistrict.get(placement.districtId);
      if (ids === undefined) {
        buildingIdsByDistrict.set(placement.districtId, [placement.id]);
      } else {
        ids.push(placement.id);
      }
      const entity = buildingsById.get(placement.id);
      return {
        id: placement.id,
        type: placement.type,
        districtId: placement.districtId,
        capacity: entity?.capacity ?? 0,
        position: { ...placement.position },
        citizensAtEntrance: presenceByBuilding.get(placement.id) ?? 0,
        storage: wasteStorageSystem.storageOf(placement.id),
      };
    }
  );

  const districts: DistrictReadout[] = scaleWorld.city.districts.map(
    (district) => {
      const band = entryAtHour(district.kind, h);
      const profile = getProfile(district.kind);
      const cleanliness = cleanlinessSystem.districtOf(district.id);
      return {
        id: district.id,
        kind: district.kind,
        kindLabel: profile.label,
        activity: band?.activity ?? "unscheduled",
        level: band?.level ?? 0,
        open: band?.open ?? false,
        schedule: profile.schedule,
        cleanliness: cleanliness?.cleanliness ?? null,
        wasteHeld: cleanliness?.wasteHeld ?? null,
        citizensWithinBlocks: presenceByDistrict.get(district.id) ?? 0,
        buildingIds: buildingIdsByDistrict.get(district.id) ?? [],
      };
    }
  );

  return {
    hour: h,
    population: populationSim.citizens.length,
    buildingCount: scaleWorld.buildings.length,
    districts,
    buildings,
  };
}

/** The building row with `id`, or null when the snapshot has no such id. */
export function selectBuilding(
  snapshot: BuildingsDistrictsSnapshot,
  id: string
): BuildingReadout | null {
  return snapshot.buildings.find((building) => building.id === id) ?? null;
}

/** The district row with `id`, or null when the snapshot has no such id. */
export function selectDistrict(
  snapshot: BuildingsDistrictsSnapshot,
  id: string
): DistrictReadout | null {
  return snapshot.districts.find((district) => district.id === id) ?? null;
}
