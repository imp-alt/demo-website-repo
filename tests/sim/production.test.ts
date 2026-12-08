import { describe, it, expect } from "vitest";
import type { ResourceId } from "../../src/core/types/index.js";
import {
  ProductionSystem,
  type ProductionState,
  type StorageState,
} from "../../src/sim/economy/production/index.js";
import type { ProductionOutput } from "../../src/buildings/factory-types.js";

/**
 * A factory entity's production block, as `createFactory` builds it:
 * the production system consumes only the resource + rate pair.
 */
function production(resource: ProductionOutput["resource"], rate: number) {
  return { resource, rate } satisfies ProductionOutput;
}

describe("resource production (headless)", () => {
  it("produces typed resources into storage as time advances", () => {
    const system = new ProductionSystem();
    system.registerFactory(
      "factory-1",
      production("food", 2),
      "warehouse-1",
      100
    );
    system.registerFactory(
      "factory-2",
      production("water", 0.5),
      "warehouse-1",
      100
    );

    system.advance(10);

    const storage = system.storageOf("warehouse-1");
    expect(storage?.contents.food).toBe(20);
    expect(storage?.contents.water).toBe(5);
    expect(storage?.total).toBe(25);

    const food = system.productionOf("factory-1");
    expect(food?.resource).toBe("food");
    expect(food?.rate).toBe(2);
    expect(food?.unitsProduced).toBe(20);
    expect(food?.unitsStored).toBe(20);
    expect(food?.storageId).toBe("warehouse-1");
  });

  it("produces each whole unit exactly once across repeated small advances", () => {
    // Rates and steps that are exact in binary floating point, so the
    // assertion is about the carry logic and not rounding noise.
    const totals: number[] = [];
    const run = (steps: number[]) => {
      const system = new ProductionSystem();
      system.registerFactory(
        "factory-1",
        production("electricity", 1),
        "warehouse-1",
        1000
      );
      for (const dt of steps) {
        system.advance(dt);
      }
      totals.push(system.storageOf("warehouse-1")?.total ?? -1);
    };

    run([1]); // One whole second: 1 unit.
    run([0.5, 0.5]); // Same second sliced twice: still 1 unit, not 2.
    run([0.25, 0.25, 0.25, 0.25]); // Sliced four ways: still 1 unit.
    run([0.25, 0.25, 0.25, 0.25, 0.25, 0.25, 0.25, 0.25, 0.25, 0.25]);
    // Ten quarter-steps: 2.5 units produced, 2 whole units stored, the
    // remaining 0.5 stays in carry and is never charged twice.
    expect(totals).toEqual([1, 1, 1, 2]);
  });

  it("enforces the storage capacity: excess is refused, never stored or retried", () => {
    const system = new ProductionSystem();
    system.registerFactory("factory-1", production("waste", 2), "bin-1", 5);

    system.advance(10); // Would produce 20 units into a 5-unit storage.

    const storage = system.storageOf("bin-1");
    expect(storage?.contents.waste).toBe(5);
    expect(storage?.total).toBe(5);
    expect(storage?.capacity).toBe(5);
    expect(storage?.refusedUnits).toBe(15);

    const food = system.productionOf("factory-1");
    expect(food?.unitsProduced).toBe(20);
    expect(food?.unitsStored).toBe(5);

    // Freeing nothing changes nothing: a later advance still cannot store
    // more than capacity, and the refused units are not duplicated.
    system.advance(1);
    expect(system.storageOf("bin-1")?.total).toBe(5);
    expect(system.storageOf("bin-1")?.refusedUnits).toBe(17);
  });

  it("refuses invalid inputs without changing any state", () => {
    const system = new ProductionSystem();
    system.registerFactory("factory-1", production("food", 1), "wh-1", 10);

    // Invalid durations: no production happens, carry is untouched.
    system.advance(-1);
    system.advance(Number.NaN);
    system.advance(Number.POSITIVE_INFINITY);
    expect(system.storageOf("wh-1")?.total).toBe(0);

    // Invalid registrations are refused: the factory list is unchanged.
    system.registerFactory("", production("food", 1), "wh-2", 10);
    system.registerFactory(
      "factory-2",
      production("mystery" as ResourceId, 1),
      "wh-2",
      10
    );
    system.registerFactory("factory-2", production("food", 0), "wh-2", 10);
    system.registerFactory("factory-2", production("food", -1), "wh-2", 10);
    system.registerFactory("factory-2", production("food", 1), "", 10);
    system.registerFactory("factory-2", production("food", 1), "wh-2", 0);
    expect(system.listFactoryIds()).toEqual(["factory-1"]);
    expect(system.listStorageIds()).toEqual(["wh-1"]);
    expect(system.productionOf("factory-2")).toBeNull();

    // A valid advance after the refusals still works from clean state.
    system.advance(4);
    expect(system.storageOf("wh-1")?.total).toBe(4);
  });

  it("returns read-only snapshots that are independent copies", () => {
    const system = new ProductionSystem();
    system.registerFactory("factory-1", production("food", 1), "wh-1", 100);
    system.advance(3);

    const before: ProductionState = system.productionOf("factory-1")!;
    const storageBefore: StorageState = system.storageOf("wh-1")!;

    system.advance(2);

    // The earlier snapshots are unchanged by later production.
    expect(before.unitsProduced).toBe(3);
    expect(storageBefore.total).toBe(3);
    expect(storageBefore.contents).toEqual({ food: 3 });

    // Mutating a contents object through a loose cast cannot reach the
    // ledger: a fresh snapshot reads the untouched amount.
    const loose = storageBefore.contents as { food: number };
    loose.food = 999;
    expect(system.storageOf("wh-1")?.contents.food).toBe(5);
  });

  it("exposes unknown factories and storages as null", () => {
    const system = new ProductionSystem();
    expect(system.productionOf("nope")).toBeNull();
    expect(system.storageOf("nope")).toBeNull();
    expect(system.listFactoryIds()).toEqual([]);
  });
});
