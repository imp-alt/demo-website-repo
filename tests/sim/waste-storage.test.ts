import { describe, it, expect } from "vitest";
import {
  WasteStorageSystem,
  type WasteContainerState,
} from "../../src/sim/waste/storage/index.js";

describe("waste storage (headless)", () => {
  it("accumulates waste in building storage and public bins, inspectable", () => {
    const system = new WasteStorageSystem();
    system.registerBuildingStorage("building-1", 100);
    system.registerPublicBin("bin-1", 50);

    expect(system.deposit("building-1", 10)).toEqual({
      accepted: 10,
      refused: 0,
    });
    expect(system.deposit("bin-1", 7)).toEqual({
      accepted: 7,
      refused: 0,
    });

    const storage = system.storageOf("building-1");
    expect(storage?.kind).toBe("building-storage");
    expect(storage?.containerId).toBe("building-1");
    expect(storage?.contents.waste).toBe(10);
    expect(storage?.total).toBe(10);
    expect(storage?.refusedUnits).toBe(0);

    const bin = system.binOf("bin-1");
    expect(bin?.kind).toBe("public-bin");
    expect(bin?.contents.waste).toBe(7);
    expect(bin?.total).toBe(7);

    expect(system.listBuildingStorageIds()).toEqual(["building-1"]);
    expect(system.listPublicBinIds()).toEqual(["bin-1"]);
  });

  it("refuses overflow at capacity with the refused units visible: no silent loss", () => {
    const system = new WasteStorageSystem();
    system.registerPublicBin("bin-1", 5);

    expect(system.deposit("bin-1", 2)).toEqual({ accepted: 2, refused: 0 });
    expect(system.deposit("bin-1", 10)).toEqual({ accepted: 3, refused: 7 });

    const bin = system.binOf("bin-1");
    expect(bin?.total).toBe(5);
    expect(bin?.capacity).toBe(5);
    expect(bin?.contents.waste).toBe(5);
    expect(bin?.refusedUnits).toBe(7);

    // A later deposit still cannot store beyond capacity, and the
    // refused units are not duplicated or stored later.
    expect(system.deposit("bin-1", 1)).toEqual({ accepted: 0, refused: 1 });
    expect(system.binOf("bin-1")?.total).toBe(5);
    expect(system.binOf("bin-1")?.refusedUnits).toBe(8);
  });

  it("refuses invalid inputs without changing any state", () => {
    const system = new WasteStorageSystem();
    system.registerBuildingStorage("building-1", 10);
    system.deposit("building-1", 4);

    // Unknown container, empty id, negative or non-finite amount: all
    // refused, and the stored state is untouched.
    expect(system.deposit("nope", 3)).toBeNull();
    expect(system.deposit("", 3)).toBeNull();
    expect(system.deposit("building-1", -1)).toBeNull();
    expect(system.deposit("building-1", Number.NaN)).toBeNull();
    expect(system.deposit("building-1", Number.POSITIVE_INFINITY)).toBeNull();

    // Invalid registrations are refused: no container appears.
    system.registerBuildingStorage("", 10);
    system.registerBuildingStorage("building-2", 0);
    system.registerBuildingStorage("building-3", -5);
    system.registerBuildingStorage("building-4", Number.POSITIVE_INFINITY);
    system.registerPublicBin("", 10);
    expect(system.listBuildingStorageIds()).toEqual(["building-1"]);
    expect(system.listPublicBinIds()).toEqual([]);

    // Re-registering an existing container keeps its ledger.
    system.registerBuildingStorage("building-1", 1000);
    expect(system.storageOf("building-1")?.capacity).toBe(10);
    expect(system.storageOf("building-1")?.contents.waste).toBe(4);

    expect(system.storageOf("building-1")?.total).toBe(4);
  });

  it("returns null for unknown ids and keeps kind-scoped queries separate", () => {
    const system = new WasteStorageSystem();
    expect(system.storageOf("building-1")).toBeNull();
    expect(system.binOf("bin-1")).toBeNull();

    system.registerBuildingStorage("shared-id", 10);
    // A container id keeps its kind: registering the same id as a bin
    // changes nothing, so each kind-scoped query sees only its own kind.
    system.registerPublicBin("shared-id", 10);
    expect(system.storageOf("shared-id")?.kind).toBe("building-storage");
    expect(system.binOf("shared-id")).toBeNull();
    system.registerPublicBin("bin-2", 10);
    expect(system.binOf("bin-2")?.kind).toBe("public-bin");
    expect(system.storageOf("bin-2")).toBeNull();
  });

  it("hands out read-only snapshots: mutation never changes the ledger", () => {
    const system = new WasteStorageSystem();
    system.registerBuildingStorage("building-1", 10);
    system.deposit("building-1", 3);

    const first = system.storageOf("building-1") as WasteContainerState;
    const contents = first.contents as Record<string, number>;
    contents.waste = 999;

    expect(system.storageOf("building-1")?.contents.waste).toBe(3);
    // An earlier snapshot is never changed by later deposits.
    expect(first.contents.waste).toBe(999);
    system.deposit("building-1", 2);
    expect(first.total).toBe(3);
    expect(system.storageOf("building-1")?.total).toBe(5);
  });

  it("withdraws stored waste bounded by what the container holds, with no silent loss", () => {
    const system = new WasteStorageSystem();
    system.registerBuildingStorage("building-1", 20);
    expect(system.deposit("building-1", 12)).toEqual({
      accepted: 12,
      refused: 0,
    });

    // A withdrawal is bounded by the stored amount: the total never
    // goes negative and exactly what was removed is gone.
    expect(system.withdraw("building-1", 5)).toBe(5);
    expect(system.storageOf("building-1")?.total).toBe(7);
    expect(system.withdraw("building-1", 100)).toBe(7);
    expect(system.storageOf("building-1")?.total).toBe(0);

    // An empty container withdraws nothing, and withdrawal never
    // touches the refused-deposit accounting.
    expect(system.withdraw("building-1", 3)).toBe(0);
    expect(system.storageOf("building-1")?.total).toBe(0);
    expect(system.storageOf("building-1")?.refusedUnits).toBe(0);

    // Deposits still work after a withdrawal, within capacity.
    expect(system.deposit("building-1", 4)).toEqual({
      accepted: 4,
      refused: 0,
    });
    expect(system.storageOf("building-1")?.total).toBe(4);
  });

  it("refuses invalid withdrawals without changing any state", () => {
    const system = new WasteStorageSystem();
    system.registerPublicBin("bin-1", 20);
    system.deposit("bin-1", 8);

    // Unknown container, empty id, zero, negative, and non-finite
    // amounts are all refused, and nothing is removed.
    expect(system.withdraw("nope", 3)).toBeNull();
    expect(system.withdraw("", 3)).toBeNull();
    expect(system.withdraw("bin-1", 0)).toBeNull();
    expect(system.withdraw("bin-1", -1)).toBeNull();
    expect(system.withdraw("bin-1", Number.NaN)).toBeNull();
    expect(system.withdraw("bin-1", Number.POSITIVE_INFINITY)).toBeNull();
    expect(system.binOf("bin-1")?.total).toBe(8);
  });
});
