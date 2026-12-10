import * as THREE from "three";
import { CitySimulation } from "./sim/city/index.js";
import { AdaptiveUpdatePolicy } from "./sim/adaptive/index.js";
import { RenderStateGate } from "./render/adaptive/index.js";
import { FixedTickClock, makeTickRate } from "./sim/clock/index.js";
import { VehicleSystem } from "./sim/vehicles/index.js";
import type { VehiclePurpose } from "./sim/vehicles/index.js";
import { TrafficSystem } from "./sim/traffic/index.js";
import { TransitSystem } from "./sim/transit/index.js";
import { createScene } from "./render/scene.js";
import { DayNightSystem } from "./render/daynight/daynight.js";
import { CameraRig } from "./render/camera.js";
import { createCitizenMesh } from "./render/citizen.js";
import { varyAppearance } from "./render/citizen-appearance.js";
import {
  syncOccupancyMeshes,
  type CitizenMeshPair,
} from "./render/occupancy.js";
import {
  ACCENT_SIGN,
  ACCENT_WINDOW,
  VEGETATION_FOLIAGE,
} from "./render/palette.js";
import { buildRoadNetwork } from "./world/roads.js";
import { graphToRoadLayout } from "./nav/roads.js";
import { buildStreetFurniture } from "./world/furniture/furniture.js";
import { buildVegetation } from "./world/vegetation/vegetation.js";
import { createHouseMesh } from "./buildings/house-geometry.js";
import { varyHouse } from "./buildings/house-variants.js";
import type { House } from "./buildings/house-types.js";
import { createRestaurantMesh } from "./buildings/restaurant-geometry.js";
import { varyRestaurant } from "./buildings/restaurant-variants.js";
import type { Restaurant } from "./buildings/restaurant-types.js";
import { createGroceryMesh } from "./buildings/grocery-geometry.js";
import { varyGrocery } from "./buildings/grocery-variants.js";
import type { Grocery } from "./buildings/grocery-types.js";
import { createOfficeMesh } from "./buildings/office-geometry.js";
import { varyOffice } from "./buildings/office-variants.js";
import type { Office } from "./buildings/office-types.js";
import { createFactoryMesh } from "./buildings/factory-geometry.js";
import { varyFactory } from "./buildings/factory-variants.js";
import type { Factory } from "./buildings/factory-types.js";
import { createWarehouseMesh } from "./buildings/warehouse-geometry.js";
import { varyWarehouse } from "./buildings/warehouse-variants.js";
import type { Warehouse } from "./buildings/warehouse-types.js";
import { createSchoolMesh } from "./buildings/school-geometry.js";
import { varySchool } from "./buildings/school-variants.js";
import type { School } from "./buildings/school-types.js";
import { createMedicalMesh } from "./buildings/medical-geometry.js";
import { varyMedical } from "./buildings/medical-variants.js";
import type { Medical } from "./buildings/medical-types.js";
import { createRecreationFacilityMesh } from "./buildings/recreation-geometry.js";
import { varyRecreationFacility } from "./buildings/recreation-variants.js";
import type { RecreationFacility } from "./buildings/recreation-types.js";
import { createWasteFacilityMesh } from "./buildings/waste-geometry.js";
import { varyWasteFacility } from "./buildings/waste-variants.js";
import type { WasteFacility } from "./buildings/waste-types.js";
import { createTransitFacilityMesh } from "./buildings/transit-geometry.js";
import { varyTransitFacility } from "./buildings/transit-variants.js";
import type { TransitFacility } from "./buildings/transit-types.js";
import { createMunicipalBuildingMesh } from "./buildings/municipal-geometry.js";
import { varyMunicipalBuilding } from "./buildings/municipal-variants.js";
import type { MunicipalBuilding } from "./buildings/municipal-types.js";
import type { Building, Position } from "./core/types/index.js";

// Distance-banded update cadence: citizens far from the camera simulate at
// a reduced tick frequency while their deferred seconds flush together on
// due ticks, so slowing never silently drops simulated time.
const adaptiveDetail = new AdaptiveUpdatePolicy();

// The city: one generated world of dozens of buildings running a population
// of 100+ citizens through the needs → decide → travel → stay loop. The
// renderer below is a pure consumer of this simulation's read-only state.
const simulation = new CitySimulation({
  updateGate: (citizenId, tick) => adaptiveDetail.shouldRun(citizenId, tick),
});

// Simulation clock at 10 ticks per second; every tick advances the whole
// city by one fixed step.
const TICKS_PER_SECOND = 10;
const TICK_SECONDS = 1 / TICKS_PER_SECOND;
const clock = new FixedTickClock(makeTickRate(TICKS_PER_SECOND));

// Traffic congestion tracks the simulated hour, so rush-hour demand follows
// the same day the citizens' decisions and district hours follow. Transit
// buses run real routes on the same network — see the TransitSystem setup
// beside the bus meshes below.
const trafficSystem = new TrafficSystem(simulation.navGraph);
// Public transportation runs on the same generated road network; its stops
// come from the city's transport facilities, wired beside the bus meshes.
const transitSystem = new TransitSystem(simulation.navGraph);
const vehicleSystem = new VehicleSystem(simulation.navGraph, {
  traffic: trafficSystem,
});

// Purposeful shuttles keep the streets alive: delivery, waste, and transit
// vehicles drive between three corridor endpoints of the generated road
// grid. Each shuttle turns around at whichever endpoint of its pair it
// reaches, so its motion never stops. Distinct vehicle models belong to a
// later milestone; these carry only purpose, destination, and movement data.
const roadNodes = simulation.navGraph.nodes.filter(
  (node) => node.kind === "road"
);
const endpointA = roadNodes[0].position;
const endpointB = roadNodes[roadNodes.length - 1].position;
const endpointMid = roadNodes[Math.floor(roadNodes.length / 2)].position;

const VEHICLE_SPECS: ReadonlyArray<{
  readonly purpose: VehiclePurpose;
  readonly speed: number;
}> = [
  { purpose: "delivery", speed: 6 },
  { purpose: "waste", speed: 5 },
  { purpose: "transit", speed: 9 },
];

const endpointPairs: readonly (readonly [Position, Position])[] = [
  [endpointA, endpointB],
  [endpointA, endpointMid],
  [endpointMid, endpointB],
];

/** The two endpoints a shuttle drives between, for turn-around routing. */
interface ShuttleRoute {
  readonly a: Position;
  readonly b: Position;
}

const shuttleRoutes = new Map<string, ShuttleRoute>();
const shuttleTargets = new Map<string, Position>();
for (let i = 0; i < 9; i += 1) {
  const spec = VEHICLE_SPECS[i % VEHICLE_SPECS.length];
  const [from, to] =
    endpointPairs[Math.floor(i / VEHICLE_SPECS.length) % endpointPairs.length];
  const reversed = i % 2 === 1;
  const start = reversed ? to : from;
  const destination = reversed ? from : to;
  const id = `vehicle-${String(i)}-${spec.purpose}`;
  vehicleSystem.registerVehicle(id, spec.purpose, {
    start,
    destination,
    speed: spec.speed,
  });
  shuttleRoutes.set(id, { a: from, b: to });
  shuttleTargets.set(id, destination);
}

// Seconds elapsed since the last simulation tick; drives the render-side
// interpolation of vehicle meshes between tick positions.
let secondsSinceTick = 0;

// Camera→citizen distances refresh every few ticks rather than every tick:
// the bands move slowly relative to the tick rate, and recomputing every
// tick would cost more than the reduced-frequency updates save.
const ADAPTIVE_DISTANCE_REFRESH_TICKS = 5;

function feedAdaptiveDistances(): void {
  const cameraPosition = rig.camera.position;
  const distances = new Map<string, number>();
  for (const citizen of simulation.citizens) {
    distances.set(
      citizen.id,
      Math.hypot(
        citizen.position.x - cameraPosition.x,
        citizen.position.y - cameraPosition.y,
        citizen.position.z - cameraPosition.z
      )
    );
  }
  adaptiveDetail.setDistances(distances);
}

clock.onTick((tick) => {
  if (tick % ADAPTIVE_DISTANCE_REFRESH_TICKS === 0) {
    feedAdaptiveDistances();
  }
  simulation.update(TICK_SECONDS);
  trafficSystem.setTimeOfDay(simulation.timeOfDay);
  vehicleSystem.advance(TICK_SECONDS);

  // Re-dispatch arrivals toward the far endpoint of their pair so the
  // shuttles never sit still.
  for (const [id, target] of shuttleTargets) {
    const snapshot = vehicleSystem.vehicleOf(id);
    if (!snapshot || snapshot.state !== "arrived") {
      continue;
    }
    const route = shuttleRoutes.get(id);
    if (!route) {
      continue;
    }
    const sameAsA =
      target.x === route.a.x &&
      target.y === route.a.y &&
      target.z === route.a.z;
    const next = sameAsA ? route.b : route.a;
    shuttleTargets.set(id, next);
    vehicleSystem.setDestination(id, next);
  }

  // Move the transit buses along their route, serve each stop, and board
  // and alight riders automatically.
  transitSystem.advance(TICK_SECONDS);
  secondsSinceTick = 0;
});

// Create the renderer first so it can be passed to createScene for shadow config.
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
document.body.appendChild(renderer.domElement);

// Scene scaffolding sized to the generated city's map extent.
const groundSize =
  Math.max(simulation.mapSize.width, simulation.mapSize.depth) + 60;
const objects = createScene(renderer, { groundSize });

// Build the road network from the navigation graph.
buildRoadNetwork(objects.scene, simulation.navGraph);

// Line the streets with street furniture and vegetation. Both are placed
// deterministically from the road layout with fixed seeds, so the same city
// always renders the same verge detail.
const roadLayout = graphToRoadLayout(simulation.navGraph);
const FURNITURE_SEED = 20250214;
const VEGETATION_SEED = 777001;
buildStreetFurniture(objects.scene, roadLayout, FURNITURE_SEED);
buildVegetation(objects.scene, roadLayout, VEGETATION_SEED);

// Every generated building becomes its typed mesh, varied by the seed the
// assembly assigned it. Assembly builds each placement with the factory
// matching its kind, so the entity casts below are sound.
const BUILDING_MESH_BUILDERS: Record<
  string,
  (entity: Building) => THREE.Object3D
> = {
  house: (entity) => {
    const house = entity as House;
    const mesh = createHouseMesh(house);
    varyHouse(mesh, house.seed);
    return mesh;
  },
  restaurant: (entity) => {
    const restaurant = entity as Restaurant;
    const mesh = createRestaurantMesh(restaurant);
    varyRestaurant(mesh, restaurant.seed);
    return mesh;
  },
  grocery: (entity) => {
    const grocery = entity as Grocery;
    const mesh = createGroceryMesh(grocery);
    varyGrocery(mesh, grocery.seed);
    return mesh;
  },
  office: (entity) => {
    const office = entity as Office;
    const mesh = createOfficeMesh(office);
    varyOffice(mesh, office.seed);
    return mesh;
  },
  factory: (entity) => {
    const factory = entity as Factory;
    const mesh = createFactoryMesh(factory);
    varyFactory(mesh, factory.seed);
    return mesh;
  },
  warehouse: (entity) => {
    const warehouse = entity as Warehouse;
    const mesh = createWarehouseMesh(warehouse);
    varyWarehouse(mesh, warehouse.seed);
    return mesh;
  },
  school: (entity) => {
    const school = entity as School;
    const mesh = createSchoolMesh(school);
    varySchool(mesh, school.seed);
    return mesh;
  },
  medical: (entity) => {
    const medical = entity as Medical;
    const mesh = createMedicalMesh(medical);
    varyMedical(mesh, medical.seed);
    return mesh;
  },
  recreation: (entity) => {
    const facility = entity as RecreationFacility;
    const mesh = createRecreationFacilityMesh(facility);
    varyRecreationFacility(mesh, facility.seed);
    return mesh;
  },
  waste: (entity) => {
    const facility = entity as WasteFacility;
    const mesh = createWasteFacilityMesh(facility);
    varyWasteFacility(mesh, facility.seed);
    return mesh;
  },
  transit: (entity) => {
    const facility = entity as TransitFacility;
    const mesh = createTransitFacilityMesh(facility);
    varyTransitFacility(mesh, facility.seed);
    return mesh;
  },
  municipal: (entity) => {
    const building = entity as MunicipalBuilding;
    const mesh = createMunicipalBuildingMesh(building);
    varyMunicipalBuilding(mesh, building.seed);
    return mesh;
  },
};

for (const cityBuilding of simulation.cityBuildings) {
  const builder = BUILDING_MESH_BUILDERS[cityBuilding.kind];
  if (builder === undefined) {
    throw new Error(`No mesh builder for building kind "${cityBuilding.kind}"`);
  }
  objects.scene.add(builder(cityBuilding.entity));
}

// One low-poly capsule per inhabitant, colored by the seeded appearance
// variation. Crowd tuning keeps the meshes unshadowed: a hundred shadow
// casters would cost frame rate for little visible gain at city scale, and
// instancing/LOD belongs to the performance milestone. Positions and
// visibility sync every frame from simulation truth via syncOccupancyMeshes,
// which hides a citizen while they occupy a building.
const citizenMeshes: CitizenMeshPair[] = [];
for (const citizen of simulation.citizens) {
  const mesh = createCitizenMesh(citizen);
  const appearanceSeed =
    (citizen as { identity?: { appearanceSeed?: number } }).identity
      ?.appearanceSeed ?? 0;
  varyAppearance(mesh, appearanceSeed);
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  objects.scene.add(mesh);
  citizenMeshes.push({ citizen, mesh });
}

// One box mesh per vehicle, colored by purpose through the palette tokens;
// geometry and materials are shared across the fleet. Each mesh's position
// is synced every frame from the simulation's interpolated render position,
// never integrated separately.
const VEHICLE_BODY_HEIGHT = 1.4;
const VEHICLE_MESH_Y_OFFSET = VEHICLE_BODY_HEIGHT / 2 + 0.06; // Rest above the road surface.
const vehicleBodyColors: Record<VehiclePurpose, number> = {
  delivery: ACCENT_SIGN,
  waste: VEGETATION_FOLIAGE,
  transit: ACCENT_WINDOW,
};
// One box geometry and one material per purpose, shared by every vehicle
// and bus mesh: the bodies are identical shapes differing only by transform
// and purpose colour, so sharing keeps a single geometry upload instead of
// one allocation per mesh.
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
for (const id of vehicleSystem.listVehicleIds()) {
  const snapshot = vehicleSystem.vehicleOf(id);
  if (!snapshot) {
    continue;
  }
  const mesh = new THREE.Mesh(
    vehicleBodyGeometry,
    vehicleBodyMaterials.get(snapshot.purpose)!
  );
  mesh.castShadow = true;
  objects.scene.add(mesh);
  vehicleMeshes.set(id, mesh);
}

// Public transportation over the generated city: every generated transport
// facility becomes a stop, and once the city holds at least two of them one
// bus loops the first pair of stops along the road network — boarding,
// riding, and alighting happen inside the transit system. A city whose seed
// placed fewer than two transport facilities simply runs no bus service.
const transitStops = simulation.cityBuildings.filter(
  (building) => building.kind === "transit"
);
const BUS_SPEED = 9; // Matches the transit shuttles' pace.
const BUS_CAPACITY = 12;
if (transitStops.length >= 2) {
  const [firstStop, secondStop] = transitStops;
  transitSystem.defineStop({
    id: firstStop.entity.id,
    position: firstStop.entity.position,
  });
  transitSystem.defineStop({
    id: secondStop.entity.id,
    position: secondStop.entity.position,
  });
  transitSystem.defineRoute({
    routeId: "crosstown",
    stopIds: [firstStop.entity.id, secondStop.entity.id],
  });
  transitSystem.registerBus("bus-crosstown", "crosstown", {
    speed: BUS_SPEED,
    capacity: BUS_CAPACITY,
  });
}

// One box mesh per transit bus, sharing the vehicle body geometry and the
// transit-purpose material; each mesh's position is synced every frame from
// the transit system's interpolated positions, never integrated separately.
const busMeshes = new Map<string, THREE.Mesh>();
for (const id of transitSystem.listBusIds()) {
  const mesh = new THREE.Mesh(
    vehicleBodyGeometry,
    vehicleBodyMaterials.get("transit")!
  );
  mesh.castShadow = true;
  objects.scene.add(mesh);
  busMeshes.set(id, mesh);
}

// Create the camera rig with orbit controls.
const rig = new CameraRig(renderer.domElement);

// Day/night cycle locked to the simulation's own day length and start hour,
// so lit windows and district hours tell the same story.
const dayNight = new DayNightSystem({
  secondsPerDay: simulation.secondsPerDay,
  startHour: simulation.startHour,
});

// Start the simulation clock.
clock.resume();

// Handle window resize.
window.addEventListener("resize", () => {
  const width = window.innerWidth;
  const height = window.innerHeight;
  renderer.setSize(width, height);
  rig.resize(width, height);
});

// Animation loop: update simulation and render.
let lastTime = performance.now();

// Collapses bursts of simulation ticks into one render pass: when catch-up
// ticks pile up between frames, only the final state is synced and drawn —
// never every intermediate one.
const frameGate = new RenderStateGate();

function animate(): void {
  requestAnimationFrame(animate);

  const currentTime = performance.now();
  const elapsed = (currentTime - lastTime) / 1000; // Convert to seconds.
  lastTime = currentTime;

  // Advance and apply the day/night cycle (sky, lights, emissives) before
  // the clock fires ticks: the tick handler reads the simulated hour, and
  // the visual sky must not lag the simulation it illustrates.
  dayNight.advance(elapsed);
  dayNight.apply(objects.scene, objects.lights);

  // Advance the simulation clock by the elapsed time.
  const ticksFired = clock.update(elapsed);

  // Sync citizen meshes only when the simulation advanced: catch-up ticks
  // collapse into this single pass over the final state, and idle frames
  // skip the sweep entirely because meshes already hold current truth.
  // Position comes from sim truth; visibility hides a citizen while they
  // occupy a building.
  if (frameGate.recordTicks(ticksFired)) {
    syncOccupancyMeshes(citizenMeshes, simulation.occupancy);
    frameGate.markRendered();
  }

  // Sync vehicle meshes with the fraction of the current tick interval
  // already elapsed, blending each vehicle between its previous and
  // current simulation-tick positions.
  secondsSinceTick += elapsed;
  const vehicleAlpha = Math.min(1, secondsSinceTick / TICK_SECONDS);
  for (const [id, mesh] of vehicleMeshes) {
    const position = vehicleSystem.renderPosition(id, vehicleAlpha);
    if (!position) {
      continue;
    }
    mesh.position.set(
      position.x,
      position.y + VEHICLE_MESH_Y_OFFSET,
      position.z
    );
  }

  // Sync transit bus meshes the same way, from the transit system's
  // interpolated positions.
  for (const [id, mesh] of busMeshes) {
    const position = transitSystem.renderPosition(id, vehicleAlpha);
    if (!position) {
      continue;
    }
    mesh.position.set(
      position.x,
      position.y + VEHICLE_MESH_Y_OFFSET,
      position.z
    );
  }

  // Update camera rig (orbit damping).
  rig.update();

  // Render the scene using the rig's camera.
  renderer.render(objects.scene, rig.camera);
}

animate();
