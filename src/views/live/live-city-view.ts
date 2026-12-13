import * as THREE from "three";
import { createScene } from "../../render/scene.js";
import { DayNightSystem } from "../../render/daynight/daynight.js";
import { CameraSuite } from "../../render/cameras/index.js";
import { AtmosphereSystem } from "../../render/atmosphere/index.js";
import {
  REAL_SECONDS_PER_SIM_DAY,
  type LiveWorld,
} from "../../sim/live-world.js";
import { ActivityHistoryTracker } from "../../sim/history/index.js";
import { RenderStateGate } from "../../render/adaptive/index.js";
import {
  SimulationControls,
  createControlsPanel,
} from "../../ui/controls/index.js";
import {
  applyParams,
  buildWorldSnapshot,
  clearWorldParams,
  createPersistencePanel,
  type PanelOutcome,
} from "../../ui/persistence/index.js";
import {
  DEFAULT_SCALE_POPULATION,
  DEFAULT_SCALE_SEED,
} from "../../sim/population.js";
import { clear, load, parseURL, save } from "../../persist/index.js";
import {
  BUILDING_MARKER_RADIUS,
  CITIZEN_MARKER_RADIUS,
  SelectionController,
  SelectionHighlight,
  buildingIdByMeshName,
} from "../../render/selection/index.js";
import {
  InspectionPanel,
  buildInspectionPanel,
  createInspectionSource,
} from "../../ui/inspection/index.js";
import {
  FrameBudget,
  type AdaptiveLevel,
} from "../../render/perf/frame-budget.js";
import {
  createOverlayPanel,
  OverlayManager,
  type OverlayEntity,
} from "../../render/overlays/index.js";
import { roadSegmentKey } from "../../sim/traffic/index.js";
import { isRoadEdgeKind } from "../../nav/types.js";
import { groundToTerrain, headingYaw } from "../../render/animation/index.js";
import type { Position } from "../../core/types/index.js";
import {
  buildSceneContent,
  VEHICLE_MESH_Y_OFFSET,
  TRAIN_MESH_Y_OFFSET,
} from "./scene-content.js";

// The ground spans the generated city plus a margin beyond the outer ring.
const GROUND_MARGIN = 80;

// A backgrounded tab returns one huge elapsed gap; clamping it keeps the
// fixed-tick clock from firing a catch-up storm of full-population steps.
const MAX_FRAME_SECONDS = 0.25;

// Decision cadence per adaptive level: long frames stretch it so the
// population replans less often, recovered frames restore the dense cadence.
const DECISION_INTERVAL_BY_LEVEL: Record<AdaptiveLevel, number> = {
  full: 12,
  reduced: 24,
  minimal: 48,
};

// Keeps the address bar a faithful share of what is on screen without
// rewriting history every frame: about one sync per second plus one on any
// control change.
const URL_SYNC_INTERVAL_MS = 1000;

// Citizens walk and clocks advance between clicks; an open panel refreshes
// twice a second so its values track the simulation.
const INSPECTION_REFRESH_INTERVAL_MS = 500;

// Overlay markers follow simulation truth at a few Hz: catch-up tick bursts
// collapse into one pass, and paused sessions still refresh on demand through
// the toggle callback.
const OVERLAY_REFRESH_MS = 250;

export interface LiveCityViewOptions {
  /** The shared assembled world this view renders and observes. */
  readonly world: LiveWorld;
  /** Seed the world was generated from; part of every shareable link. */
  readonly seed: number;
  /** Resident count of the world; part of every shareable link. */
  readonly population: number;
  /** True when this is the page's first mount; a remount inherits live state. */
  readonly firstMount: boolean;
}

/** A mounted Live City view; start() begins the render loop. */
export interface LiveCityView {
  start(): void;
  /** Stops the frame loop, releases every subscription and timer, and removes all view DOM. */
  destroy(): void;
}

/**
 * Creates the Live City view: renderer and scene content for the shared
 * world, the camera suite, day/night cycle, simulation controls, persistence
 * panel, click-to-select inspection, and the adaptive frame loop that keeps
 * render state and simulation truth consistent. Builds all DOM synchronously;
 * call start() to run the animation loop.
 */
export function createLiveCityView(options: LiveCityViewOptions): LiveCityView {
  const { world, seed, population, firstMount } = options;
  // Read the address bar as it stands at mount time: it stays a faithful
  // share of the session (about one sync per second), so a remount restores
  // the speed and camera pose the user left behind, not the ones from page
  // load.
  const urlState = parseURL(window.location.search);
  const scaleWorld = world.scaleWorld;

  // Every node this view appends to the page is tracked so destroy() can
  // take all of them back down: switching views must leave no DOM behind.
  const attachedNodes: HTMLElement[] = [];
  function attach(node: HTMLElement): void {
    document.body.appendChild(node);
    attachedNodes.push(node);
  }

  // --- Renderer ----------------------------------------------------------------
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  attach(renderer.domElement);

  const groundExtent =
    Math.max(scaleWorld.city.map.width, scaleWorld.city.map.depth) +
    GROUND_MARGIN;
  // The terrain layer is the ground here: the flat box would be coplanar
  // with parts of the mesh and z-fight through it.
  const objects = createScene(renderer, {
    groundSize: groundExtent,
    includeGroundBox: false,
  });

  // Roads, furniture, vegetation, buildings, vehicles, buses, trains, and crowd.
  const {
    buildingsGroup,
    crowd,
    vehicleMeshes,
    busMeshes,
    trainMeshes,
    terrain,
    heightAt,
  } = buildSceneContent(objects.scene, world, { groundSide: groundExtent });

  // --- Adaptive detail ----------------------------------------------------------
  // The crowd draws through one instanced batch gated by distance band,
  // frustum, and the frame budget's adaptive level; the level also stretches
  // decision cadence when frames run long and restores it when they recover.
  const frameBudget = new FrameBudget();
  let appliedLevel: AdaptiveLevel = "full";

  // Opt-in performance readout (?perf=1); decorative, so it never alters the
  // accessible name or text of page content.
  const showPerfOverlay = new URLSearchParams(window.location.search).has(
    "perf"
  );
  let perfOverlay: HTMLDivElement | null = null;
  if (showPerfOverlay) {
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
    attach(perfOverlay);
  }
  let lastOverlayUpdateMs = 0;

  // Create the camera suite; orbit over the whole city stays the start view.
  const rig = new CameraSuite(renderer.domElement);

  // Follow-mode position sources: citizens resolve through an id→citizen map,
  // vehicles through the render system's tick-interpolated positions. The
  // interpolated alpha refreshes every frame just before the camera advances,
  // so a followed vehicle never steps between ticks.
  const citizensById = new Map(
    world.populationSim.citizens.map((citizen) => [citizen.id, citizen])
  );
  rig.setCitizenPositionProvider((id) => {
    const citizen = citizensById.get(id);
    return citizen ? citizen.position : null;
  });
  let renderInterpAlpha = 0;
  rig.setVehiclePositionProvider((id) =>
    world.vehicleSystem.renderPosition(id, renderInterpAlpha)
  );

  // Atmospheric depth for the diorama look: distance fog synced to the
  // day/night sky each frame, plus ambient occlusion through one subtle post
  // chain. The chain exists only while the frame budget holds full detail;
  // reduced and minimal levels draw plain so slow hardware never pays for
  // post-processing.
  const atmosphere = new AtmosphereSystem({
    renderer,
    scene: objects.scene,
    camera: rig.camera,
  });

  // Day/night cycle: one in-world day every four real minutes — the live
  // world's simulated day — starting in the afternoon so the first view is
  // daylight and night arrives shortly after.
  const dayNight = new DayNightSystem({
    secondsPerDay: REAL_SECONDS_PER_SIM_DAY,
    startHour: 14,
  });

  // One registered handler drives the whole simulation per tick: citizens
  // step, traffic reads the current hour, vehicles and transit advance.
  // Exactly one such handler may exist over the clock at a time; destroy()
  // unsubscribes it before any other view mounts its own.
  const unsubscribeTick = world.clock.onTick((tick) => {
    world.stepTick(tick, dayNight.hour, rig.camera.position);
  });

  // Simulation controls gate and scale frame time for both the clock and the
  // day/night cycle: pause/resume, speed presets, single-step while paused,
  // and jump-to-time-of-day. The controls own no simulation state themselves;
  // advance() resumes the clock as needed, so the view never calls resume
  // directly.
  const controls = new SimulationControls(world.clock, dayNight);
  attach(createControlsPanel(controls));

  // A shared link reproduces the session: speed and pause gate the clock and
  // day/night system, and the camera pose is placed before the first frame.
  if (
    urlState.speed !== null &&
    Number.isFinite(urlState.speed) &&
    urlState.speed > 0
  ) {
    controls.setSpeed(urlState.speed);
  }
  if (firstMount) {
    // A direct load honors the shared link's pause flag.
    if (urlState.paused === true) {
      controls.pause();
    }
  } else if (!world.clock.isRunning()) {
    // An in-app switch inherits whatever pause state the shared clock
    // carries: returning to Live City must not silently restart a city the
    // user paused in another view.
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
      seed: String(seed),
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

  let lastUrlSyncMs = 0;

  attach(
    createPersistencePanel(
      {
        save(): PanelOutcome {
          const snapshot = buildWorldSnapshot({
            seed,
            cameraPosition: rig.camera.position,
            cameraTarget: rig.getFocus(),
            config: {
              seed,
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
      { seed, population }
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
    // Read-only seam into the population sim: the panel reports where a
    // selected citizen is heading without touching any sim internals.
    intentOf: (citizenId) => world.populationSim.intentOf(citizenId),
    context: () => ({
      tick: world.clock.currentTick,
      tickRate: world.clock.tickRate,
      clockState: world.clock.state,
      hourOfDay: dayNight.hour,
    }),
  });
  const selectionHighlight = new SelectionHighlight(objects.scene);
  // The inspection panel attaches itself to its parent at construction; a
  // tracked host lets destroy() remove it with the rest of the view's DOM
  // instead of leaking a fixed-position aside onto the body.
  const inspectionHost = document.createElement("div");
  attach(inspectionHost);
  const selectionPanel = new InspectionPanel({
    onClose: () => {
      selectionController.clear();
    },
    parent: inspectionHost,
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
            intent: inspectionSource.getCitizenIntent(selection.id),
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

  // The selection panels track live state a few times per second while open.
  const inspectionTimer = window.setInterval(() => {
    if (selectionController.selection !== null) {
      applyInspection();
    }
  }, INSPECTION_REFRESH_INTERVAL_MS);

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
      if (!isRoadEdgeKind(edge.kind)) {
        continue;
      }
      const segmentId = roadSegmentKey(edge.from, edge.to);
      if (seen.has(segmentId)) {
        continue;
      }
      seen.add(segmentId);
      const state = world.trafficSystem.segmentState(segmentId);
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
    for (const containerId of world.wasteStorageSystem.listBuildingStorageIds()) {
      const container = world.wasteStorageSystem.storageOf(containerId);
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
      const state = world.cleanlinessSystem.districtOf(district.id);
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
    for (const state of world.utilityNetwork.allBuildings()) {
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

  // Marker refreshes follow simulation truth at OVERLAY_REFRESH_MS; set
  // whenever ticks landed so catch-up bursts collapse into one pass.
  let overlayStateDirty = true;
  let lastOverlayRefreshMs = 0;

  attach(createOverlayPanel(overlayManager, () => applySimulationOverlays()));

  // Handle window resize; destroy() removes this exact handler again.
  function handleResize(): void {
    const width = window.innerWidth;
    const height = window.innerHeight;
    renderer.setSize(width, height);
    rig.resize(width, height);
    atmosphere.resize();
  }
  window.addEventListener("resize", handleResize);

  // Collapses bursts of simulation ticks into one render pass: when catch-up
  // ticks pile up between frames, only the final state is synced and drawn —
  // never every intermediate one.
  const frameGate = new RenderStateGate();

  // Last camera position the crowd sweep reflected; an orbiting camera still
  // needs a refresh even on frames where no simulation tick landed.
  const lastCrowdCamera = new THREE.Vector3(Number.NaN, Number.NaN, Number.NaN);

  // Reduced motion suppresses the cyclic gait poses (lean and bob); citizens
  // and vehicles keep following simulated positions exactly, they just never
  // cycle. Mirrors the static-equivalent contract the other views follow.
  const animatePoses = !window.matchMedia("(prefers-reduced-motion: reduce)")
    .matches;

  // Last interpolated sample per vehicle/bus id: heading is derived from two
  // consecutive rendered frames, so it tracks the same motion the eye sees —
  // including congestion slowdowns — instead of snapping to sim-tick steps.
  const headingSamples = new Map<string, Position>();

  /**
   * Grounds one moving-entity mesh on the terrain surface and turns it
   * toward its latest displacement.
   *
   * Vertical datum invariant: the mesh rests at `bodyOffsetY + heightAt(x,z)`
   * sampled fresh at the interpolated XZ every frame. Simulation positions
   * carry terrain-lifted node elevations, so adding the sim y on top would
   * double-count the terrain and float the mesh; rendered Y never reads it.
   * Facing holds when the entity is still (displacement under the movement
   * epsilon), and pitch/roll follow the local surface tangent clamped to the
   * grounding tilt limit.
   */
  function faceTowardsLastSample(
    id: string,
    mesh: THREE.Mesh,
    position: Position,
    bodyOffsetY: number
  ): void {
    const previous = headingSamples.get(id);
    headingSamples.set(id, position);
    let yaw: number | null = null;
    if (previous !== undefined) {
      const moved = headingYaw(previous, position);
      yaw = moved ?? mesh.rotation.y;
    }
    const pose = groundToTerrain(position, heightAt, bodyOffsetY, yaw);
    // YXZ keeps the yaw a pure heading about world up: pitch and roll are
    // then expressed in the vehicle's own frame instead of tumbling the
    // facing axis on gradients.
    if (mesh.rotation.order !== "YXZ") {
      mesh.rotation.order = "YXZ";
    }
    mesh.rotation.set(pose.pitch, yaw ?? 0, pose.roll);
    mesh.position.set(position.x, pose.y, position.z);
  }

  // Animation loop: update simulation and render. The loop runs only while
  // the view is mounted; destroy() stops it before the next view mounts, so
  // exactly one frame loop ever steps the shared clock.
  let lastTime = performance.now();
  let frameRequest: number | null = null;
  let animating = false;

  function animate(): void {
    if (!animating) {
      return;
    }
    frameRequest = requestAnimationFrame(animate);

    const currentTime = performance.now();
    const rawElapsed = (currentTime - lastTime) / 1000; // Convert to seconds.
    lastTime = currentTime;
    const elapsed = Math.min(rawElapsed, MAX_FRAME_SECONDS);

    // Advance and apply the day/night cycle (sky, lights, emissives) through
    // the controls before the clock fires ticks: the tick handler reads the
    // current hour from here for traffic demand, so the hour must not lag
    // behind the tick. Paused or sped-up time is decided inside the controls.
    const ticksFired = controls.advance(elapsed);
    const dayNightState = dayNight.apply(objects.scene, objects.lights);
    // Fog reads the same instant the sky was written from, so horizon and
    // background can never drift apart within a frame.
    atmosphere.apply(dayNightState);

    // Apply the governor's adaptive level: refresh decision cadence when the
    // level changed, then draw the crowd at that level's detail.
    const level = frameBudget.level;
    if (level !== appliedLevel) {
      appliedLevel = level;
      atmosphere.setAdaptiveLevel(level);
      world.populationSim.setDecisionInterval(
        DECISION_INTERVAL_BY_LEVEL[level]
      );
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
      // Simulated seconds drive crowd idle choreography: monotone while the
      // sim runs, frozen with it when paused or stopped.
      const simTime = (world.clock.currentTick as number) * world.tickSeconds;
      crowd.update(rig.camera, appliedLevel, { animatePoses, simTime });
      frameGate.markRendered();
      lastCrowdCamera.copy(cameraPosition);
    }

    // Sync vehicle meshes with the fraction of the current tick interval
    // already elapsed, blending each vehicle between its previous and
    // current simulation-tick positions. Scaled elapsed keeps interpolation
    // consistent with the speed multiplier the controls applied.
    world.recordFrameTime(controls.scaledElapsed);
    const vehicleAlpha = Math.min(
      1,
      world.secondsSinceTick / world.tickSeconds
    );
    renderInterpAlpha = vehicleAlpha;
    for (const [id, mesh] of vehicleMeshes) {
      const position = world.vehicleSystem.renderPosition(id, vehicleAlpha);
      if (!position) {
        continue;
      }
      faceTowardsLastSample(id, mesh, position, VEHICLE_MESH_Y_OFFSET);
    }

    // Sync transit bus meshes the same way, from the transit system's
    // interpolated positions.
    for (const [id, mesh] of busMeshes) {
      const position = world.transitSystem.renderPosition(id, vehicleAlpha);
      if (!position) {
        continue;
      }
      faceTowardsLastSample(id, mesh, position, VEHICLE_MESH_Y_OFFSET);
    }

    // Sync train meshes the same way, from the rail system's interpolated
    // positions; trains ride their track polylines, not the road network.
    for (const [id, mesh] of trainMeshes) {
      const position = world.railSystem.renderPosition(id, vehicleAlpha);
      if (!position) {
        continue;
      }
      faceTowardsLastSample(id, mesh, position, TRAIN_MESH_Y_OFFSET);
    }

    // Advance the camera suite: mode transitions, orbit damping, and any
    // active follow chase.
    rig.update(elapsed);

    // Keep the selection ring anchored to the tracked entity's live position.
    selectionHighlight.sync();

    // Render the scene using the rig's camera, through the atmosphere's
    // post chain at full detail and plain otherwise.
    atmosphere.render();

    // Feed the observed frame pacing back into the governor and refresh the
    // opt-in readout twice a second.
    frameBudget.recordFrame(Math.max(rawElapsed, 1e-6) * 1000);
    // Markers track simulation truth: refresh when ticks landed and the
    // previous refresh is older than the overlay interval.
    if (ticksFired > 0) {
      overlayStateDirty = true;
    }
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
        `${scaleWorld.buildings.length} buildings · seed ${seed}`;
    }
  }

  return {
    start() {
      animating = true;
      animate();
    },
    destroy() {
      animating = false;
      if (frameRequest !== null) {
        cancelAnimationFrame(frameRequest);
        frameRequest = null;
      }
      unsubscribeTick();
      window.clearInterval(inspectionTimer);
      window.removeEventListener("resize", handleResize);
      terrain.dispose();
      overlayManager.dispose();
      rig.dispose();
      renderer.dispose();
      for (const node of attachedNodes) {
        node.remove();
      }
    },
  };
}
