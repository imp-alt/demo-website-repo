import type { Building, Citizen, Position } from "../../core/types/index.js";
import { ELECTRICITY, FOOD } from "../../core/types/index.js";
import type { NavGraph } from "../../nav/types.js";
import defaultCityDefinition from "../../world/generation/definitions/default-city.json";
import { generateCity, toNavGraph } from "../../world/generation/generate.js";
import { createRng, type Rng } from "../../world/generation/rng.js";
import type {
  BuildingPlacement,
  GeneratedCity,
  WorldDefinition,
} from "../../world/generation/types.js";
import { createFactory } from "../../buildings/factory.js";
import { createGrocery } from "../../buildings/grocery.js";
import { createHouse } from "../../buildings/house.js";
import { createMedical } from "../../buildings/medical.js";
import { createMunicipalBuilding } from "../../buildings/municipal.js";
import { createOffice } from "../../buildings/office.js";
import { createMonument } from "../../buildings/monument.js";
import { createFerrisWheel } from "../../buildings/ferris-wheel.js";
import { createZoo } from "../../buildings/zoo.js";
import { createRecreationFacility } from "../../buildings/recreation.js";
import { createRestaurant } from "../../buildings/restaurant.js";
import { createSchool } from "../../buildings/school.js";
import { createTransitFacility } from "../../buildings/transit.js";
import { createStation } from "../../buildings/station.js";
import { createWasteFacility } from "../../buildings/waste.js";
import { createWarehouse } from "../../buildings/warehouse.js";
import { createCitizen } from "../citizen.js";
import type { CitizenPersonality } from "../citizen-types.js";
import type { CityBuilding } from "./types.js";

/** Seed used when the caller does not provide one. */
export const DEFAULT_SEED = 20260101;

/** The bundled world definition used when the caller does not provide one. */
export const DEFAULT_CITY_DEFINITION =
  defaultCityDefinition as unknown as WorldDefinition;

/** Default population: above the 100-citizen scale target. */
export const DEFAULT_POPULATION = 120;

/** Starting balance per citizen, in whole dollars. */
export const START_MONEY = 150;

/** Share of citizens left unemployed so job-seeking stays observable. */
const UNEMPLOYED_EVERY = 5;

const FIRST_NAMES = [
  "Ada",
  "Bo",
  "Cyd",
  "Djan",
  "Elio",
  "Freya",
  "Gus",
  "Hana",
  "Ivo",
  "Juno",
  "Ker",
  "Loris",
] as const;

const LAST_NAMES = [
  "Abaddon",
  "Bale",
  "Corvo",
  "Dune",
  "Ekins",
  "Faro",
  "Ghist",
  "Hale",
  "Ibsen",
  "Jonty",
  "Kade",
  "Lored",
] as const;

/** The mutable view of the frozen Citizen fields the city loop owns. */
interface MutableCitizen {
  position: Position;
  money: { amount: number; currency: string };
  currentActivity: string | null;
  homeBuildingId: string | null;
  workBuildingId: string | null;
}

/** Everything `assembleCity` produces from one seed and definition. */
export interface AssembledCity {
  /** The generated layout: road grid, districts, and building placements. */
  readonly generated: GeneratedCity;
  /** Navigation graph: road grid plus a door node pair per building. */
  readonly navGraph: NavGraph;
  /** Every generated placement as a sim entity with its provenance. */
  readonly buildings: readonly CityBuilding[];
  /** The spawned population, each with a home and most with a workplace. */
  readonly citizens: readonly Citizen[];
}

/**
 * Turns a seed and a world definition into a runnable city: the generated
 * layout becomes building entities (one factory per placement kind, doors
 * following the ±5 convention `toNavGraph` expects) and the population is
 * spawned deterministically around their homes.
 *
 * Residential capacity is derived from the generated layout so the whole
 * population always has housing: every house receives enough capacity to
 * hold its share of the population with headroom, which is what keeps a
 * large city from silently capping its own population.
 */
export function assembleCity(options: {
  readonly seed: number;
  readonly population: number;
  readonly definition?: WorldDefinition;
}): AssembledCity {
  const { seed, population } = options;
  const definition = options.definition ?? DEFAULT_CITY_DEFINITION;
  if (!Number.isInteger(population) || population < 1) {
    throw new Error(
      `City population must be a positive integer, got ${String(population)}`
    );
  }

  const generated = generateCity(seed, definition);
  const navGraph = toNavGraph(generated);
  const rand = createRng(seed, "city-assembly");

  const districtKindById = new Map(
    generated.districts.map((district) => [district.id, district.kind])
  );

  const houses = generated.buildings.filter(
    (placement) => placement.type === "house"
  );
  if (houses.length === 0) {
    throw new Error(
      `Generated city "${generated.definitionId}" has no residential ` +
        "buildings, so the population would have nowhere to live"
    );
  }
  // Headroom keeps the round-robin home assignment inside capacity even at
  // the ceiling; capacity is never sized below the population's share.
  const capacityPerHouse = Math.max(
    4,
    Math.ceil((population * 1.2) / houses.length)
  );

  const buildings: CityBuilding[] = [];
  const workplaces: Building[] = [];
  generated.buildings.forEach((placement, index) => {
    const visualSeed = rand.nextInt(1, 2_147_483_647);
    const built = buildEntity(placement, capacityPerHouse, index, visualSeed);
    if (built === undefined) {
      return;
    }
    buildings.push({
      entity: built.entity,
      kind: placement.type,
      districtId: placement.districtId,
      districtKind: districtKindById.get(placement.districtId) ?? "public",
    });
    if (built.isWorkplace) {
      workplaces.push(built.entity);
    }
  });

  const citizens = spawnPopulation(
    rand,
    seed,
    population,
    buildings,
    workplaces
  );

  return { generated, navGraph, buildings, citizens };
}

/** Builds one placement into its typed entity; work venues are flagged. */
function buildEntity(
  placement: BuildingPlacement,
  capacityPerHouse: number,
  index: number,
  visualSeed: number
): { entity: Building; isWorkplace: boolean } | undefined {
  const { id, position } = placement;
  switch (placement.type) {
    case "house":
      return {
        entity: createHouse(id, position, capacityPerHouse, visualSeed),
        isWorkplace: false,
      };
    case "grocery":
      return {
        entity: createGrocery(id, position, 60, visualSeed),
        isWorkplace: false,
      };
    case "restaurant":
      return {
        entity: createRestaurant(id, position, 40, visualSeed),
        isWorkplace: false,
      };
    case "office":
      return {
        entity: createOffice(id, position, 150, visualSeed),
        isWorkplace: true,
      };
    case "factory":
      return {
        entity: createFactory(
          id,
          position,
          150,
          index % 2 === 0 ? ELECTRICITY : FOOD,
          visualSeed
        ),
        isWorkplace: true,
      };
    case "warehouse":
      return {
        entity: createWarehouse(id, position, 400, visualSeed),
        isWorkplace: false,
      };
    case "school":
      return {
        entity: createSchool(id, position, 100, undefined, visualSeed),
        isWorkplace: false,
      };
    case "medical":
      return {
        entity: createMedical(id, position, 60, visualSeed),
        isWorkplace: false,
      };
    case "recreation":
      return {
        entity: createRecreationFacility(id, position, 80, visualSeed),
        isWorkplace: false,
      };
    case "monument":
      return {
        entity: createMonument(id, position, 30, visualSeed),
        isWorkplace: false,
      };
    case "ferris-wheel":
      return {
        entity: createFerrisWheel(id, position, 60, visualSeed),
        isWorkplace: false,
      };
    case "zoo":
      return {
        entity: createZoo(id, position, 240, visualSeed),
        isWorkplace: false,
      };
    case "waste":
      return {
        entity: createWasteFacility(id, position, 200, visualSeed),
        isWorkplace: false,
      };
    case "transit":
      return {
        entity: createTransitFacility(
          id,
          position,
          40,
          ["1", "2"],
          [],
          visualSeed
        ),
        isWorkplace: false,
      };
    case "station":
      return {
        entity: createStation(id, position, visualSeed),
        isWorkplace: false,
      };
    case "municipal":
      return {
        entity: createMunicipalBuilding(
          id,
          position,
          40,
          index % 2 === 0 ? "depot" : "utility-office",
          visualSeed
        ),
        isWorkplace: false,
      };
    default:
      throw new Error(
        `No building entity exists for generated kind "${placement.type}"`
      );
  }
}

/**
 * Spawns the population deterministically: names, personalities, homes, and
 * jobs all come from the seeded stream, so the same seed always rebuilds
 * the same people. Homes are dealt round-robin over a seeded shuffle, which
 * spreads the population evenly across every house.
 */
function spawnPopulation(
  rand: Rng,
  seed: number,
  population: number,
  buildings: readonly CityBuilding[],
  workplaces: readonly Building[]
): readonly Citizen[] {
  const homes = buildings
    .filter((building) => building.entity.type === "residential")
    .map((building) => building.entity);

  // Fisher-Yates over the home list, drawn from the seeded stream.
  const shuffledHomes = [...homes];
  for (let i = shuffledHomes.length - 1; i > 0; i -= 1) {
    const j = rand.nextInt(0, i + 1);
    [shuffledHomes[i], shuffledHomes[j]] = [shuffledHomes[j], shuffledHomes[i]];
  }

  const citizens: Citizen[] = [];
  let workplaceCursor = 0;
  for (let i = 0; i < population; i += 1) {
    const home = shuffledHomes[i % shuffledHomes.length];
    const firstName = rand.pick(FIRST_NAMES);
    const lastName = rand.pick(LAST_NAMES);
    const appearanceSeed = rand.nextInt(1, 2_147_483_647);
    const personality: CitizenPersonality = {
      sociability: Math.round(rand.next() * 100) / 100,
      industriousness: Math.round(rand.next() * 100) / 100,
      adventurousness: Math.round(rand.next() * 100) / 100,
    };

    // Citizens start clustered at their home's door with a small seeded
    // spread, so the first frames show a neighbourhood rather than a point.
    const position: Position = {
      x: home.entryPoint.x + rand.nextFloat(-1.5, 1.5),
      y: 0,
      z: home.entryPoint.z + rand.nextFloat(-1, 1),
    };

    const citizen = createCitizen(
      `citizen-${seed}-${i}`,
      `${firstName} ${lastName}`,
      appearanceSeed,
      position,
      personality
    );

    // The Citizen interface is frozen by contract; the city loop owns these
    // fields through the same mutable internal representation movement.ts
    // uses for position.
    const mutable = citizen as unknown as MutableCitizen;
    mutable.homeBuildingId = home.id;
    mutable.money = { amount: START_MONEY, currency: "USD" };
    mutable.currentActivity = null;
    if (
      workplaces.length > 0 &&
      i % UNEMPLOYED_EVERY !== UNEMPLOYED_EVERY - 1
    ) {
      mutable.workBuildingId =
        workplaces[workplaceCursor % workplaces.length].id;
      workplaceCursor += 1;
    }

    citizens.push(citizen);
  }

  return citizens;
}
