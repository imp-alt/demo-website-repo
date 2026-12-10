import { describe, it, expect } from "vitest";
import type { Position } from "../../src/core/types/index.js";
import type { NavGraph, NavNode, NavEdge } from "../../src/nav/types.js";
import { buildGraph } from "../../src/nav/builder.js";
import { TransitSystem } from "../../src/sim/transit/index.js";

const DT = 0.1;
const SPEED = 5; // World units per second → 0.5 units per tick.

// Road-network nodes: an L-shaped drivable chain r1 → r2 → r3, plus a
// separate component r4 → r5 the chain cannot reach. The r1—r3 sidewalk
// edge is a shorter direct link vehicles must never use.
const R1: Position = { x: 0, y: 0, z: 0 };
const R2: Position = { x: 10, y: 0, z: 0 };
const R3: Position = { x: 10, y: 0, z: 10 };
const R5: Position = { x: 60, y: 0, z: 50 };

function makeTransitGraph(): NavGraph {
  const nodes: NavNode[] = [
    { id: "r1", position: R1, kind: "road" },
    { id: "r2", position: R2, kind: "road" },
    { id: "r3", position: R3, kind: "road" },
    { id: "r4", position: { x: 50, y: 0, z: 50 }, kind: "road" },
    { id: "r5", position: R5, kind: "road" },
  ];
  const edges: NavEdge[] = [
    { id: "e-r1r2", from: "r1", to: "r2", kind: "road" },
    { id: "e-r2r3", from: "r2", to: "r3", kind: "road" },
    { id: "e-shortcut", from: "r1", to: "r3", kind: "sidewalk" },
    { id: "e-r4r5", from: "r4", to: "r5", kind: "road" },
  ];
  return buildGraph(nodes, edges);
}

/** True when `p` lies on the XZ segment a—b (within floating-point slack). */
function liesOnSegmentXZ(p: Position, a: Position, b: Position): boolean {
  const cross = (b.x - a.x) * (p.z - a.z) - (b.z - a.z) * (p.x - a.x);
  if (Math.abs(cross) > 1e-6) {
    return false;
  }
  // p sits between a and b when (p-a)·(p-b) ≤ 0.
  return (p.x - a.x) * (p.x - b.x) + (p.z - a.z) * (p.z - b.z) <= 1e-6;
}

/** A three-stop route over the road chain: stop-a → stop-b → stop-c. */
function setupRoute(system: TransitSystem, capacity = 8): void {
  system.defineStop({ id: "stop-a", position: R1 });
  system.defineStop({ id: "stop-b", position: R2 });
  system.defineStop({ id: "stop-c", position: R3 });
  system.defineRoute({
    routeId: "12",
    stopIds: ["stop-a", "stop-b", "stop-c"],
  });
  system.registerBus("bus-12", "12", { speed: SPEED, capacity });
}

/** Advances until `predicate` holds; throws when maxTicks elapse first. */
function advanceUntil(
  system: TransitSystem,
  predicate: () => boolean,
  maxTicks = 1000
): number {
  for (let tick = 1; tick <= maxTicks; tick++) {
    system.advance(DT);
    if (predicate()) {
      return tick;
    }
  }
  throw new Error("condition not reached within maxTicks");
}

describe("TransitSystem routes and buses", () => {
  it("loops a bus through every stop, staying on road-kind edges", () => {
    const system = new TransitSystem(makeTransitGraph());
    setupRoute(system);

    const initial = system.busOf("bus-12");
    expect(initial?.routeId).toBe("12");
    expect(initial?.targetStopId).toBe("stop-b");
    expect(initial?.state).toBe("traveling");
    expect(initial?.position).toEqual(R1);

    // Legs are exact multiples of the tick budget (10 units at 0.5
    // units/tick = 20 ticks; each wrap leg r3→r2→r1 is 20 units), so the
    // target-stop sequence over 170 ticks — two laps plus a margin — is
    // deterministic. Every intermediate position must sit on a road
    // edge — never on the sidewalk shortcut between r1 and r3.
    const seenTargets: string[] = [];
    for (let tick = 1; tick <= 170; tick++) {
      system.advance(DT);
      const snapshot = system.busOf("bus-12");
      expect(snapshot).not.toBeNull();
      const onRoad =
        liesOnSegmentXZ(snapshot!.position, R1, R2) ||
        liesOnSegmentXZ(snapshot!.position, R2, R3);
      expect(onRoad).toBe(true);
      if (seenTargets[seenTargets.length - 1] !== snapshot!.targetStopId) {
        seenTargets.push(snapshot!.targetStopId);
      }
    }
    expect(seenTargets).toEqual([
      "stop-b",
      "stop-c",
      "stop-a",
      "stop-b",
      "stop-c",
      "stop-a",
      "stop-b",
    ]);
  });

  it("refuses malformed definitions and registrations without state change", () => {
    const system = new TransitSystem(makeTransitGraph());

    system.defineStop({ id: "", position: R1 });
    system.defineStop({ id: "bad", position: { x: NaN, y: 0, z: 0 } });
    expect(system.listStopIds()).toEqual([]);

    system.defineStop({ id: "stop-a", position: R1 });
    system.defineStop({ id: "stop-a", position: R5 }); // duplicate refused
    expect(system.stopOf("stop-a")?.position).toEqual(R1);

    system.defineRoute({ routeId: "12", stopIds: ["stop-a"] }); // too short
    system.defineRoute({
      routeId: "12",
      stopIds: ["stop-a", "nowhere"], // unknown stop
    });
    expect(system.listRouteIds()).toEqual([]);

    system.defineStop({ id: "stop-b", position: R2 });
    system.defineRoute({
      routeId: "12",
      stopIds: ["stop-a", "stop-b"],
    });
    system.registerBus("", "12", { speed: SPEED, capacity: 4 });
    system.registerBus("bus-x", "99", { speed: SPEED, capacity: 4 });
    system.registerBus("bus-x", "12", { speed: 0, capacity: 4 });
    system.registerBus("bus-x", "12", { speed: SPEED, capacity: 1.5 });
    expect(system.listBusIds()).toEqual([]);

    system.registerBus("bus-12", "12", { speed: SPEED, capacity: 4 });
    expect(system.listBusIds()).toEqual(["bus-12"]);
    system.registerBus("bus-12", "12", { speed: 9, capacity: 9 });
    expect(system.busOf("bus-12")?.speed).toBe(SPEED); // duplicate refused
  });
});

describe("TransitSystem citizen trips", () => {
  it("chooses transit when both stops share a route and completes the ride", () => {
    const system = new TransitSystem(makeTransitGraph());
    setupRoute(system);

    const choice = system.requestTrip("alice", "stop-a", "stop-c");
    expect(choice.chosen).toBe(true);
    expect(choice.routeId).toBe("12");
    expect(choice.reason).toBeNull();

    // Alice boards when the bus departs its origin — registration serves
    // the first stop, but her request came after, so she waits one lap.
    expect(system.rideOf("alice")?.phase).toBe("waiting");

    // One full lap brings the bus back to stop-a: 10+10+20 road units
    // at 0.5 units/tick = 80 ticks.
    advanceUntil(system, () => system.rideOf("alice")?.phase === "riding");
    expect(system.busOf("bus-12")?.passengerIds).toContain("alice");

    // Ride to stop-c: 10 + 10 more road units = 40 ticks.
    advanceUntil(system, () => system.rideOf("alice")?.phase === "completed");
    const ride = system.rideOf("alice");
    expect(ride?.routeId).toBe("12");
    expect(ride?.originStopId).toBe("stop-a");
    expect(ride?.destinationStopId).toBe("stop-c");
    expect(ride?.position).toEqual(R3);
    expect(system.busOf("bus-12")?.passengerIds).not.toContain("alice");
  });

  it("boards a citizen who requested the trip before the bus existed", () => {
    const system = new TransitSystem(makeTransitGraph());
    system.defineStop({ id: "stop-a", position: R1 });
    system.defineStop({ id: "stop-b", position: R2 });
    system.defineRoute({
      routeId: "12",
      stopIds: ["stop-a", "stop-b"],
    });

    const choice = system.requestTrip("bob", "stop-a", "stop-b");
    expect(choice.chosen).toBe(true);
    expect(system.rideOf("bob")?.phase).toBe("waiting");

    system.registerBus("bus-12", "12", { speed: SPEED, capacity: 4 });
    // Registering serves the first stop, so bob boards immediately.
    expect(system.rideOf("bob")?.phase).toBe("riding");
    expect(system.busOf("bus-12")?.passengerIds).toEqual(["bob"]);

    // Bob alights at stop-b after one leg (10 road units = 20 ticks).
    advanceUntil(system, () => system.rideOf("bob")?.phase === "completed");
    expect(system.rideOf("bob")?.position).toEqual(R2);
  });

  it("holds riders back when the bus is full", () => {
    const system = new TransitSystem(makeTransitGraph());
    setupRoute(system, 1); // one seat only
    system.requestTrip("carol", "stop-a", "stop-b");
    system.requestTrip("dave", "stop-a", "stop-b");

    // The bus starts at stop-a already departed; carol and dave board
    // on its next arrival there, one seat each — first come, first served.
    advanceUntil(
      system,
      () => system.busOf("bus-12")?.passengerIds.length === 1
    );
    const aboard = system.busOf("bus-12")?.passengerIds;
    expect(aboard).toHaveLength(1);
    expect(aboard).toContain("carol");
    expect(system.rideOf("dave")?.phase).toBe("waiting");

    // Dave waits for the following lap; the bus must come back around.
    advanceUntil(system, () => system.rideOf("dave")?.phase === "riding");
    expect(system.busOf("bus-12")?.passengerIds).toContain("dave");
  });

  it("refuses trips no shared route serves, with a visible reason", () => {
    const system = new TransitSystem(makeTransitGraph());
    setupRoute(system);
    system.defineStop({ id: "stop-far", position: R5 });

    const unknown = system.requestTrip("erin", "stop-a", "nowhere");
    expect(unknown.chosen).toBe(false);
    expect(unknown.routeId).toBeNull();
    expect(unknown.reason).toBe("unknown stop");
    expect(system.rideOf("erin")).toBeNull();

    const same = system.requestTrip("erin", "stop-a", "stop-a");
    expect(same.chosen).toBe(false);
    expect(same.reason).toBe("origin and destination stops must differ");

    // stop-far sits in a disconnected road component; no route reaches it.
    const orphan = system.requestTrip("erin", "stop-a", "stop-far");
    expect(orphan.chosen).toBe(false);
    expect(orphan.reason).toBe("no route serves both stops");
    expect(system.rideOf("erin")).toBeNull();

    const chosen = system.requestTrip("erin", "stop-a", "stop-b");
    expect(chosen.chosen).toBe(true);
    const again = system.requestTrip("erin", "stop-b", "stop-a");
    expect(again.chosen).toBe(false);
    expect(again.reason).toBe("citizen already has a transit trip in progress");
    expect(system.rideOf("erin")?.originStopId).toBe("stop-a");
  });

  it("leaves every record untouched for invalid input", () => {
    const system = new TransitSystem(makeTransitGraph());
    setupRoute(system);
    system.requestTrip("alice", "stop-a", "stop-c");
    advanceUntil(system, () => system.rideOf("alice")?.phase === "riding");

    const before = system.busOf("bus-12");
    const rideBefore = system.rideOf("alice");
    system.advance(-1); // negative duration
    system.advance(NaN); // non-finite duration
    expect(system.busOf("bus-12")).toEqual(before);
    expect(system.rideOf("alice")).toEqual(rideBefore);
  });

  it("hands out read-only snapshots callers cannot mutate back into the sim", () => {
    const system = new TransitSystem(makeTransitGraph());
    setupRoute(system);

    const bus = system.busOf("bus-12");
    expect(bus).not.toBeNull();
    (bus!.position as { x: number }).x = 999;
    (bus!.passengerIds as string[]).push("ghost");
    const fresh = system.busOf("bus-12");
    expect(fresh?.position).toEqual(R1);
    expect(fresh?.passengerIds).toEqual([]);

    const choice = system.requestTrip("alice", "stop-a", "stop-c");
    expect(choice.chosen).toBe(true);
    const ride = system.rideOf("alice");
    (ride!.position as { x: number }).x = 999;
    expect(system.rideOf("alice")?.position).toEqual(R1);
  });
});
