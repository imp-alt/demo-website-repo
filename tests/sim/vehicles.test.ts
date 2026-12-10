import { describe, it, expect } from "vitest";
import type { Position } from "../../src/core/types/index.js";
import type { NavGraph, NavNode, NavEdge } from "../../src/nav/types.js";
import { buildGraph } from "../../src/nav/builder.js";
import { VehicleSystem } from "../../src/sim/vehicles/index.js";
import type { VehiclePurpose } from "../../src/sim/vehicles/index.js";

const DT = 0.1;
const SPEED = 5; // World units per second → 0.5 units per tick.

// Road-network nodes: an L-shaped drivable chain r1 → r2 → r3, plus a
// separate component r4 → r5 that the first chain cannot reach.
const R1: Position = { x: 0, y: 0, z: 0 };
const R2: Position = { x: 10, y: 0, z: 0 };
const R3: Position = { x: 10, y: 0, z: 10 };
const R5: Position = { x: 60, y: 0, z: 50 };

/**
 * Builds the fixture graph. The r1—r3 sidewalk edge is a shorter direct
 * link that vehicles must never use; the door edge hangs a building entry
 * off r2 that must likewise stay off-limits.
 */
function makeVehicleGraph(): NavGraph {
  const nodes: NavNode[] = [
    { id: "r1", position: R1, kind: "road" },
    { id: "r2", position: R2, kind: "road" },
    { id: "r3", position: R3, kind: "road" },
    { id: "r4", position: { x: 50, y: 0, z: 50 }, kind: "road" },
    { id: "r5", position: R5, kind: "road" },
    {
      id: "b-door",
      position: { x: 10, y: 0, z: -5 },
      kind: "building-entry",
    },
  ];
  const edges: NavEdge[] = [
    { id: "e-r1r2", from: "r1", to: "r2", kind: "road" },
    { id: "e-r2r3", from: "r2", to: "r3", kind: "road" },
    { id: "e-shortcut", from: "r1", to: "r3", kind: "sidewalk" },
    { id: "e-r4r5", from: "r4", to: "r5", kind: "road" },
    { id: "e-door", from: "r2", to: "b-door", kind: "door" },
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

/** Drives `system` until `id` arrives; returns the tick count, or -1. */
function driveUntilArrived(
  system: VehicleSystem,
  id: string,
  maxTicks = 200
): number {
  for (let tick = 1; tick <= maxTicks; tick++) {
    system.advance(DT);
    const snapshot = system.vehicleOf(id);
    if (snapshot?.state === "arrived") {
      return tick;
    }
  }
  return -1;
}

describe("VehicleSystem road movement", () => {
  it.each<VehiclePurpose>(["delivery", "waste", "transit"])(
    "moves a %s vehicle along road edges to its destination and arrives",
    (purpose) => {
      const system = new VehicleSystem(makeVehicleGraph());
      system.registerVehicle("van", purpose, {
        start: R1,
        destination: R3,
        speed: SPEED,
      });

      const initial = system.vehicleOf("van");
      expect(initial?.purpose).toBe(purpose);
      expect(initial?.state).toBe("traveling");
      expect(initial?.position).toEqual(R1);

      // Every intermediate position must sit on a road edge — never on
      // the shorter sidewalk shortcut between r1 and r3.
      let lastDistance = Math.hypot(R3.x - R1.x, R3.z - R1.z);
      for (let tick = 1; tick <= 200; tick++) {
        system.advance(DT);
        const snapshot = system.vehicleOf("van");
        expect(snapshot).not.toBeNull();
        const onRoad =
          liesOnSegmentXZ(snapshot!.position, R1, R2) ||
          liesOnSegmentXZ(snapshot!.position, R2, R3);
        expect(onRoad).toBe(true);
        const currentDistance = Math.hypot(
          R3.x - snapshot!.position.x,
          R3.z - snapshot!.position.z
        );
        expect(currentDistance).toBeLessThanOrEqual(lastDistance);
        lastDistance = currentDistance;
        if (snapshot?.state === "arrived") {
          break;
        }
      }

      const final = system.vehicleOf("van");
      expect(final?.state).toBe("arrived");
      expect(final?.position).toEqual(R3);
    }
  );

  it("takes the road route, not the sidewalk shortcut", () => {
    const system = new VehicleSystem(makeVehicleGraph());
    system.registerVehicle("van", "delivery", {
      start: R1,
      destination: R3,
      speed: SPEED,
    });

    // 20 road units at 0.5 units per tick is exactly 40 ticks; the 14.1
    // unit sidewalk shortcut would finish in 29.
    expect(driveUntilArrived(system, "van")).toBe(40);
  });

  it("keeps a vehicle put with an observable no-path state when unreachable", () => {
    const system = new VehicleSystem(makeVehicleGraph());
    system.registerVehicle("stranded", "waste", {
      start: R1,
      destination: R5, // Different road component: no road path exists.
      speed: SPEED,
    });

    const initial = system.vehicleOf("stranded");
    expect(initial?.state).toBe("no-path");
    expect(initial?.position).toEqual(R1);

    for (let tick = 0; tick < 50; tick++) {
      system.advance(DT);
    }

    const after = system.vehicleOf("stranded");
    expect(after?.state).toBe("no-path");
    expect(after?.position).toEqual(R1);
    expect(system.renderPosition("stranded", 0.5)).toEqual(R1);
  });

  it("refuses invalid registrations without changing any state", () => {
    const system = new VehicleSystem(makeVehicleGraph());
    const options = { start: R1, destination: R3, speed: SPEED };

    system.registerVehicle("", "delivery", options);
    system.registerVehicle("van", "airship" as VehiclePurpose, options);
    system.registerVehicle("van2", "delivery", { ...options, speed: 0 });
    system.registerVehicle("van3", "delivery", { ...options, speed: -1 });
    system.registerVehicle("van4", "delivery", { ...options, speed: NaN });
    system.registerVehicle("van5", "delivery", {
      ...options,
      start: { x: 0, y: 0 } as Position,
    });
    expect(system.listVehicleIds()).toEqual([]);

    // A later invalid attempt must not clobber an existing vehicle.
    system.registerVehicle("van", "delivery", options);
    system.registerVehicle("van", "airship" as VehiclePurpose, options);
    const snapshot = system.vehicleOf("van");
    expect(snapshot?.purpose).toBe("delivery");
    expect(snapshot?.position).toEqual(R1);
  });

  it("ignores negative and non-finite durations", () => {
    const system = new VehicleSystem(makeVehicleGraph());
    system.registerVehicle("van", "transit", {
      start: R1,
      destination: R3,
      speed: SPEED,
    });
    system.advance(DT);
    const before = system.vehicleOf("van");

    system.advance(-1);
    system.advance(Number.NaN);
    system.advance(Number.POSITIVE_INFINITY);

    const after = system.vehicleOf("van");
    expect(after?.position).toEqual(before?.position);
    expect(after?.previousPosition).toEqual(before?.previousPosition);
  });
});

describe("VehicleSystem render interpolation", () => {
  it("agrees with the simulation at tick boundaries and blends between them", () => {
    const system = new VehicleSystem(makeVehicleGraph());
    system.registerVehicle("van", "delivery", {
      start: R1,
      destination: R3,
      speed: SPEED,
    });

    system.advance(DT);
    const snapshot = system.vehicleOf("van");
    expect(snapshot?.position).toEqual({ x: 0.5, y: 0, z: 0 });
    expect(snapshot?.previousPosition).toEqual(R1);

    // Tick boundaries reproduce sim positions exactly.
    expect(system.renderPosition("van", 1)).toEqual(snapshot?.position);
    expect(system.renderPosition("van", 0)).toEqual(snapshot?.previousPosition);

    // Mid-interval values lie on the segment between the recorded positions.
    expect(system.renderPosition("van", 0.5)).toEqual({
      x: 0.25,
      y: 0,
      z: 0,
    });
    expect(
      liesOnSegmentXZ(
        system.renderPosition("van", 0.5)!,
        snapshot!.previousPosition,
        snapshot!.position
      )
    ).toBe(true);

    // Alpha outside [0, 1] clamps to the endpoints; repeated calls are pure.
    expect(system.renderPosition("van", -0.5)).toEqual(
      system.renderPosition("van", 0)
    );
    expect(system.renderPosition("van", 1.5)).toEqual(
      system.renderPosition("van", 1)
    );
    expect(system.renderPosition("van", 0.5)).toEqual(
      system.renderPosition("van", 0.5)
    );

    // Unknown vehicles and non-finite alphas yield nothing.
    expect(system.renderPosition("nobody", 0.5)).toBeNull();
    expect(system.renderPosition("van", Number.NaN)).toBeNull();

    // Agreement still holds mid-journey after further advances.
    system.advance(DT);
    const later = system.vehicleOf("van");
    expect(later?.previousPosition).not.toEqual(later?.position);
    expect(system.renderPosition("van", 1)).toEqual(later?.position);
  });
});

describe("VehicleSystem.setDestination", () => {
  it("re-tasks an arrived vehicle so it travels again", () => {
    const system = new VehicleSystem(makeVehicleGraph());
    system.registerVehicle("van", "transit", {
      start: R1,
      destination: R3,
      speed: SPEED,
    });
    expect(driveUntilArrived(system, "van")).toBe(40);

    expect(system.setDestination("van", R1)).toBe(true);
    const retasked = system.vehicleOf("van");
    expect(retasked?.state).toBe("traveling");
    expect(retasked?.destination).toEqual(R1);
    expect(driveUntilArrived(system, "van")).toBe(40);
    expect(system.vehicleOf("van")?.position).toEqual(R1);
  });

  it("refuses unknown vehicles and malformed destinations without change", () => {
    const system = new VehicleSystem(makeVehicleGraph());
    system.registerVehicle("van", "delivery", {
      start: R1,
      destination: R3,
      speed: SPEED,
    });
    driveUntilArrived(system, "van");

    expect(system.setDestination("nobody", R1)).toBe(false);
    expect(system.setDestination("van", { x: 0, y: 0 } as Position)).toBe(
      false
    );

    const snapshot = system.vehicleOf("van");
    expect(snapshot?.state).toBe("arrived");
    expect(snapshot?.destination).toEqual(R3);
    expect(snapshot?.position).toEqual(R3);
  });

  it("records an unreachable retarget as the observable no-path state", () => {
    const system = new VehicleSystem(makeVehicleGraph());
    system.registerVehicle("van", "waste", {
      start: R1,
      destination: R3,
      speed: SPEED,
    });
    driveUntilArrived(system, "van");

    expect(system.setDestination("van", R5)).toBe(false);
    const snapshot = system.vehicleOf("van");
    expect(snapshot?.state).toBe("no-path");
    expect(snapshot?.destination).toEqual(R5);
    expect(snapshot?.position).toEqual(R3);
  });
});
