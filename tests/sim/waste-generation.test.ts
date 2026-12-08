import { describe, it, expect } from "vitest";
import {
  WasteGenerationSystem,
  type WasteGenerationState,
  type WasteContainerState,
} from "../../src/sim/waste/generation/index.js";

describe("waste generation (headless)", () => {
  it("accumulates waste from citizen and business activities into the assigned container", () => {
    const system = new WasteGenerationSystem();
    system.registerContainer("storage-a", "building-storage", 100);
    system.registerContainer("bin-1", "public-bin", 100);
    system.registerSource("citizen-1", "storage-a");
    system.registerSource("business-1", "bin-1");

    // Default generation table: eat = 2 units, work = 1 unit.
    system.recordActivity("citizen-1", "eat");
    system.recordActivity("citizen-1", "work");
    system.recordActivity("business-1", "business");
    // An unknown activity label falls back to the default amount.
    system.recordActivity("citizen-1", "leisure");
    // An explicit amount overrides the table.
    system.recordActivity("business-1", "business", 5);

    const storage = system.containerOf("storage-a");
    expect(storage?.kind).toBe("building-storage");
    expect(storage?.contents.waste).toBe(4);
    expect(storage?.total).toBe(4);
    expect(storage?.refusedUnits).toBe(0);

    const bin = system.containerOf("bin-1");
    expect(bin?.kind).toBe("public-bin");
    expect(bin?.contents.waste).toBe(6);

    const citizen = system.generationOf("citizen-1");
    expect(citizen?.containerId).toBe("storage-a");
    expect(citizen?.unitsGenerated).toBe(4);
    expect(citizen?.unitsStored).toBe(4);
    expect(citizen?.unitsRefused).toBe(0);
  });

  it("refuses overflow at capacity with the refused units visible: no silent loss", () => {
    const system = new WasteGenerationSystem();
    system.registerContainer("bin-1", "public-bin", 5);
    system.registerSource("citizen-1", "bin-1");

    system.recordActivity("citizen-1", "eat", 2); // 2 stored.
    system.recordActivity("citizen-1", "eat", 10); // 3 stored, 7 refused.

    const bin = system.containerOf("bin-1");
    expect(bin?.total).toBe(5);
    expect(bin?.capacity).toBe(5);
    expect(bin?.contents.waste).toBe(5);
    expect(bin?.refusedUnits).toBe(7);

    const citizen = system.generationOf("citizen-1");
    expect(citizen?.unitsGenerated).toBe(12);
    expect(citizen?.unitsStored).toBe(5);
    expect(citizen?.unitsRefused).toBe(7);
    // Every generated unit is accounted for: generated = stored + refused.
    expect(citizen?.unitsGenerated).toBe(
      (citizen?.unitsStored ?? 0) + (citizen?.unitsRefused ?? 0)
    );

    // A later activity still cannot store beyond capacity, and the
    // refused units are not duplicated or stored later.
    system.recordActivity("citizen-1", "work");
    expect(system.containerOf("bin-1")?.total).toBe(5);
    expect(system.containerOf("bin-1")?.refusedUnits).toBe(8);
  });

  it("is exact across sliced, repeated recordings", () => {
    // Recording the same activity stream in one call or split into small
    // chunks produces identical state: waste generation is event-driven,
    // so slicing cannot duplicate or lose units.
    const totals: number[] = [];
    const run = (chunks: number[][]) => {
      const system = new WasteGenerationSystem();
      system.registerContainer("bin-1", "public-bin", 100);
      system.registerSource("citizen-1", "bin-1");
      for (const chunk of chunks) {
        for (let i = 0; i < chunk; i++) {
          system.recordActivity("citizen-1", "eat", 0.25);
        }
      }
      totals.push(system.containerOf("bin-1")?.total ?? -1);
    };

    run([[4]]); // One recording of 4 × 0.25 = 1 unit.
    run([[2], [2]]); // Split into two chunks: still 1 unit.
    run([[1], [1], [1], [1]]); // Split into four: still 1 unit.

    expect(totals).toEqual([1, 1, 1]);
  });

  it("refuses invalid inputs without changing any state", () => {
    const system = new WasteGenerationSystem();
    system.registerContainer("storage-a", "building-storage", 10);
    system.registerSource("citizen-1", "storage-a");

    // Invalid container registrations change nothing.
    system.registerContainer("", "public-bin", 10);
    system.registerContainer("bin-1", "not-a-kind", 10);
    system.registerContainer("bin-2", "public-bin", 0);
    system.registerContainer("bin-3", "public-bin", -1);
    system.registerContainer("bin-4", "public-bin", Number.NaN);
    system.registerContainer("bin-5", "public-bin", Number.POSITIVE_INFINITY);
    expect(system.listContainerIds()).toEqual(["storage-a"]);

    // Invalid source registrations change nothing: an unknown container
    // or an empty id is refused.
    system.registerSource("citizen-2", "nope");
    system.registerSource("", "storage-a");
    system.registerSource("citizen-2", "");
    expect(system.listSourceIds()).toEqual(["citizen-1"]);

    // Invalid activity records change nothing.
    system.recordActivity("nope", "eat");
    system.recordActivity("citizen-1", "");
    system.recordActivity("citizen-1", "eat", -1);
    system.recordActivity("citizen-1", "eat", Number.NaN);
    system.recordActivity("citizen-1", "eat", Number.POSITIVE_INFINITY);
    expect(system.containerOf("storage-a")?.total).toBe(0);

    // A valid record after the refusals still works from clean state.
    system.recordActivity("citizen-1", "work");
    expect(system.containerOf("storage-a")?.total).toBe(1);
  });

  it("returns read-only snapshots that are independent copies", () => {
    const system = new WasteGenerationSystem();
    system.registerContainer("storage-a", "building-storage", 100);
    system.registerSource("citizen-1", "storage-a");
    system.recordActivity("citizen-1", "eat");

    const before: WasteGenerationState = system.generationOf("citizen-1")!;
    const containerBefore: WasteContainerState =
      system.containerOf("storage-a")!;

    system.recordActivity("citizen-1", "work");

    // The earlier snapshots are unchanged by later records.
    expect(before.unitsGenerated).toBe(2);
    expect(containerBefore.total).toBe(2);
    expect(containerBefore.contents).toEqual({ waste: 2 });

    // Mutating a contents object through a loose cast cannot reach the
    // ledger: a fresh snapshot reads the untouched amount.
    const loose = containerBefore.contents as { waste: number };
    loose.waste = 999;
    expect(system.containerOf("storage-a")?.contents.waste).toBe(3);
  });

  it("exposes unknown sources and containers as null", () => {
    const system = new WasteGenerationSystem();
    expect(system.generationOf("nope")).toBeNull();
    expect(system.containerOf("nope")).toBeNull();
    expect(system.listSourceIds()).toEqual([]);
    expect(system.listContainerIds()).toEqual([]);
  });
});
