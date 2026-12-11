import * as THREE from "three";
import { addGeneratedBuildings } from "../../buildings/placement-meshes.js";
import { graphToRoadLayout } from "../../nav/roads.js";
import {
  ACCENT_SIGN,
  ACCENT_WINDOW,
  VEGETATION_FOLIAGE,
} from "../../render/palette.js";
import { CitizenCrowdRenderer } from "../../render/crowd.js";
import type { LiveWorld } from "../../sim/live-world.js";
import type { VehiclePurpose } from "../../sim/vehicles/index.js";
import { buildStreetFurniture } from "../../world/furniture/furniture.js";
import { buildVegetation } from "../../world/vegetation/vegetation.js";
import { buildRoadNetwork } from "../../world/roads.js";

/** Body height of every vehicle and bus box; meshes rest just above it. */
export const VEHICLE_BODY_HEIGHT = 1.4;
/** Rest above the road surface. */
export const VEHICLE_MESH_Y_OFFSET = VEHICLE_BODY_HEIGHT / 2 + 0.06;

// Furniture and vegetation seeds are fixed constants of the scene, not of
// the world seed: the same city always renders the same streetscape.
const FURNITURE_SEED = 20250214;
const VEGETATION_SEED = 777001;

/** Mesh handles the frame loop needs to keep in sync with simulation state. */
export interface SceneContent {
  /** Instanced building group whose mesh names resolve placement ids. */
  readonly buildingsGroup: THREE.Group;
  /** The crowd's single instanced batch of citizens. */
  readonly crowd: CitizenCrowdRenderer;
  /** One mesh per registered shuttle, keyed by vehicle id. */
  readonly vehicleMeshes: ReadonlyMap<string, THREE.Mesh>;
  /** One mesh per registered bus, keyed by bus id. */
  readonly busMeshes: ReadonlyMap<string, THREE.Mesh>;
}

/**
 * Builds all static and entity scene content for the live world: road
 * network, street furniture, vegetation, generated building meshes, vehicle
 * and bus meshes, and the citizen crowd. Everything here is deterministic
 * from the world and the fixed scene seeds, so the same world always
 * renders the same city.
 */
export function buildSceneContent(
  scene: THREE.Scene,
  world: LiveWorld
): SceneContent {
  // Road network, street furniture, and vegetation from the generated graph.
  // All three are deterministic from the layout and seeded above, so the
  // same world always renders the same streetscape.
  const roadLayout = graphToRoadLayout(world.scaleWorld.navGraph);
  buildRoadNetwork(scene, world.scaleWorld.navGraph);
  buildStreetFurniture(scene, roadLayout, FURNITURE_SEED);
  buildVegetation(scene, roadLayout, VEGETATION_SEED);

  // Every generated placement becomes its typed building entity mesh; seeds
  // derive from placement ids, so one city always looks the same. Districts
  // travel alongside the placements so variation and environmental props can
  // read each neighbourhood's kind.
  const buildingsGroup = addGeneratedBuildings(
    scene,
    world.scaleWorld.city.buildings,
    world.scaleWorld.city.districts
  );

  // One box geometry and one material per vehicle purpose, shared by every
  // vehicle and bus mesh: the bodies are identical shapes differing only by
  // transform and purpose colour, so sharing keeps a single geometry upload
  // instead of one allocation per mesh.
  const vehicleBodyColors: Record<VehiclePurpose, number> = {
    delivery: ACCENT_SIGN,
    waste: VEGETATION_FOLIAGE,
    transit: ACCENT_WINDOW,
  };
  const vehicleBodyGeometry = new THREE.BoxGeometry(
    1.8,
    VEHICLE_BODY_HEIGHT,
    3.2
  );
  const vehicleBodyMaterials = new Map<
    VehiclePurpose,
    THREE.MeshStandardMaterial
  >(
    (Object.keys(vehicleBodyColors) as VehiclePurpose[]).map((purpose) => [
      purpose,
      new THREE.MeshStandardMaterial({
        color: vehicleBodyColors[purpose],
        roughness: 0.6,
        metalness: 0.0,
      }),
    ])
  );

  const vehicleMeshes = new Map<string, THREE.Mesh>();

  // A small cab/windshield marker flush with each body's front face: the box
  // bodies are otherwise symmetric, so without it the heading a vehicle faces
  // would be invisible. Local +Z is the facing axis the heading helper writes.
  const cabMarkerGeometry = new THREE.BoxGeometry(1.4, 0.5, 0.6);
  const cabMarkerMaterial = new THREE.MeshStandardMaterial({
    color: ACCENT_WINDOW,
    roughness: 0.3,
    metalness: 0.1,
  });
  const addCabMarker = (mesh: THREE.Mesh): void => {
    const cab = new THREE.Mesh(cabMarkerGeometry, cabMarkerMaterial);
    cab.position.set(0, 0.45, 1.3);
    mesh.add(cab);
  };

  for (const id of world.vehicleSystem.listVehicleIds()) {
    const snapshot = world.vehicleSystem.vehicleOf(id);
    if (!snapshot) {
      continue;
    }
    const mesh = new THREE.Mesh(
      vehicleBodyGeometry,
      vehicleBodyMaterials.get(snapshot.purpose)!
    );
    mesh.castShadow = true;
    addCabMarker(mesh);
    scene.add(mesh);
    vehicleMeshes.set(id, mesh);
  }

  // Public transportation: one mesh per registered bus. Cities without two
  // transit placements register no route, so this stays empty.
  const busMeshes = new Map<string, THREE.Mesh>();
  for (const id of world.transitSystem.listBusIds()) {
    const mesh = new THREE.Mesh(
      vehicleBodyGeometry,
      vehicleBodyMaterials.get("transit")!
    );
    mesh.castShadow = true;
    addCabMarker(mesh);
    scene.add(mesh);
    busMeshes.set(id, mesh);
  }

  const crowd = new CitizenCrowdRenderer(scene, world.scaleWorld.citizens);

  return { buildingsGroup, crowd, vehicleMeshes, busMeshes };
}
