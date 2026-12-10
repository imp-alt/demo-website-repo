import * as THREE from "three";
import { createWorld } from "./sim/world.js";
import { OccupancyTracker } from "./sim/occupancy.js";
import { enterBuildingActivity } from "./sim/activities/enter-building.js";
import { syncOccupancyMeshes } from "./render/occupancy.js";
import { createScene } from "./render/scene.js";
import { updateRenderer } from "./render/renderer.js";
import { DayNightSystem } from "./render/daynight/daynight.js";
import { CameraRig } from "./render/camera.js";
import { FixedTickClock } from "./sim/clock/index.js";
import { makeTickRate } from "./sim/clock/index.js";
import { buildRoadNetwork } from "./world/roads.js";
import { graphToRoadLayout } from "./nav/roads.js";
import { buildStreetFurniture } from "./world/furniture/furniture.js";
import { buildVegetation } from "./world/vegetation/vegetation.js";
import { createHouse } from "./buildings/house.js";
import { createHouseMesh } from "./buildings/house-geometry.js";
import { varyHouse } from "./buildings/house-variants.js";
import { createRestaurant } from "./buildings/restaurant.js";
import { createRestaurantMesh } from "./buildings/restaurant-geometry.js";
import { varyRestaurant } from "./buildings/restaurant-variants.js";
import { createGrocery } from "./buildings/grocery.js";
import { createGroceryMesh } from "./buildings/grocery-geometry.js";
import { varyGrocery } from "./buildings/grocery-variants.js";
import { createOffice } from "./buildings/office.js";
import { createOfficeMesh } from "./buildings/office-geometry.js";
import { varyOffice } from "./buildings/office-variants.js";
import { createFactory } from "./buildings/factory.js";
import { createFactoryMesh } from "./buildings/factory-geometry.js";
import { varyFactory } from "./buildings/factory-variants.js";
import { createWarehouse } from "./buildings/warehouse.js";
import { createWarehouseMesh } from "./buildings/warehouse-geometry.js";
import { varyWarehouse } from "./buildings/warehouse-variants.js";
import { createSchool } from "./buildings/school.js";
import { createSchoolMesh } from "./buildings/school-geometry.js";
import { varySchool } from "./buildings/school-variants.js";
import { createMedical } from "./buildings/medical.js";
import { createMedicalMesh } from "./buildings/medical-geometry.js";
import { varyMedical } from "./buildings/medical-variants.js";
import { createRecreationFacility } from "./buildings/recreation.js";
import { createRecreationFacilityMesh } from "./buildings/recreation-geometry.js";
import { varyRecreationFacility } from "./buildings/recreation-variants.js";
import { createWasteFacility } from "./buildings/waste.js";
import { createWasteFacilityMesh } from "./buildings/waste-geometry.js";
import { varyWasteFacility } from "./buildings/waste-variants.js";
import { createTransitFacility } from "./buildings/transit.js";
import { createTransitFacilityMesh } from "./buildings/transit-geometry.js";
import { varyTransitFacility } from "./buildings/transit-variants.js";
import { createMunicipalBuilding } from "./buildings/municipal.js";
import { createMunicipalBuildingMesh } from "./buildings/municipal-geometry.js";
import { varyMunicipalBuilding } from "./buildings/municipal-variants.js";
import { VehicleSystem } from "./sim/vehicles/index.js";
import type { VehiclePurpose } from "./sim/vehicles/index.js";
import { TrafficSystem } from "./sim/traffic/index.js";
import { TransitSystem } from "./sim/transit/index.js";
import type { Position } from "./core/types/index.js";
import {
  ACCENT_SIGN,
  ACCENT_WINDOW,
  VEGETATION_FOLIAGE,
} from "./render/palette.js";

// Create the world with one citizen and two buildings.
const world = createWorld();

// Create the simulation clock at 10 ticks per second.
const tickRate = makeTickRate(10);
const clock = new FixedTickClock(tickRate);

// Virtual occupancy: the citizen walks to building B, is occupied inside
// for a fixed stay, then emerges at building B's exit point.
const occupancyTracker = new OccupancyTracker();
const enterActivity = enterBuildingActivity(world.citizen, world.buildings[1], {
  navGraph: world.navGraph,
  tracker: occupancyTracker,
});
const STAY_SECONDS = 5;
let simTime = 0;
let insideSince: number | null = null;

// Vehicles drive the road network toward delivery and waste
// destinations. Traffic congestion slows them on crowded segments, and
// the rush-hour windows around the work day add commuter demand on top,
// while distinct vehicle models belong to later milestones; these entities
// carry only the purpose, destination, and movement data. Each shuttle
// runs between the two endpoints of the road network so its motion stays
// continuous. Transit buses run real routes instead — see the
// TransitSystem setup beside the transport facilities below.
const trafficSystem = new TrafficSystem(world.navGraph);
const vehicleSystem = new VehicleSystem(world.navGraph, {
  traffic: trafficSystem,
});
const transitSystem = new TransitSystem(world.navGraph);
const VEHICLE_SPEED = 6; // World units per simulated second.
const TICK_SECONDS = 1 / tickRate;
const roadEndpoints = world.navGraph.nodes.filter(
  (node) => node.kind === "road"
);
const endpointA = roadEndpoints[0];
const endpointB = roadEndpoints[roadEndpoints.length - 1];

vehicleSystem.registerVehicle("vehicle-delivery", "delivery", {
  start: endpointA.position,
  destination: endpointB.position,
  speed: VEHICLE_SPEED,
});
vehicleSystem.registerVehicle("vehicle-waste", "waste", {
  start: endpointB.position,
  destination: endpointA.position,
  speed: VEHICLE_SPEED,
});

// The endpoint each shuttle turns around at when it arrives; flipped on
// every arrival so the vehicles keep moving.
const vehicleTargets = new Map<string, Position>([
  ["vehicle-delivery", endpointB.position],
  ["vehicle-waste", endpointA.position],
]);

// Seconds elapsed since the last simulation tick; drives the render-side
// interpolation of vehicle meshes between tick positions.
let secondsSinceTick = 0;

// Subscribe to tick events to drive the enter-building activity.
clock.onTick(() => {
  const dt = 1 / tickRate; // Time per tick in seconds.
  simTime += dt;
  enterActivity.update(dt, simTime);
  if (enterActivity.isInside) {
    if (insideSince === null) {
      insideSince = simTime;
    } else if (simTime - insideSince >= STAY_SECONDS) {
      enterActivity.finish(simTime);
      insideSince = null;
    }
  }

  // Feed the traffic system the current hour of day so rush-hour demand
  // tracks the day/night cycle, then advance vehicle movement — which
  // records segment occupancy and slows vehicles on congested segments —
  // and re-dispatch arrivals to the far endpoint so the shuttles never
  // sit still.
  trafficSystem.setTimeOfDay(dayNight.hour);
  vehicleSystem.advance(dt);
  for (const [id, target] of vehicleTargets) {
    const snapshot = vehicleSystem.vehicleOf(id);
    if (!snapshot || snapshot.state !== "arrived") {
      continue;
    }
    const next =
      target === endpointB.position ? endpointA.position : endpointB.position;
    vehicleTargets.set(id, next);
    vehicleSystem.setDestination(id, next);
  }
  // Move the transit buses along their route, alight and board riders,
  // and send each arriving bus toward its next stop.
  transitSystem.advance(dt);
  secondsSinceTick = 0;
});

// Create the renderer first so it can be passed to createScene for shadow config.
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
document.body.appendChild(renderer.domElement);

// Create the scene (includes lighting and shadow setup).
const objects = createScene(renderer, world.citizen);

// Build the road network from the navigation graph.
buildRoadNetwork(objects.scene, world.navGraph);

// Line the streets with street furniture and vegetation. Both are placed
// deterministically from the road layout with fixed seeds, so the same world
// always renders the same verge detail.
const roadLayout = graphToRoadLayout(world.navGraph);
const FURNITURE_SEED = 20250214;
const VEGETATION_SEED = 777001;
buildStreetFurniture(objects.scene, roadLayout, FURNITURE_SEED);
buildVegetation(objects.scene, roadLayout, VEGETATION_SEED);

// One placeholder box mesh per vehicle, colored by purpose through the
// palette tokens; distinct vehicle models belong to a later milestone.
// Each mesh's position is synced every frame from the simulation's
// interpolated render position, never integrated separately.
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

// Create a residential house entity and add its mesh to the scene.
const house = createHouse("house-1", { x: 10, y: 0, z: 10 }, 6, 42);
const houseMesh = createHouseMesh(house);
varyHouse(houseMesh, house.seed);
objects.scene.add(houseMesh);

// Create a restaurant entity and add its mesh to the scene.
const restaurant = createRestaurant(
  "restaurant-1",
  { x: 14, y: 0, z: 0 },
  20,
  7
);
const restaurantMesh = createRestaurantMesh(restaurant);
varyRestaurant(restaurantMesh, restaurant.seed);
objects.scene.add(restaurantMesh);

// Create a grocery store entity and add its mesh to the scene.
const grocery = createGrocery("grocery-1", { x: 24, y: 0, z: 8 }, 30, 13);
const groceryMesh = createGroceryMesh(grocery);
varyGrocery(groceryMesh, grocery.seed);
objects.scene.add(groceryMesh);

// Create two commercial office entities with different seeds and capacities,
// on open ground clear of the buildings, the house, and the road corridor.
// Each mesh is varied by its seed so the two offices look distinct.
const officeA = createOffice("office-1", { x: 18, y: 0, z: 22 }, 30, 3);
const officeAMesh = createOfficeMesh(officeA);
varyOffice(officeAMesh, officeA.seed);
objects.scene.add(officeAMesh);

const officeB = createOffice("office-2", { x: 24, y: 0, z: -6 }, 45, 777);
const officeBMesh = createOfficeMesh(officeB);
varyOffice(officeBMesh, officeB.seed);
objects.scene.add(officeBMesh);

// Create two factory entities with different seeds and worker capacities,
// on open ground west of the village, clear of the buildings and the road
// corridor. Each mesh is varied by its seed so the two factories look
// distinct. Production logic itself belongs to M3.4; the entities only
// carry the output data and entry/exit points.
const factoryA = createFactory(
  "factory-1",
  { x: -32, y: 0, z: 30 },
  15,
  "electricity",
  99
);
const factoryAMesh = createFactoryMesh(factoryA);
varyFactory(factoryAMesh, factoryA.seed);
objects.scene.add(factoryAMesh);

const factoryB = createFactory(
  "factory-2",
  { x: -16, y: 0, z: 28 },
  20,
  "food",
  123
);
const factoryBMesh = createFactoryMesh(factoryB);
varyFactory(factoryBMesh, factoryB.seed);
objects.scene.add(factoryBMesh);

// Create two warehouse entities with different seeds and storage
// capacities, on open ground west of the village near the factory
// cluster, clear of the buildings and the road corridor. Each mesh is
// varied by its seed so the two warehouses look distinct. Inventory
// replenishment and delivery routes themselves belong to M3.5; the
// entities only carry the capacity, inventory data, and entry/exit points.
const warehouseA = createWarehouse(
  "warehouse-1",
  { x: -34, y: 0, z: 16 },
  300,
  21
);
const warehouseAMesh = createWarehouseMesh(warehouseA);
varyWarehouse(warehouseAMesh, warehouseA.seed);
objects.scene.add(warehouseAMesh);

const warehouseB = createWarehouse(
  "warehouse-2",
  { x: -14, y: 0, z: 6 },
  500,
  808
);
const warehouseBMesh = createWarehouseMesh(warehouseB);
varyWarehouse(warehouseBMesh, warehouseB.seed);
objects.scene.add(warehouseBMesh);

// Create two school entities with different seeds, student capacities,
// and timetables, on open ground west near the warehouse cluster, clear
// of the buildings and the road corridor. The schedule is data only;
// school-day behavior (bells, class occupancy, student logic) belongs to
// a later milestone. Each mesh is varied by its seed so the two schools
// look distinct.
const schoolA = createSchool(
  "school-1",
  { x: -28, y: 0, z: 4 },
  120,
  [
    { startHour: 8, endHour: 12, activity: "Morning classes" },
    { startHour: 12, endHour: 13, activity: "Lunch" },
    { startHour: 13, endHour: 15, activity: "Afternoon classes" },
  ],
  7
);
const schoolAMesh = createSchoolMesh(schoolA);
varySchool(schoolAMesh, schoolA.seed);
objects.scene.add(schoolAMesh);

const schoolB = createSchool(
  "school-2",
  { x: -24, y: 0, z: -8 },
  80,
  [{ startHour: 7, endHour: 15, activity: "Classes" }],
  88
);
const schoolBMesh = createSchoolMesh(schoolB);
varySchool(schoolBMesh, schoolB.seed);
objects.scene.add(schoolBMesh);

// Create two medical facility entities with different seeds and patient
// capacities, on open ground west of the village near the school and
// warehouse clusters, clear of the buildings and the road corridor.
// Health-system behavior (treatment, patient flow) is excluded; the
// entities only carry the capacity data and entry/exit points. Each mesh
// is varied by its seed so the two facilities look distinct.
const medicalA = createMedical("medical-1", { x: -40, y: 0, z: -8 }, 60, 12);
const medicalAMesh = createMedicalMesh(medicalA);
varyMedical(medicalAMesh, medicalA.seed);
objects.scene.add(medicalAMesh);

const medicalB = createMedical("medical-2", { x: -17, y: 0, z: 17 }, 35, 501);
const medicalBMesh = createMedicalMesh(medicalB);
varyMedical(medicalBMesh, medicalB.seed);
objects.scene.add(medicalBMesh);

// Create two recreational facility entities with different seeds and
// visitor capacities, on open ground south of the village clear of the
// buildings and the road corridor. Each mesh is varied by its seed so
// the two facilities look distinct. Leisure-visit behaviour (who visits,
// for how long) belongs to a later milestone; the entities only carry the
// capacity data and entry/exit points.
const recreationA = createRecreationFacility(
  "recreation-1",
  { x: -14, y: 0, z: -24 },
  120,
  23
);
const recreationAMesh = createRecreationFacilityMesh(recreationA);
varyRecreationFacility(recreationAMesh, recreationA.seed);
objects.scene.add(recreationAMesh);

const recreationB = createRecreationFacility(
  "recreation-2",
  { x: 16, y: 0, z: -24 },
  60,
  451
);
const recreationBMesh = createRecreationFacilityMesh(recreationB);
varyRecreationFacility(recreationBMesh, recreationB.seed);
objects.scene.add(recreationBMesh);

// Create two waste collection facility entities with different seeds and
// processing capacities, on open ground west of the village clear of the
// buildings and the road corridor. Each mesh is varied by its seed so the
// two facilities look distinct. Collection vehicles and waste-flow
// behavior belong to M3; the entities only carry the capacity data and
// entry/exit points.
const wasteA = createWasteFacility("waste-1", { x: -42, y: 0, z: 40 }, 250, 64);
const wasteAMesh = createWasteFacilityMesh(wasteA);
varyWasteFacility(wasteAMesh, wasteA.seed);
objects.scene.add(wasteAMesh);

const wasteB = createWasteFacility("waste-2", { x: -42, y: 0, z: 4 }, 180, 305);
const wasteBMesh = createWasteFacilityMesh(wasteB);
varyWasteFacility(wasteBMesh, wasteB.seed);
objects.scene.add(wasteBMesh);

// Create two public transport facility entities with different seeds,
// served routes, and timetables, on open ground west of the road
// corridor, clear of the building clusters. The facilities act as the
// stops of the transit route wired below; the timetable windows stay
// signage data because deep scheduling is excluded. Each mesh is varied
// by its seed so the two facilities look distinct.
const transitA = createTransitFacility(
  "transit-1",
  { x: -32, y: 0, z: -20 },
  40,
  ["12", "34", "78"],
  [
    { startHour: 5, endHour: 10, route: "12" },
    { startHour: 10, endHour: 13, route: "34" },
    { startHour: 13, endHour: 18, route: "78" },
    { startHour: 18, endHour: 23, route: "12" },
  ],
  77
);
const transitAMesh = createTransitFacilityMesh(transitA);
varyTransitFacility(transitAMesh, transitA.seed);
objects.scene.add(transitAMesh);

const transitB = createTransitFacility(
  "transit-2",
  { x: -18, y: 0, z: 42 },
  25,
  ["5", "23"],
  [
    { startHour: 6, endHour: 9, route: "5" },
    { startHour: 9, endHour: 16, route: "23" },
    { startHour: 16, endHour: 20, route: "5" },
  ],
  468
);
const transitBMesh = createTransitFacilityMesh(transitB);
varyTransitFacility(transitBMesh, transitB.seed);
objects.scene.add(transitBMesh);

// Public transportation: the two transport facilities are the route's
// stops, and one bus loops the route along the road network. Citizens
// choose transit through requestTrip when both stops share the route,
// then board, ride, and alight automatically; the system's state is
// inspectable through its read-only snapshots.
transitSystem.defineStop({ id: transitA.id, position: transitA.position });
transitSystem.defineStop({ id: transitB.id, position: transitB.position });
transitSystem.defineRoute({
  routeId: "12",
  stopIds: [transitA.id, transitB.id],
});
transitSystem.registerBus("bus-12", "12", {
  speed: VEHICLE_SPEED * 1.5,
  capacity: 12,
});

// One box mesh per transit bus, colored like the other transit-purpose
// vehicles; each mesh's position is synced every frame from the
// simulation's interpolated render position, never integrated separately.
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

// Create two municipal service buildings — a depot and a utility
// office — with different seeds and service capacities, on open ground
// east of the village, clear of the building clusters and the road
// corridor. Each mesh is varied by its seed so the two facilities look
// distinct. Service logic depth (vehicle dispatch, service-request
// handling) is excluded; the entities only carry the kind, capacity
// data, and entry/exit points.
const municipalDepot = createMunicipalBuilding(
  "municipal-depot",
  { x: 32, y: 0, z: 34 },
  12,
  "depot",
  214
);
const municipalDepotMesh = createMunicipalBuildingMesh(municipalDepot);
varyMunicipalBuilding(municipalDepotMesh, municipalDepot.seed);
objects.scene.add(municipalDepotMesh);

const municipalOffice = createMunicipalBuilding(
  "municipal-utility-office",
  { x: 38, y: 0, z: 8 },
  40,
  "utility-office",
  651
);
const municipalOfficeMesh = createMunicipalBuildingMesh(municipalOffice);
varyMunicipalBuilding(municipalOfficeMesh, municipalOffice.seed);
objects.scene.add(municipalOfficeMesh);

// Create the camera rig with orbit controls.
const rig = new CameraRig(renderer.domElement);

// Day/night cycle: one in-world day every two real minutes, starting in the
// afternoon so the first view is daylight and night arrives shortly after.
const dayNight = new DayNightSystem({ secondsPerDay: 120, startHour: 14 });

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

function animate(): void {
  requestAnimationFrame(animate);

  const currentTime = performance.now();
  const elapsed = (currentTime - lastTime) / 1000; // Convert to seconds.
  lastTime = currentTime;

  // Advance and apply the day/night cycle (sky, lights, emissives) before
  // the clock fires ticks: the tick handler reads the current hour from
  // here for traffic demand, so the hour must not lag behind the tick.
  dayNight.advance(elapsed);
  dayNight.apply(objects.scene, objects.lights);

  // Advance the simulation clock by the elapsed time.
  clock.update(elapsed);

  // Update the renderer to reflect the current simulation state.
  updateRenderer(objects, world);

  // Hide the citizen mesh while they are occupied inside a building.
  syncOccupancyMeshes(
    [{ citizen: world.citizen, mesh: objects.citizenMesh }],
    occupancyTracker
  );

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
