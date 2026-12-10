import { describe, it, expect } from "vitest";
import type { Position } from "../../../src/core/types/index.js";
import { SpatialGrid } from "../../../src/sim/perf/grid.js";

/** Mulberry32: seeded so the parity checks run against fixed inputs. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Point {
  key: string;
  position: Position;
}

function seededPoints(count: number, span: number, seed: number): Point[] {
  const rand = mulberry32(seed);
  const points: Point[] = [];
  for (let i = 0; i < count; i++) {
    points.push({
      key: `e${String(i).padStart(3, "0")}`,
      position: {
        x: (rand() * 2 - 1) * span,
        y: 0,
        z: (rand() * 2 - 1) * span,
      },
    });
  }
  return points;
}

function bruteForceRadius(
  points: readonly Point[],
  center: Position,
  radius: number
): string[] {
  const radiusSq = radius * radius;
  return points
    .filter((point) => {
      const dx = point.position.x - center.x;
      const dz = point.position.z - center.z;
      return dx * dx + dz * dz <= radiusSq;
    })
    .map((point) => point.key)
    .sort();
}

function fillGrid(grid: SpatialGrid, points: readonly Point[]): void {
  for (const point of points) {
    grid.insert(point.key, point.position);
  }
}

describe("SpatialGrid", () => {
  it("matches brute force on queryRadius for seeded points and queries", () => {
    const points = seededPoints(200, 60, 1234);
    const grid = new SpatialGrid(8);
    fillGrid(grid, points);
    expect(grid.size).toBe(200);

    const rand = mulberry32(99);
    for (let q = 0; q < 25; q++) {
      const center: Position = {
        x: (rand() * 2 - 1) * 60,
        y: 0,
        z: (rand() * 2 - 1) * 60,
      };
      const radius = 3 + rand() * 17;
      expect(grid.queryRadius(center, radius)).toEqual(
        bruteForceRadius(points, center, radius)
      );
    }
  });

  it("stays correct after moves and removes", () => {
    const points = seededPoints(100, 50, 7);
    const grid = new SpatialGrid(5);
    fillGrid(grid, points);

    // Move every third entity far away, then remove every seventh.
    const moved = points.filter((_, i) => i % 3 === 0);
    for (const [i, point] of moved.entries()) {
      grid.move(point.key, { x: 500 + i, y: 0, z: -500 });
    }
    const removed = points.filter((_, i) => i % 7 === 0);
    for (const point of removed) {
      expect(grid.remove(point.key)).toBe(true);
    }
    expect(grid.remove("never-tracked")).toBe(false);

    const remaining = points.filter(
      (point) => !removed.some((r) => r.key === point.key)
    );
    const rand = mulberry32(55);
    for (let q = 0; q < 15; q++) {
      const center: Position = {
        x: (rand() * 2 - 1) * 60,
        y: 0,
        z: (rand() * 2 - 1) * 60,
      };
      const radius = 2 + rand() * 12;
      const expected = bruteForceRadius(remaining, center, radius).filter(
        (key) => !moved.some((m) => m.key === key)
      );
      expect(grid.queryRadius(center, radius)).toEqual(expected);
    }
  });

  it("finds the nearest key, resolving equidistant candidates by key", () => {
    const grid = new SpatialGrid(4);
    expect(grid.nearest({ x: 0, y: 0, z: 0 })).toBeNull();

    grid.insert("b", { x: 3, y: 0, z: 0 });
    grid.insert("a", { x: -3, y: 0, z: 0 });
    expect(grid.nearest({ x: 0, y: 0, z: 0 })).toBe("a");

    grid.insert("c", { x: 0, y: 0, z: 1 });
    expect(grid.nearest({ x: 0, y: 0, z: 0 })).toBe("c");
  });

  it("agrees with brute force on nearest for seeded points", () => {
    const points = seededPoints(150, 40, 2024);
    const grid = new SpatialGrid(6);
    fillGrid(grid, points);

    const rand = mulberry32(31);
    for (let q = 0; q < 20; q++) {
      const center: Position = {
        x: (rand() * 2 - 1) * 45,
        y: 0,
        z: (rand() * 2 - 1) * 45,
      };
      let minDistSq = Infinity;
      for (const point of points) {
        const dx = point.position.x - center.x;
        const dz = point.position.z - center.z;
        minDistSq = Math.min(minDistSq, dx * dx + dz * dz);
      }
      const nearestKey = grid.nearest(center)!;
      const nearest = points.find((point) => point.key === nearestKey)!;
      const dx = nearest.position.x - center.x;
      const dz = nearest.position.z - center.z;
      expect(dx * dx + dz * dz).toBeCloseTo(minDistSq, 9);
    }
  });

  it("emits deterministic order regardless of insertion order", () => {
    const points = seededPoints(80, 30, 6);
    const first = new SpatialGrid(7);
    fillGrid(first, points);
    const second = new SpatialGrid(7);
    fillGrid(second, [...points].reverse());

    const rand = mulberry32(77);
    for (let q = 0; q < 10; q++) {
      const center: Position = {
        x: (rand() * 2 - 1) * 30,
        y: 0,
        z: (rand() * 2 - 1) * 30,
      };
      expect(first.queryRadius(center, 10)).toEqual(
        second.queryRadius(center, 10)
      );
    }
  });

  it("relocates a key on re-insert instead of duplicating it", () => {
    const grid = new SpatialGrid(2);
    grid.insert("only", { x: 0.5, y: 0, z: 0.5 });
    grid.insert("only", { x: 20, y: 0, z: 20 });
    expect(grid.size).toBe(1);
    expect(grid.queryRadius({ x: 0, y: 0, z: 0 }, 1)).toEqual([]);
    expect(grid.queryRadius({ x: 20, y: 0, z: 20 }, 1)).toEqual(["only"]);
  });

  it("rejects invalid construction, positions, and queries", () => {
    expect(() => new SpatialGrid(0)).toThrow(RangeError);
    expect(() => new SpatialGrid(-2)).toThrow(RangeError);
    expect(() => new SpatialGrid(Number.NaN)).toThrow(RangeError);

    const grid = new SpatialGrid(4);
    expect(() =>
      grid.insert("bad", { x: Number.POSITIVE_INFINITY, y: 0, z: 0 })
    ).toThrow(RangeError);
    expect(() => grid.move("ghost", { x: 0, y: 0, z: 0 })).toThrow(
      /does not track/
    );
    expect(() => grid.queryRadius({ x: 0, y: 0, z: 0 }, -1)).toThrow(
      RangeError
    );
    expect(grid.queryRadius({ x: 0, y: 0, z: 0 }, 5)).toEqual([]);
  });

  it("clears back to empty", () => {
    const grid = new SpatialGrid(4);
    fillGrid(grid, seededPoints(10, 10, 3));
    grid.clear();
    expect(grid.size).toBe(0);
    expect(grid.queryRadius({ x: 0, y: 0, z: 0 }, 100)).toEqual([]);
    expect(grid.nearest({ x: 0, y: 0, z: 0 })).toBeNull();
  });
});
