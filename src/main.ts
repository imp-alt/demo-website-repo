import * as THREE from "three";
import { createScene } from "./render/scene.js";
import { DayNightSystem } from "./render/daynight/daynight.js";
import { CameraSuite } from "./render/cameras/index.js";
import { CitizenCrowdRenderer } from "./render/crowd.js";
import { FixedTickClock } from "./sim/clock/index.js";
import { makeTickRate } from "./sim/clock/index.js";
import {
  createScaleCityWorld,
  PopulationSim,
  DEFAULT_SCALE_SEED,
  DEFAULT_SCALE_POPULATION,
} from "./sim/population.js";
import { addGeneratedBuildings } from "./buildings/placement-meshes.js";
import { buildRoadNetwork } from "./world/roads.js";
import { graphToRoadLayout } from "./nav/roads.js";
import { buildStreetFurniture } from "./world/furniture/furniture.js";
import { buildVegetation } from "./world/vegetation/vegetation.js";
import { VehicleSystem } from "./sim/vehicles/index.js";
import type { VehiclePurpose } from "./sim/vehicles/index.js";
import { roadSegmentKey, TrafficSystem } from "./sim/traffic/index.js";
import { TransitSystem } from "./sim/transit/index.js";
import { AdaptiveUpdatePolicy } from "./sim/adaptive/index.js";
import { ActivityHistoryTracker } from "./sim/history/index.js";
import { RenderStateGate } from "./render/adaptive/index.js";
import {
  createOverlayPanel,
  OverlayManager,
  type OverlayEntity,
} from "./render/overlays/index.js";
import { WasteStorageSystem } from "./sim/waste/storage/index.js";
import { CleanlinessSystem } from "./sim/environment/cleanliness/index.js";
import {
  type BuildingRates,
  UtilityNetwork,
} from "./sim/municipal/utilities/index.js";
import { ELECTRICITY, WATER } from "./core/types/index.js";
import {
  SimulationControls,
  createControlsPanel,
} from "./ui/controls/index.js";
import {
  applyParams,
  buildWorldSnapshot,
  clearWorldParams,
  createPersistencePanel,
  MAX_POPULATION,
  MIN_POPULATION,
  type PanelOutcome,
} from "./ui/persistence/index.js";
import { clear, load, parseURL, save } from "./persist/index.js";
import {
  BUILDING_MARKER_RADIUS,
  CITIZEN_MARKER_RADIUS,
  SelectionController,
  SelectionHighlight,
  buildingIdByMeshName,
} from "./render/selection/index.js";
import {
  InspectionPanel,
  buildInspectionPanel,
  createInspectionSource,
} from "./ui/inspection/index.js";
import { FrameBudget, type AdaptiveLevel } from "./render/perf/frame-budget.js";
import type { Position } from "./core/types/index.js";
import {
  ACCENT_SIGN,
  ACCENT_WINDOW,
  VEGETATION_FOLIAGE,
} from "./render/palette.js";

// --- Scale configuration ---------------------------------------------------
// The world comes from URL parameters so observers can reproduce a city or
// probe smaller populations; defaults land on the scale target of 1,000
// inhabitants across roughly two hundred generated buildings.
const urlState = parseURL(window.location.search);

const WORLD_SEED =
  urlState.seed !== null && urlState.seed > 0
    ? urlState.seed
    : DEFAULT_SCALE_SEED;
const POPULATION =
  urlState.population !== null &&
  urlState.population >= MIN_POPULATION &&
  urlState.population <= MAX_POPULATION
    ? urlState.population
    : DEFAULT_SCALE_POPULATION;
const SHOW_PERF_OVERLAY = new URLSearchParams(window.location.search).has(
  "perf"
);

// --- Simulation ------------------------------------------------------------
// One seeded city: generated layout, navigation graph, building entities and
// the resident population, assembled deterministically from the seed.
const scaleWorld = createScaleCityWorld({
  seed: WORLD_SEED,
  population: POPULATION,
});

// Distance-banded update cadence: citizens far from the camera simulate at
// a reduced tick frequency while their deferred seconds flush together on
// due ticks, so slowing never silently drops simulated time.
const adaptiveDetail = new AdaptiveUpdatePolicy();
const populationSim = new PopulationSim(scaleWorld, {
  updateGate: (citizenId, tick) => adaptiveDetail.shouldRun(citizenId, tick),
});

// Simulation clock at 10 ticks per second; every tick steps the whole
// population one fixed interval along its walked routes.
const tickRate = makeTickRate(10);
const clock = new FixedTickClock(tickRate);
const TICK_SECONDS = 1 / tickRate;

// Vehicles drive the road network toward delivery and waste destinations.
// Traffic congestion slows them on crowded segments, and rush-hour windows
// around the work day add commuter demand. Each shuttle runs between two
// endpoints of the road network so its motion stays continuous.
const trafficSystem = new TrafficSystem(scaleWorld.navGraph);

// --- Systems feeding the simulation overlays -------------------------------
// The waste ledger registers one storage container per generated
// placement; cleanliness groups those containers by district. The utility
// network registers every building with kind-based consumption rates and
// supplies sized above total demand. All three are pure state modules —
// the tick loop drives them, and the overlay layers only read snapshots.
const WASTE_CONTAINER_CAPACITY = 40;
const wasteStorageSystem = new WasteStorageSystem();
for (const placement of scaleWorld.city.buildings) {
  wasteStorageSystem.registerBuildingStorage(
    placement.id,
    WASTE_CONTAINER_CAPACITY
  );
}
const cleanlinessSystem = new CleanlinessSystem(wasteStorageSystem);
for (const district of scaleWorld.city.districts) {
  cleanlinessSystem.registerDistrict(
    district.id,
    scaleWorld.city.buildings
      .filter((placement) => placement.districtId === district.id)
      .map((placement) => placement.id)
  );
}

/** Per-second consumption rates by building kind, in utility units. */
function utilityRatesFor(type: string): BuildingRates {
  switch (type) {
    case "house":
      return { electricity: 0.06, water: 0.05 };
    case "grocery":
    case "restaurant":
    case "office":
      return { electricity: 0.12, water: 0.1 };
    case "factory":
    case "warehouse":
    case "waste":
      return { electricity: 0.2, water: 0.08 };
    default:
      return { electricity: 0.08, water: 0.08 };
  }
}

const utilityNetwork = new UtilityNetwork();
let totalElectricityDemand = 0;
let totalWaterDemand = 0;
for (const placement of scaleWorld.city.buildings) {
  const rates = utilityRatesFor(placement.type);
  utilityNetwork.registerBuilding(placement.id, rates);
  totalElectricityDemand += rates.electricity;
  totalWaterDemand += rates.water;
}
// Headroom keeps whole-unit supply ahead of per-tick demand so the grid
// reads operational; availability stays a derived network quantity.
const UTILITY_SUPPLY_HEADROOM = 1.5;
utilityNetwork.setSupplyCapacity(
  ELECTRICITY,
  totalElectricityDemand * UTILITY_SUPPLY_HEADROOM
);
utilityNetwork.setSupplyCapacity(
  WATER,
  totalWaterDemand * UTILITY_SUPPLY_HEADROOM
);

const vehicleSystem = new VehicleSystem(scaleWorld.navGraph, {
  traffic: trafficSystem,
});
const transitSystem = new TransitSystem(scaleWorld.navGraph);
const VEHICLE_SPEED = 6; // World units per simulated second.
const roadEndpoints = scaleWorld.navGraph.nodes.filter(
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

// Set whenever a tick advances an overlay-fed system; the animation loop
// collapses bursts into one marker refresh.
let overlayStateDirty = true;

// Camera→citizen distances refresh every few ticks rather than every tick:
// the bands move slowly relative to the tick rate, and recomputing every
// tick would cost more than the reduced-frequency updates save.
const ADAPTIVE_DISTANCE_REFRESH_TICKS = 5;

function feedAdaptiveDistances(): void {
  const cameraPosition = rig.camera.position;
  const distances = new Map<string, number>();
  for (const citizen of populationSim.citizens) {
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
  // Step every citizen one fixed interval; decisions inside are staggered by
  // the scheduler so no single tick replans the whole population, and the
  // distance band decides who actually runs this tick.
  populationSim.step(TICK_SECONDS, tick);

  // Feed the traffic system the current hour of day so rush-hour demand
  // tracks the day/night cycle, then advance vehicle movement — which
  // records segment occupancy and slows vehicles on congested segments —
  // and re-dispatch arrivals to the far endpoint so the shuttles never
  // sit still.
  trafficSystem.setTimeOfDay(dayNight.hour);
  vehicleSystem.advance(TICK_SECONDS);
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
  transitSystem.advance(TICK_SECONDS);
  // Advance the systems whose live state the simulation overlays read.
  cleanlinessSystem.advance(TICK_SECONDS);
  utilityNetwork.advance(TICK_SECONDS);
  overlayStateDirty = true;
  secondsSinceTick = 0;
});

// --- Renderer ----------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
document.body.appendChild(renderer.domElement);

// The ground spans the generated city plus a margin beyond the outer ring.
const GROUND_MARGIN = 80;
const groundExtent =
  Math.max(scaleWorld.city.map.width, scaleWorld.city.map.depth) +
  GROUND_MARGIN;
const objects = createScene(renderer, { groundSize: groundExtent });

// Road network, street furniture, and vegetation from the generated graph.
// All three are deterministic from the layout and seeded below, so the same
// world always renders the same streetscape.
const roadLayout = graphToRoadLayout(scaleWorld.navGraph);
const FURNITURE_SEED = 20250214;
const VEGETATION_SEED = 777001;
buildRoadNetwork(objects.scene, scaleWorld.navGraph);
buildStreetFurniture(objects.scene, roadLayout, FURNITURE_SEED);
buildVegetation(objects.scene, roadLayout, VEGETATION_SEED);

// Every generated placement becomes its typed building entity mesh; seeds
// derive from placement ids, so one city always looks the same.
const buildingsGroup = addGeneratedBuildings(
  objects.scene,
  scaleWorld.city.buildings
);

// One box geometry and one material per vehicle purpose, shared by every
// vehicle and bus mesh: the bodies are identical shapes differing only by
// transform and purpose colour, so sharing keeps a single geometry upload
// instead of one allocation per mesh.
const VEHICLE_BODY_HEIGHT = 1.4;
const VEHICLE_MESH_Y_OFFSET = VEHICLE_BODY_HEIGHT / 2 + 0.06; // Rest above the road surface.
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

// Public transportation: two generated transport facilities become the stops
// of one looping bus route; citizens' transit behaviour belongs to the
// transit system itself. Skipped silently when the city grew without two
// transit placements to host the route.
const transitPlacements = scaleWorld.city.buildings.filter(
  (building) => building.type === "transit"
);
const busMeshes = new Map<string, THREE.Mesh>();
if (transitPlacements.length >= 2) {
  const [stopA, stopB] = transitPlacements;
  transitSystem.defineStop({ id: stopA.id, position: stopA.position });
  transitSystem.defineStop({ id: stopB.id, position: stopB.position });
  transitSystem.defineRoute({
    routeId: "city",
    stopIds: [stopA.id, stopB.id],
  });
  transitSystem.registerBus("bus-1", "city", {
    speed: VEHICLE_SPEED * 1.5,
    capacity: 12,
  });

  for (const id of transitSystem.listBusIds()) {
    const mesh = new THREE.Mesh(
      vehicleBodyGeometry,
      vehicleBodyMaterials.get("transit")!
    );
    mesh.castShadow = true;
    objects.scene.add(mesh);
    busMeshes.set(id, mesh);
  }
}

// --- Adaptive detail ----------------------------------------------------------
// The crowd draws through one instanced batch gated by distance band,
// frustum, and the frame budget's adaptive level; the level also stretches
// decision cadence when frames run long and restores it when they recover.
const crowd = new CitizenCrowdRenderer(objects.scene, scaleWorld.citizens);
const frameBudget = new FrameBudget();
const DECISION_INTERVAL_BY_LEVEL: Record<AdaptiveLevel, number> = {
  full: 12,
  reduced: 24,
  minimal: 48,
};
let appliedLevel: AdaptiveLevel = "full";

// Opt-in performance readout (?perf=1); decorative, so it never alters the
// accessible name or text of page content.
let perfOverlay: HTMLDivElement | null = null;
if (SHOW_PERF_OVERLAY) {
  perfOverlay = document.createElement("div");
  perfOverlay.setAttribute("aria-hidden", "true");
  perfOverlay.style.cssText = [
    "position:fixed",
    "top:8px",
    "left:8px",
    "z-index:10",
    "padding:6px 10px",
    "border-radius:6px",
    "background:rgba(0,0,0,0.55)",
    "color:#ffffff",
    "font:12px/1.4 monospace",
    "pointer-events:none",
    "white-space:pre",
  ].join(";");
  document.body.appendChild(perfOverlay);
}
let lastOverlayUpdateMs = 0;

// Create the camera suite; orbit over the whole city stays the start view.
const rig = new CameraSuite(renderer.domElement);

// Follow-mode position sources: citizens resolve through an id→citizen map,
// vehicles through the render system's tick-interpolated positions. The
// interpolated alpha refreshes every frame just before the camera advances,
// so a followed vehicle never steps between ticks.
const citizensById = new Map(
  populationSim.citizens.map((citizen) => [citizen.id, citizen])
);
rig.setCitizenPositionProvider((id) => {
  const citizen = citizensById.get(id);
  return citizen ? citizen.position : null;
});
let renderInterpAlpha = 0;
rig.setVehiclePositionProvider((id) =>
  vehicleSystem.renderPosition(id, renderInterpAlpha)
);

// Day/night cycle: one in-world day every two real minutes, starting in the
// afternoon so the first view is daylight and night arrives shortly after.
const dayNight = new DayNightSystem({ secondsPerDay: 120, startHour: 14 });

// Simulation controls gate and scale frame time for both the clock and the
// day/night cycle: pause/resume, speed presets, single-step while paused,
// and jump-to-time-of-day. The controls own no simulation state themselves;
// advance() resumes the clock as needed, so main never calls resume directly.
const controls = new SimulationControls(clock, dayNight);
document.body.appendChild(createControlsPanel(controls));

// A shared link reproduces the session: speed and pause gate the clock and
// day/night system, and the camera pose is placed before the first frame.
if (
  urlState.speed !== null &&
  Number.isFinite(urlState.speed) &&
  urlState.speed > 0
) {
  controls.setSpeed(urlState.speed);
}
if (urlState.paused === true) {
  controls.pause();
}
if (urlState.cameraPosition !== null) {
  rig.camera.position.set(
    urlState.cameraPosition.x,
    urlState.cameraPosition.y,
    urlState.cameraPosition.z
  );
}
if (urlState.cameraTarget !== null) {
  rig.setFocus(urlState.cameraTarget);
}

// --- Persistence ---------------------------------------------------------------
// Save/load/reset route through src/persist over the live world. World
// switching regenerates deterministically from URL parameters and reloads,
// so a loaded world always matches its link exactly.
function goTo(search: string): void {
  window.location.assign(
    `${window.location.pathname}${search === "" ? "" : `?${search}`}`
  );
}

function navigateWith(patch: Readonly<Record<string, string | null>>): void {
  goTo(applyParams(window.location.search, patch));
}

function rounded(value: number): number {
  return Number(value.toFixed(2));
}

// Keeps the address bar a faithful share of what is on screen: seed,
// population, speed, pause, and camera pose. Params this subsystem does not
// own (e.g. ?perf) survive every rewrite.
function syncAddressBar(): void {
  const position = rig.camera.position;
  const target = rig.getFocus();
  const search = applyParams(window.location.search, {
    seed: String(WORLD_SEED),
    population: String(scaleWorld.citizens.length),
    speed: String(controls.currentSpeed),
    paused: controls.isPaused ? "1" : "0",
    cx: String(rounded(position.x)),
    cy: String(rounded(position.y)),
    cz: String(rounded(position.z)),
    tx: String(rounded(target.x)),
    ty: String(rounded(target.y)),
    tz: String(rounded(target.z)),
  });
  if (search !== window.location.search.slice(1)) {
    history.replaceState(null, "", `${window.location.pathname}?${search}`);
  }
}

const URL_SYNC_INTERVAL_MS = 1000;
let lastUrlSyncMs = 0;

document.body.appendChild(
  createPersistencePanel(
    {
      save(): PanelOutcome {
        const snapshot = buildWorldSnapshot({
          seed: WORLD_SEED,
          cameraPosition: rig.camera.position,
          cameraTarget: rig.getFocus(),
          config: {
            seed: WORLD_SEED,
            speed: controls.currentSpeed,
            paused: controls.isPaused,
          },
          buildings: scaleWorld.buildings,
          citizens: scaleWorld.citizens,
          navGraph: scaleWorld.navGraph,
        });
        return save(snapshot)
          ? { ok: true, message: "World saved." }
          : {
              ok: false,
              message: "Saving failed: browser storage is unavailable.",
            };
      },
      load(): PanelOutcome {
        const snapshot = load();
        if (snapshot === null) {
          return {
            ok: false,
            message: "No saved world yet \u2014 press Save first.",
          };
        }
        const camera = snapshot.camera;
        navigateWith({
          seed: String(snapshot.seed),
          population: String(snapshot.citizens.length),
          speed: String(snapshot.config.speed),
          paused: snapshot.config.paused ? "1" : "0",
          cx: String(rounded(camera.position.x)),
          cy: String(rounded(camera.position.y)),
          cz: String(rounded(camera.position.z)),
          tx: String(rounded(camera.target.x)),
          ty: String(rounded(camera.target.y)),
          tz: String(rounded(camera.target.z)),
        });
        return { ok: true, message: "Restoring the saved world\u2026" };
      },
      reset(): PanelOutcome {
        clear();
        goTo(
          applyParams(clearWorldParams(window.location.search), {
            seed: String(DEFAULT_SCALE_SEED),
            population: String(DEFAULT_SCALE_POPULATION),
          })
        );
        return { ok: true, message: "Reset to the default city." };
      },
      regenerate(seed: number, population: number): PanelOutcome {
        navigateWith({
          seed: String(seed),
          population: String(population),
        });
        return { ok: true, message: "Generating the new world\u2026" };
      },
    },
    { seed: WORLD_SEED, population: POPULATION }
  )
);
controls.onChange(syncAddressBar);
syncAddressBar();

// --- Selection & inspection --------------------------------------------------
// Click-to-select over citizens and buildings: a press-release that barely
// moved resolves the entity under the cursor (camera drags never select), a
// ground ring highlights it, and the panel reads state through the S6
// inspection source — never through sim internals.
const activityHistory = new ActivityHistoryTracker();
const inspectionSource = createInspectionSource({
  citizens: scaleWorld.citizens,
  buildings: scaleWorld.buildings,
  history: activityHistory,
  context: () => ({
    tick: clock.currentTick,
    tickRate: clock.tickRate,
    clockState: clock.state,
    hourOfDay: dayNight.hour,
  }),
});
const selectionHighlight = new SelectionHighlight(objects.scene);
const selectionPanel = new InspectionPanel({
  onClose: () => {
    selectionController.clear();
  },
});
const selectionController = new SelectionController({
  domElement: renderer.domElement,
  camera: rig.camera,
  citizens: scaleWorld.citizens,
  buildingsGroup,
  buildingIdByName: buildingIdByMeshName(scaleWorld.city.buildings),
  onSelectionChange: applyInspection,
});

// Repoints highlight and panel at the current selection; a null selection
// hides both. Reads fresh state on every call so open panels stay live.
function applyInspection(): void {
  const selection = selectionController.selection;
  if (selection === null) {
    selectionHighlight.clear();
    selectionPanel.render(null);
    return;
  }
  if (selection.kind === "citizen") {
    const state = inspectionSource.getCitizenState(selection.id);
    if (state === null) {
      selectionHighlight.clear();
      selectionPanel.render(null);
      return;
    }
    selectionHighlight.show(
      () => citizensById.get(selection.id)?.position ?? null,
      CITIZEN_MARKER_RADIUS
    );
    selectionPanel.render(
      buildInspectionPanel(
        {
          kind: "citizen",
          state,
          history: inspectionSource.getCitizenHistory(selection.id),
        },
        inspectionSource.getContext()
      )
    );
    return;
  }
  const state = inspectionSource.getBuildingState(selection.id);
  if (state === null) {
    selectionHighlight.clear();
    selectionPanel.render(null);
    return;
  }
  selectionHighlight.show(() => state.position, BUILDING_MARKER_RADIUS);
  selectionPanel.render(
    buildInspectionPanel(
      { kind: "building", state },
      inspectionSource.getContext()
    )
  );
}

// Citizens walk and clocks advance between clicks; refresh an open panel
// twice a second so its values track the simulation.
window.setInterval(() => {
  if (selectionController.selection !== null) {
    applyInspection();
  }
}, 500);

// --- Simulation overlays -----------------------------------------------------
// Five toggleable layers — waste, traffic, cleanliness, economy,
// utilities — over the generated city. Every marker is built from state
// the running systems already hold: container fill ratios, per-segment
// congestion, district cleanliness, residents' employment, and utility
// operation. Overlays start hidden and appear only when toggled.
const placementById = new Map(
  scaleWorld.city.buildings.map((placement) => [placement.id, placement])
);
const roadNodePositions = new Map(
  scaleWorld.navGraph.nodes.map((node) => [node.id, node.position])
);
const housePlacements = scaleWorld.city.buildings.filter(
  (placement) => placement.type === "house"
);

/** One ribbon entity per observed road segment, keyed like TrafficSystem. */
function trafficOverlayEntities(): OverlayEntity[] {
  const entities: OverlayEntity[] = [];
  const seen = new Set<string>();
  for (const edge of scaleWorld.navGraph.edges) {
    if (edge.kind !== "road") {
      continue;
    }
    const segmentId = roadSegmentKey(edge.from, edge.to);
    if (seen.has(segmentId)) {
      continue;
    }
    seen.add(segmentId);
    const state = trafficSystem.segmentState(segmentId);
    const from = roadNodePositions.get(edge.from);
    const to = roadNodePositions.get(edge.to);
    if (!state || !from || !to) {
      continue;
    }
    entities.push({
      id: segmentId,
      position: from,
      end: to,
      value: state.congestion,
    });
  }
  return entities;
}

/** One marker per registered waste container, coloured by fullness. */
function wasteOverlayEntities(): OverlayEntity[] {
  const entities: OverlayEntity[] = [];
  for (const containerId of wasteStorageSystem.listBuildingStorageIds()) {
    const container = wasteStorageSystem.storageOf(containerId);
    const placement = placementById.get(containerId);
    if (!container || !placement || container.capacity <= 0) {
      continue;
    }
    entities.push({
      id: containerId,
      position: placement.position,
      value: container.total / container.capacity,
    });
  }
  return entities;
}

/** One tint plane per district, coloured by its cleanliness stress. */
function cleanlinessOverlayEntities(): OverlayEntity[] {
  const entities: OverlayEntity[] = [];
  for (const district of scaleWorld.city.districts) {
    const state = cleanlinessSystem.districtOf(district.id);
    if (!state) {
      continue;
    }
    const { minX, maxX, minZ, maxZ } = district.bounds;
    entities.push({
      id: district.id,
      position: {
        x: (minX + maxX) / 2,
        y: 0,
        z: (minZ + maxZ) / 2,
      },
      value: 1 - state.cleanliness / 100,
      footprint: {
        width: Math.max(0, maxX - minX),
        depth: Math.max(0, maxZ - minZ),
      },
    });
  }
  return entities;
}

/** One marker per house, coloured by its share of residents without work. */
function economyOverlayEntities(): OverlayEntity[] {
  const homes = new Map<string, { total: number; unemployed: number }>();
  for (const house of housePlacements) {
    homes.set(house.id, { total: 0, unemployed: 0 });
  }
  for (const citizen of scaleWorld.citizens) {
    const entry =
      citizen.homeBuildingId !== null
        ? homes.get(citizen.homeBuildingId)
        : undefined;
    if (!entry) {
      continue;
    }
    entry.total += 1;
    if (citizen.workBuildingId === null) {
      entry.unemployed += 1;
    }
  }
  return housePlacements.map((house) => {
    const entry = homes.get(house.id)!;
    return {
      id: house.id,
      position: house.position,
      value: entry.total > 0 ? entry.unemployed / entry.total : 0,
    };
  });
}

/** One marker per supplied building, red while any demand goes unmet. */
function utilityOverlayEntities(): OverlayEntity[] {
  const entities: OverlayEntity[] = [];
  for (const state of utilityNetwork.allBuildings()) {
    const placement = placementById.get(state.buildingId);
    if (!placement) {
      continue;
    }
    entities.push({
      id: state.buildingId,
      position: placement.position,
      value: state.operational ? 0 : 1,
    });
  }
  return entities;
}

const overlayManager = new OverlayManager(objects.scene);

/** Rebuilds every overlay snapshot from current simulation state. */
function applySimulationOverlays(): void {
  overlayManager.setAllMarkers({
    waste: wasteOverlayEntities(),
    traffic: trafficOverlayEntities(),
    cleanliness: cleanlinessOverlayEntities(),
    economy: economyOverlayEntities(),
    utilities: utilityOverlayEntities(),
  });
}

document.body.appendChild(
  createOverlayPanel(overlayManager, () => applySimulationOverlays())
);

// Marker refreshes follow simulation truth at a few Hz: catch-up tick
// bursts collapse into one pass, and paused sessions still refresh on
// demand through the panel's toggle callback.
const OVERLAY_REFRESH_MS = 250;
let lastOverlayRefreshMs = 0;

// Handle window resize.
window.addEventListener("resize", () => {
  const width = window.innerWidth;
  const height = window.innerHeight;
  renderer.setSize(width, height);
  rig.resize(width, height);
});

// Animation loop: update simulation and render.
let lastTime = performance.now();
// A backgrounded tab returns one huge elapsed gap; clamping it keeps the
// fixed-tick clock from firing a catch-up storm of full-population steps.
const MAX_FRAME_SECONDS = 0.25;

// Collapses bursts of simulation ticks into one render pass: when catch-up
// ticks pile up between frames, only the final state is synced and drawn —
// never every intermediate one.
const frameGate = new RenderStateGate();

// Last camera position the crowd sweep reflected; an orbiting camera still
// needs a refresh even on frames where no simulation tick landed.
const lastCrowdCamera = new THREE.Vector3(Number.NaN, Number.NaN, Number.NaN);

function animate(): void {
  requestAnimationFrame(animate);

  const currentTime = performance.now();
  const rawElapsed = (currentTime - lastTime) / 1000; // Convert to seconds.
  lastTime = currentTime;
  const elapsed = Math.min(rawElapsed, MAX_FRAME_SECONDS);

  // Advance and apply the day/night cycle (sky, lights, emissives) through
  // the controls before the clock fires ticks: the tick handler reads the
  // current hour from here for traffic demand, so the hour must not lag
  // behind the tick. Paused or sped-up time is decided inside the controls.
  const ticksFired = controls.advance(elapsed);
  dayNight.apply(objects.scene, objects.lights);

  // Apply the governor's adaptive level: refresh decision cadence when the
  // level changed, then draw the crowd at that level's detail.
  const level = frameBudget.level;
  if (level !== appliedLevel) {
    appliedLevel = level;
    populationSim.setDecisionInterval(DECISION_INTERVAL_BY_LEVEL[level]);
  }

  // Sweep crowd instances only when something observable changed: a
  // simulation tick landed or the camera moved. Catch-up ticks collapse
  // into this single pass over the final state, and fully idle frames skip
  // the sweep because instances already hold current truth.
  const cameraPosition = rig.camera.position;
  const crowdNeedsRefresh =
    frameGate.recordTicks(ticksFired) ||
    !cameraPosition.equals(lastCrowdCamera);
  if (crowdNeedsRefresh) {
    crowd.update(rig.camera, appliedLevel);
    frameGate.markRendered();
    lastCrowdCamera.copy(cameraPosition);
  }

  // Sync vehicle meshes with the fraction of the current tick interval
  // already elapsed, blending each vehicle between its previous and
  // current simulation-tick positions. Scaled elapsed keeps interpolation
  // consistent with the speed multiplier the controls applied.
  secondsSinceTick += controls.scaledElapsed;
  const vehicleAlpha = Math.min(1, secondsSinceTick / TICK_SECONDS);
  renderInterpAlpha = vehicleAlpha;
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

  // Advance the camera suite: mode transitions, orbit damping, and any
  // active follow chase.
  rig.update(elapsed);

  // Keep the selection ring anchored to the tracked entity's live position.
  selectionHighlight.sync();

  // Render the scene using the rig's camera.
  renderer.render(objects.scene, rig.camera);

  // Feed the observed frame pacing back into the governor and refresh the
  // opt-in readout twice a second.
  frameBudget.recordFrame(Math.max(rawElapsed, 1e-6) * 1000);
  // Refresh overlay markers when simulation ticks landed and the previous
  // refresh is older than the overlay interval.
  if (
    overlayStateDirty &&
    currentTime - lastOverlayRefreshMs >= OVERLAY_REFRESH_MS
  ) {
    overlayStateDirty = false;
    lastOverlayRefreshMs = currentTime;
    applySimulationOverlays();
  }
  // Refresh the shareable address bar about once a second so the link
  // tracks the view without rewriting history every frame.
  if (currentTime - lastUrlSyncMs >= URL_SYNC_INTERVAL_MS) {
    lastUrlSyncMs = currentTime;
    syncAddressBar();
  }
  if (perfOverlay !== null && currentTime - lastOverlayUpdateMs >= 500) {
    lastOverlayUpdateMs = currentTime;
    const fps = frameBudget.fps;
    const fpsText = Number.isFinite(fps) ? fps.toFixed(0) : "--";
    perfOverlay.textContent =
      `${fpsText} FPS · ${frameBudget.smoothedFrameMs.toFixed(1)} ms/frame\n` +
      `detail: ${appliedLevel} · ${scaleWorld.citizens.length} citizens\n` +
      `${scaleWorld.buildings.length} buildings · seed ${WORLD_SEED}`;
  }
}

animate();
