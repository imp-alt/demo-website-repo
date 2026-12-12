import { describe, it, expect } from "vitest";
import * as THREE from "three";
import type { Position } from "../../src/core/types/index.js";
import type {
  BuildingPlacement,
  WorldDefinition,
} from "../../src/world/generation/types.js";
import {
  generateCity,
  toNavGraph,
} from "../../src/world/generation/generate.js";
import { buildSettlementLinks } from "../../src/world/settlements/links.js";
import { createTerrainQueries } from "../../src/world/terrain/index.js";
import {
  createPlacementMesh,
  varyPlacementMesh,
} from "../../src/buildings/placement-meshes.js";
import {
  RailSystem,
  buildRailPaths,
  alignLeg,
  railPathLength,
} from "../../src/sim/rail/index.js";

const DT = 0.5;
const SPEED = 20; // World units per second → 10 units per tick.

// Station fixture: A—B runs 80 units along X, B—C turns 60 units along Z.
// At SPEED the legs take 4 s (8 ticks) and 3 s (6 ticks) of travel.
const A: Position = { x: 0, y: 0, z: 0 };
const B: Position = { x: 80, y: 0, z: 0 };
const C: Position = { x: 80, y: 0, z: 60 };

/** The three-station fixture line used by most tests below. */
function setupLine(system: RailSystem, capacity = 8): void {
  system.defineStation({ id: "sta-a", position: A });
  system.defineStation({ id: "sta-b", position: B });
  system.defineStation({ id: "sta-c", position: C });
  system.defineLine({
    lineId: "line-1",
    stationIds: ["sta-a", "sta-b", "sta-c"],
  });
  system.registerTrain("train-1", "line-1", {
    speed: SPEED,
    capacity,
    firstDepartureAt: 0,
  });
}

/** Advances one tick and returns the elapsed time after it landed. */
function tick(system: RailSystem): number {
  system.advance(DT);
  return system.elapsed();
}

function positionsEqual(a: Position, b: Position): boolean {
  return a.x === b.x && a.y === b.y && a.z === b.z;
}

describe("RailSystem rail graph", () => {
  it("connects the stations of one line and counts them", () => {
    const system = new RailSystem();
    setupLine(system);
    system.defineStation({
      id: "sta-lonely",
      position: { x: 500, y: 0, z: 500 },
    });

    expect(system.listStationIds()).toHaveLength(4);
    expect(system.isConnected("sta-a", "sta-b")).toBe(true);
    expect(system.isConnected("sta-b", "sta-c")).toBe(true);
    expect(system.isConnected("sta-a", "sta-c")).toBe(true);
    // The lonely station sits on no line: nothing connects it.
    expect(system.isConnected("sta-a", "sta-lonely")).toBe(false);
    expect(system.isConnected("sta-a", "nowhere")).toBe(false);
  });

  it("keeps every malformed definition without state change", () => {
    const system = new RailSystem();

    system.defineStation({ id: "", position: A });
    system.defineStation({ id: "bad", position: { x: NaN, y: 0, z: 0 } });
    expect(system.listStationIds()).toEqual([]);

    system.defineStation({ id: "sta-a", position: A });
    system.defineStation({ id: "sta-a", position: B }); // duplicate refused
    expect(system.stationOf("sta-a")?.position).toEqual(A);

    system.defineLine({ lineId: "l", stationIds: ["sta-a"] }); // too short
    system.defineLine({
      lineId: "l",
      stationIds: ["sta-a", "nowhere"], // unknown station
    });
    expect(system.listLineIds()).toEqual([]);

    system.defineStation({ id: "sta-b", position: B });
    // A leg path with the wrong point count refuses the whole line.
    system.defineLine({
      lineId: "line-1",
      stationIds: ["sta-a", "sta-b"],
      legPaths: [[A]],
    });
    expect(system.listLineIds()).toEqual([]);
    // Leg path endpoints off their stations refuse the line too.
    system.defineLine({
      lineId: "line-1",
      stationIds: ["sta-a", "sta-b"],
      legPaths: [
        [
          { x: 1, y: 0, z: 0 },
          { x: 80, y: 0, z: 0 },
        ],
      ],
    });
    expect(system.listLineIds()).toEqual([]);

    system.defineLine({
      lineId: "line-1",
      stationIds: ["sta-a", "sta-b"],
    });
    expect(system.listLineIds()).toEqual(["line-1"]);
  });

  it("refuses malformed train registrations and keeps the first definition", () => {
    const system = new RailSystem();
    setupLine(system);

    system.registerTrain("", "line-1", { speed: SPEED, capacity: 4 });
    system.registerTrain("train-x", "nope", { speed: SPEED, capacity: 4 });
    system.registerTrain("train-x", "line-1", { speed: 0, capacity: 4 });
    system.registerTrain("train-x", "line-1", {
      speed: SPEED,
      capacity: 1.5,
    });
    system.registerTrain("train-x", "line-1", {
      speed: SPEED,
      capacity: 4,
      firstDepartureAt: -1,
    });
    expect(system.listTrainIds()).toEqual(["train-1"]);

    system.registerTrain("train-1", "line-1", { speed: 99, capacity: 99 });
    expect(system.trainOf("train-1")?.speed).toBe(SPEED); // duplicate refused
    expect(system.renderPosition("ghost", 0.5)).toBeNull();
    expect(system.renderPosition("train-1", Number.NaN)).toBeNull();
  });

  it("leaves running state untouched for invalid advance durations", () => {
    const system = new RailSystem();
    setupLine(system);
    tick(system);
    tick(system);

    const before = system.trainOf("train-1");
    system.advance(-1);
    system.advance(Number.NaN);
    expect(system.trainOf("train-1")).toEqual(before);
    expect(system.elapsed()).toBe(1.0);
  });
});

describe("RailSystem schedule", () => {
  it("departs on the headway grid and reaches every station on schedule", () => {
    const system = new RailSystem();
    system.defineStation({ id: "sta-a", position: A });
    system.defineStation({ id: "sta-b", position: B });
    system.defineStation({ id: "sta-c", position: C });
    system.defineLine({
      lineId: "line-1",
      stationIds: ["sta-a", "sta-b", "sta-c"],
    });
    // Two trains six simulated seconds apart: departures land on a fixed
    // headway grid.
    system.registerTrain("train-1", "line-1", {
      speed: SPEED,
      capacity: 8,
      firstDepartureAt: 2,
    });
    system.registerTrain("train-2", "line-1", {
      speed: SPEED,
      capacity: 8,
      firstDepartureAt: 8,
    });

    const stationById = new Map([
      ["sta-a", A],
      ["sta-b", B],
      ["sta-c", C],
    ]);
    const firstDeparture = new Map<string, number>();
    const arrivals: { train: string; tick: number; station: string }[] = [];
    // Every train starts standing at the origin platform; seeding the
    // previous position keeps pre-departure dwelling from reading as an
    // arrival.
    const previous = new Map<string, Position>([
      ["train-1", { ...A }],
      ["train-2", { ...A }],
    ]);

    for (let n = 1; n <= 40; n++) {
      const now = tick(system);
      for (const id of system.listTrainIds()) {
        const snapshot = system.trainOf(id)!;
        if (!firstDeparture.has(id) && !positionsEqual(snapshot.position, A)) {
          firstDeparture.set(id, now);
        }
        const was = previous.get(id)!;
        if (
          snapshot.state === "arrived" &&
          !positionsEqual(was, snapshot.position)
        ) {
          for (const [stationId, position] of stationById) {
            if (positionsEqual(position, snapshot.position)) {
              arrivals.push({ train: id, tick: n, station: stationId });
            }
          }
        }
        previous.set(id, { ...snapshot.position });
      }
    }

    // Fixed-interval departures: the headway separates the two first pulls.
    expect(firstDeparture.get("train-1")).toBeCloseTo(2, 6);
    expect(firstDeparture.get("train-2")).toBeCloseTo(8, 6);

    // Train-1's arrival grid, computed from the fixture geometry: the
    // departure tick already spends 10 units of track, the 80-unit leg is
    // 8 moving ticks end to end, each station stop costs one tick (0.5 s),
    // the 60-unit leg is 6, and termini flip direction.
    expect(arrivals.filter((entry) => entry.train === "train-1")).toEqual([
      { train: "train-1", tick: 11, station: "sta-b" },
      { train: "train-1", tick: 17, station: "sta-c" },
      { train: "train-1", tick: 23, station: "sta-b" },
      { train: "train-1", tick: 31, station: "sta-a" },
      { train: "train-1", tick: 39, station: "sta-b" },
    ]);
  });

  it("reproduces identical runs from identical input", () => {
    const build = (): RailSystem => {
      const system = new RailSystem();
      setupLine(system);
      system.requestTrip("ada", "sta-a", "sta-c", 120);
      system.requestTrip("bo", "sta-a", "sta-b");
      for (let n = 0; n < 30; n++) {
        tick(system);
      }
      return system;
    };
    const a = build();
    const b = build();
    expect(a.listTrainIds()).toEqual(b.listTrainIds());
    for (const id of a.listTrainIds()) {
      expect(a.trainOf(id)).toEqual(b.trainOf(id));
    }
    for (const citizenId of a.listRideCitizenIds()) {
      expect(a.rideOf(citizenId)).toEqual(b.rideOf(citizenId));
    }
  });
});

describe("RailSystem passenger trips", () => {
  it("chooses the train over a slower road estimate and completes the ride", () => {
    const system = new RailSystem();
    setupLine(system);

    // 140 track units at 20 u/s with no wait: seven simulated seconds —
    // far below any plausible cross-settlement drive.
    expect(system.estimateTripSeconds("sta-a", "sta-c")).toBeCloseTo(7, 6);

    const choice = system.requestTrip("ada", "sta-a", "sta-c", 120);
    expect(choice.chosen).toBe(true);
    expect(choice.lineId).toBe("line-1");
    expect(choice.reason).toBeNull();

    // The scheduled departure serves the origin platform first: ada boards
    // on the very first advance.
    tick(system);
    expect(system.rideOf("ada")?.phase).toBe("riding");
    expect(system.trainOf("train-1")?.passengerIds).toContain("ada");

    // Ride through sta-b (alight-only) to sta-c: 8 + 1 + 6 ticks.
    for (let n = 0; n < 40; n++) {
      if (system.rideOf("ada")?.phase === "completed") {
        break;
      }
      tick(system);
    }
    const ride = system.rideOf("ada");
    expect(ride?.phase).toBe("completed");
    expect(ride?.originStationId).toBe("sta-a");
    expect(ride?.destinationStationId).toBe("sta-c");
    expect(ride?.position).toEqual(C);
    expect(system.trainOf("train-1")?.passengerIds).not.toContain("ada");
  });

  it("refuses rail when it is not faster than the alternative", () => {
    const system = new RailSystem();
    setupLine(system);

    const slowAlternative = system.requestTrip("bo", "sta-a", "sta-c", 1);
    expect(slowAlternative.chosen).toBe(false);
    expect(slowAlternative.lineId).toBeNull();
    expect(slowAlternative.reason).toBe("train is not faster than driving");
    expect(system.rideOf("bo")).toBeNull();

    const unknown = system.requestTrip("bo", "sta-a", "nowhere");
    expect(unknown.chosen).toBe(false);
    expect(unknown.reason).toBe("unknown station");

    const same = system.requestTrip("bo", "sta-a", "sta-a");
    expect(same.chosen).toBe(false);
    expect(same.reason).toBe("origin and destination stations must differ");
  });

  it("holds riders back on a full train until space frees", () => {
    const system = new RailSystem();
    setupLine(system, 2); // two seats only
    // Three riders want past sta-b; a fourth joins the trip at sta-b.
    system.requestTrip("c1", "sta-a", "sta-b");
    system.requestTrip("c2", "sta-a", "sta-c");
    system.requestTrip("c3", "sta-a", "sta-c");
    system.requestTrip("c4", "sta-b", "sta-c");

    // The departure boards in request order up to capacity: c1 and c2 fill
    // the train, c3 is held back entirely.
    tick(system);
    expect(system.trainOf("train-1")?.passengerIds).toEqual(["c1", "c2"]);
    expect(system.rideOf("c3")?.phase).toBe("waiting");

    let aboardAtB: readonly string[] = [];
    for (let n = 0; n < 45; n++) {
      tick(system);
      const aboard = system.trainOf("train-1")?.passengerIds ?? [];
      expect(aboard.length).toBeLessThanOrEqual(2);
      if (n + 1 === 8) {
        aboardAtB = aboard;
      }
    }

    // At sta-b (tick 8) c1 alights, freeing the seat c4 takes on the spot;
    // the held-back c3 boards when the train turns around at sta-a later.
    expect(aboardAtB).toContain("c4");
    expect(aboardAtB).not.toContain("c1");
    expect(system.rideOf("c1")?.phase).toBe("completed");
    expect(system.rideOf("c1")?.position).toEqual(B);
    expect(system.rideOf("c4")?.phase).toBe("completed");
    expect(system.rideOf("c3")?.phase).toBe("completed");
    expect(system.rideOf("c3")?.position).toEqual(C);
  });
});

describe("rail alignment over terrain", () => {
  it("keeps clear legs straight and detours around impassable ground", () => {
    const straight = alignLeg(A, B);
    expect(straight).toEqual([A, B]);
    expect(railPathLength(straight)).toBeCloseTo(80, 6);

    // A pond straddling the middle of the leg: the straight span crosses
    // it, the aligned leg gains one waypoint clear of the water.
    const inPond = (x: number, z: number): boolean =>
      x > 36 && x < 44 && z > -20 && z < 20;
    const aligned = buildRailPaths([A, B], {
      isPassable: (x, z) => !inPond(x, z),
    });
    expect(aligned).toHaveLength(1);
    expect(aligned[0]).toHaveLength(3);
    expect(aligned[0][0]).toEqual(A);
    expect(aligned[0][2]).toEqual(B);

    const waypoint = aligned[0][1];
    expect(inPond(waypoint.x, waypoint.z)).toBe(false);
    // Every sampled point of both sub-legs reads passable.
    for (const [from, to] of [
      [aligned[0][0], waypoint],
      [waypoint, aligned[0][2]],
    ] as [Position, Position][]) {
      for (let i = 0; i <= 20; i++) {
        const t = i / 20;
        expect(
          inPond(from.x + (to.x - from.x) * t, from.z + (to.z - from.z) * t)
        ).toBe(false);
      }
    }
  });
});

// A small regional world: one town and one village close enough to generate
// fast, large enough to exercise settlement placement, station planting, and
// settlement links end to end.
const REGION_DEFINITION: WorldDefinition = {
  id: "rail-region",
  name: "Rail Region",
  map: { width: 324, depth: 216 },
  grid: { columns: 9, rows: 6, blockSize: 36, roadWidth: 8, jitterMax: 2 },
  settlements: [
    { id: "west", type: "town", name: "Westbrook", populationTarget: 155 },
    { id: "east", type: "village", name: "Eastham", populationTarget: 90 },
  ],
};

describe("regional rail network", () => {
  it("plants one station per settlement and connects them over the road links", () => {
    const city = generateCity(777, REGION_DEFINITION);

    const stations = city.buildings.filter(
      (building) => building.type === "station"
    );
    expect(stations).toHaveLength(2);
    expect(stations.map((station) => station.id).sort()).toEqual([
      "station-east",
      "station-west",
    ]);

    // Wire the rail system the way the live world does: stations from the
    // generated placements, one line per settlement link, legs aligned over
    // terrain passability.
    const queries = createTerrainQueries(city.terrain);
    const system = new RailSystem();
    const stationById = new Map(stations.map((s) => [s.id, s]));
    for (const station of stations) {
      system.defineStation({ id: station.id, position: station.position });
    }
    const links = buildSettlementLinks(city);
    expect(links.length).toBeGreaterThanOrEqual(1);
    for (const link of links) {
      const stationA = stationById.get(`station-${link.fromId}`);
      const stationB = stationById.get(`station-${link.toId}`);
      if (!stationA || !stationB) {
        continue;
      }
      const [legPath] = buildRailPaths([stationA.position, stationB.position], {
        isPassable: (x, z) => queries.isWalkable(x, z),
      });
      const lineId = `rail-${link.fromId}-${link.toId}`;
      system.defineLine({
        lineId,
        stationIds: [stationA.id, stationB.id],
        legPaths: [legPath],
      });
      system.registerTrain(`train-${lineId}`, lineId, {
        speed: 75,
        capacity: 48,
      });
    }

    expect(system.listStationIds()).toHaveLength(2);
    expect(system.listTrainIds()).toHaveLength(links.length);
    expect(system.isConnected("station-west", "station-east")).toBe(true);
  });

  it("gives every station door edges into the street network", () => {
    const city = generateCity(777, REGION_DEFINITION);
    const graph = toNavGraph(city);
    const nodeKind = new Map(graph.nodes.map((node) => [node.id, node.kind]));

    for (const station of city.buildings) {
      if (station.type !== "station") {
        continue;
      }
      for (const suffix of ["entry", "exit"]) {
        const nodeId = `${station.id}-${suffix}`;
        expect(nodeKind.has(nodeId)).toBe(true);
        const door = graph.edges.find(
          (edge) =>
            edge.kind === "door" && (edge.from === nodeId || edge.to === nodeId)
        );
        expect(
          door,
          `station ${station.id} ${suffix} has no door edge`
        ).toBeDefined();
        const otherId = door!.from === nodeId ? door!.to : door!.from;
        // The door must reach the walkable street side, not float free.
        expect(["road", "sidewalk"]).toContain(nodeKind.get(otherId));
      }
    }
  });

  it("renders the station distinctly from the bus shelter", () => {
    const placement = (type: string): BuildingPlacement => ({
      id: `mesh-${type}`,
      type,
      position: { x: 0, y: 0, z: 0 },
      orientation: 0,
      districtId: "public",
    });

    const stationMesh = createPlacementMesh(placement("station"));
    varyPlacementMesh(stationMesh, placement("station"));
    const transitMesh = createPlacementMesh(placement("transit"));
    varyPlacementMesh(transitMesh, placement("transit"));

    const descendantNames = (root: THREE.Object3D): Set<string> => {
      const names = new Set<string>();
      root.traverse((child) => {
        if (child.name) {
          names.add(child.name);
        }
      });
      return names;
    };
    const stationNames = descendantNames(stationMesh);
    const transitNames = descendantNames(transitMesh);

    // The station carries its own named parts — platform, gable roof, clock —
    // and shares none of the shelter's part names with it.
    expect(stationNames.has("station-platform")).toBe(true);
    expect(stationNames.has("station-roof-south")).toBe(true);
    expect(stationNames.has("station-clock")).toBe(true);
    for (const name of stationNames) {
      expect(transitNames.has(name)).toBe(false);
    }
  });
});
