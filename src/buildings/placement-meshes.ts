import * as THREE from "three";
import type {
  BuildingPlacement,
  GeneratedDistrict,
} from "../world/generation/types.js";
import type { DistrictKind } from "../world/districts/types.js";
import { addWorldDetailProps } from "../world/detail/index.js";
import { BUILDING_WALL, BUILDING_ROOF } from "../render/palette.js";
import { createHouse } from "./house.js";
import { createHouseMesh } from "./house-geometry.js";
import { varyHouse } from "./house-variants.js";
import { createRestaurant } from "./restaurant.js";
import { createRestaurantMesh } from "./restaurant-geometry.js";
import { varyRestaurant } from "./restaurant-variants.js";
import { createGrocery } from "./grocery.js";
import { createGroceryMesh } from "./grocery-geometry.js";
import { varyGrocery } from "./grocery-variants.js";
import { createOffice } from "./office.js";
import { createOfficeMesh } from "./office-geometry.js";
import { varyOffice } from "./office-variants.js";
import { createFactory } from "./factory.js";
import { createFactoryMesh } from "./factory-geometry.js";
import { varyFactory } from "./factory-variants.js";
import { createWarehouse } from "./warehouse.js";
import { createWarehouseMesh } from "./warehouse-geometry.js";
import { varyWarehouse } from "./warehouse-variants.js";
import { createSchool } from "./school.js";
import { createSchoolMesh } from "./school-geometry.js";
import { varySchool } from "./school-variants.js";
import { createMedical } from "./medical.js";
import { createMedicalMesh } from "./medical-geometry.js";
import { varyMedical } from "./medical-variants.js";
import { createRecreationFacility } from "./recreation.js";
import { createRecreationFacilityMesh } from "./recreation-geometry.js";
import { varyRecreationFacility } from "./recreation-variants.js";
import { createMonument } from "./monument.js";
import { createMonumentMesh } from "./monument-geometry.js";
import { varyMonument } from "./monument-variants.js";
import { createFerrisWheel } from "./ferris-wheel.js";
import { createFerrisWheelMesh } from "./ferris-wheel-geometry.js";
import { varyFerrisWheel } from "./ferris-wheel-variants.js";
import { createZoo } from "./zoo.js";
import { createZooMesh } from "./zoo-geometry.js";
import { varyZoo } from "./zoo-variants.js";
import { createWasteFacility } from "./waste.js";
import { createWasteFacilityMesh } from "./waste-geometry.js";
import { varyWasteFacility } from "./waste-variants.js";
import { createTransitFacility } from "./transit.js";
import { createTransitFacilityMesh } from "./transit-geometry.js";
import { varyTransitFacility } from "./transit-variants.js";
import { createStation } from "./station.js";
import { createStationMesh } from "./station-geometry.js";
import { varyStationMesh } from "./station-variants.js";
import { createMunicipalBuilding } from "./municipal.js";
import { createMunicipalBuildingMesh } from "./municipal-geometry.js";
import { varyMunicipalBuilding } from "./municipal-variants.js";
import type { ResourceId } from "../core/types/resource.js";

/** Resource cycle for generated factories, indexed by placement hash. */
const FACTORY_RESOURCES: readonly ResourceId[] = [
  "electricity",
  "food",
  "water",
];

/**
 * Fallback neighbourhood character for a placement whose district is not
 * known: the kind each building family reads as at street level, used so
 * environmental props still fit the surrounding streetscape.
 */
const FALLBACK_DISTRICT_KIND: Readonly<Record<string, DistrictKind>> = {
  house: "residential",
  restaurant: "commercial",
  grocery: "commercial",
  office: "commercial",
  factory: "industrial",
  warehouse: "industrial",
  waste: "industrial",
  recreation: "park",
  monument: "public",
  "ferris-wheel": "park",
  zoo: "park",
  school: "public",
  medical: "public",
  municipal: "public",
  transit: "public",
  station: "public",
};

/** FNV-1a-style 32-bit hash: seeds every derived choice from the placement id. */
function hashText(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Builds the entity and varied mesh for one generated building placement.
 *
 * The typed factory for the placement's kind receives a seed and capacities
 * derived deterministically from the placement id, so the same city always
 * renders identical buildings. Unknown kinds fall back to a plain wall-coloured
 * box instead of throwing: a definition may legitimately add kinds before
 * their detailed factory lands.
 */
export function createPlacementMesh(placement: BuildingPlacement): THREE.Group {
  const seed = hashText(placement.id);
  const position = placement.position;
  const group: THREE.Group = (() => {
    switch (placement.type) {
      case "house":
        return createHouseMesh(createHouse(placement.id, position, 6, seed));
      case "restaurant":
        return createRestaurantMesh(
          createRestaurant(placement.id, position, 20, seed)
        );
      case "grocery":
        return createGroceryMesh(
          createGrocery(placement.id, position, 30, seed)
        );
      case "office":
        return createOfficeMesh(
          createOffice(placement.id, position, 30 + (seed % 4) * 10, seed)
        );
      case "factory":
        return createFactoryMesh(
          createFactory(
            placement.id,
            position,
            15 + (seed % 3) * 5,
            FACTORY_RESOURCES[seed % FACTORY_RESOURCES.length],
            seed
          )
        );
      case "warehouse":
        return createWarehouseMesh(
          createWarehouse(placement.id, position, 300 + (seed % 5) * 100, seed)
        );
      case "school":
        return createSchoolMesh(
          createSchool(placement.id, position, 100, undefined, seed)
        );
      case "medical":
        return createMedicalMesh(
          createMedical(placement.id, position, 50, seed)
        );
      case "recreation":
        return createRecreationFacilityMesh(
          createRecreationFacility(placement.id, position, 90, seed)
        );
      case "monument":
        return createMonumentMesh(
          createMonument(placement.id, position, 30, seed)
        );
      case "ferris-wheel":
        return createFerrisWheelMesh(
          createFerrisWheel(placement.id, position, 60, seed)
        );
      case "zoo":
        return createZooMesh(createZoo(placement.id, position, 240, seed));
      case "waste":
        return createWasteFacilityMesh(
          createWasteFacility(placement.id, position, 200, seed)
        );
      case "transit":
        return createTransitFacilityMesh(
          createTransitFacility(
            placement.id,
            position,
            30,
            ["city"],
            [{ startHour: 0, endHour: 24, route: "city" }],
            seed
          )
        );
      case "station":
        return createStationMesh(createStation(placement.id, position, seed));
      case "municipal":
        return createMunicipalBuildingMesh(
          createMunicipalBuilding(
            placement.id,
            position,
            30,
            seed % 2 === 0 ? "depot" : "utility-office",
            seed
          )
        );
      default: {
        // Unknown kind: a plain block keeps the streetscape continuous.
        const geometry = new THREE.BoxGeometry(8, 6, 8);
        const material = new THREE.MeshStandardMaterial({
          color: BUILDING_WALL,
          roughness: 0.85,
          metalness: 0.0,
        });
        const mesh = new THREE.Mesh(geometry, material);
        mesh.position.set(position.x, 3, position.z);
        const roof = new THREE.Mesh(
          new THREE.BoxGeometry(8.6, 0.4, 8.6),
          new THREE.MeshStandardMaterial({
            color: BUILDING_ROOF,
            roughness: 0.9,
            metalness: 0.0,
          })
        );
        roof.position.set(position.x, 6.2, position.z);
        const fallback = new THREE.Group();
        fallback.add(mesh, roof);
        return fallback;
      }
    }
  })();

  // Several hundred buildings would blow the per-frame shadow pass; the
  // village-scale shadows belong to close-up scenery, not the whole city.
  group.traverse((child) => {
    child.castShadow = false;
  });
  return group;
}

/**
 * Applies the kind-specific seeded variation to a placement mesh.
 *
 * @param mesh - The placement mesh to vary.
 * @param placement - The placement whose kind selects the vary function.
 * @param districtKind - The owning district's kind, when known; storefront
 *   categories use it to enrich signage in commercial neighbourhoods.
 */
export function varyPlacementMesh(
  mesh: THREE.Group,
  placement: BuildingPlacement,
  districtKind?: DistrictKind
): void {
  const seed = hashText(placement.id);
  switch (placement.type) {
    case "house":
      varyHouse(mesh, seed, districtKind);
      break;
    case "restaurant":
      varyRestaurant(mesh, seed, districtKind);
      break;
    case "grocery":
      varyGrocery(mesh, seed, districtKind);
      break;
    case "office":
      varyOffice(mesh, seed);
      break;
    case "factory":
      varyFactory(mesh, seed);
      break;
    case "warehouse":
      varyWarehouse(mesh, seed);
      break;
    case "school":
      varySchool(mesh, seed);
      break;
    case "medical":
      varyMedical(mesh, seed);
      break;
    case "recreation":
      varyRecreationFacility(mesh, seed);
      break;
    case "monument":
      varyMonument(mesh, seed);
      break;
    case "ferris-wheel":
      varyFerrisWheel(mesh, seed);
      break;
    case "zoo":
      varyZoo(mesh, seed);
      break;
    case "waste":
      varyWasteFacility(mesh, seed);
      break;
    case "transit":
      varyTransitFacility(mesh, seed);
      break;
    case "station":
      varyStationMesh(mesh, seed);
      break;
    case "municipal":
      varyMunicipalBuilding(mesh, seed);
      break;
    default:
      break;
  }
}

/**
 * Builds every generated building and adds it to the scene under one group.
 * Per-mesh frustum culling stays on (the default), so off-screen buildings
 * cost no draw calls however many the city holds. Each varied building also
 * gathers its district-aware storytelling props (see `src/world/detail`):
 * the placement's own district kind drives them, falling back to the kind
 * its building family reads as when the district table is unavailable.
 *
 * @param scene - The scene to add the buildings group to.
 * @param placements - Every generated building placement.
 * @param districts - The city's materialised districts, mapped id→kind;
 *   optional, with a per-type fallback covering the gap.
 * @returns The group holding every building mesh, named "generated-buildings".
 */
export function addGeneratedBuildings(
  scene: THREE.Scene,
  placements: readonly BuildingPlacement[],
  districts?: readonly GeneratedDistrict[]
): THREE.Group {
  const kindById = new Map<string, DistrictKind>();
  for (const district of districts ?? []) {
    kindById.set(district.id, district.kind);
  }
  const group = new THREE.Group();
  group.name = "generated-buildings";
  for (const placement of placements) {
    const districtKind =
      kindById.get(placement.districtId) ??
      FALLBACK_DISTRICT_KIND[placement.type];
    const mesh = createPlacementMesh(placement);
    varyPlacementMesh(mesh, placement, districtKind);
    if (districtKind !== undefined) {
      addWorldDetailProps(mesh, {
        placementId: placement.id,
        districtKind,
      });
    }
    group.add(mesh);
  }
  scene.add(group);
  return group;
}
