import { describe, it, expect } from "vitest";
import * as THREE from "three";
import { InstancedEntityBatch } from "../../../src/render/perf/instancing.js";

function makeBatch(
  capacity?: number,
  onGrow?: (mesh: THREE.InstancedMesh) => void
): InstancedEntityBatch {
  return new InstancedEntityBatch(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial(),
    { capacity, onGrow }
  );
}

/** Element-wise comparison: matrices built through different paths may differ by ulps. */
function matricesClose(a: THREE.Matrix4, b: THREE.Matrix4): boolean {
  for (let i = 0; i < 16; i++) {
    if (Math.abs(a.elements[i] - b.elements[i]) > 1e-12) {
      return false;
    }
  }
  return true;
}

describe("InstancedEntityBatch", () => {
  it("places entities and round-trips their matrices", () => {
    const batch = makeBatch();
    batch.add("alpha");
    batch.add("beta");
    const versionBefore = batch.mesh.instanceMatrix.version;
    batch.place("alpha", { x: 1, y: 2, z: 3 }, { rotationY: Math.PI / 2 });
    batch.place("beta", { x: -4, y: 0, z: 5 }, { scale: 2 });

    const expectedAlpha = new THREE.Matrix4().compose(
      new THREE.Vector3(1, 2, 3),
      new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(0, 1, 0),
        Math.PI / 2
      ),
      new THREE.Vector3(1, 1, 1)
    );
    const expectedBeta = new THREE.Matrix4().compose(
      new THREE.Vector3(-4, 0, 5),
      new THREE.Quaternion(),
      new THREE.Vector3(2, 2, 2)
    );

    expect(batch.liveCount).toBe(2);
    expect(batch.mesh.count).toBe(2);
    expect(batch.has("alpha")).toBe(true);
    expect(matricesClose(batch.getMatrix("alpha")!, expectedAlpha)).toBe(true);
    expect(matricesClose(batch.getMatrix("beta")!, expectedBeta)).toBe(true);
    // Placing marks the instance matrix dirty so the GPU picks it up.
    expect(batch.mesh.instanceMatrix.version).toBeGreaterThan(versionBefore);
  });

  it("leans a placed entity forward when rotationX is given", () => {
    const batch = makeBatch();
    batch.add("leaner");
    batch.place(
      "leaner",
      { x: 0, y: 0, z: 0 },
      { rotationX: Math.PI / 4, rotationY: Math.PI / 2 }
    );

    // Local-X lean composed with the Y heading, in the batch's XYZ euler
    // order — the same composition Object3D.updateMatrix produces.
    const expected = new THREE.Matrix4().compose(
      new THREE.Vector3(0, 0, 0),
      new THREE.Quaternion().setFromEuler(
        new THREE.Euler(Math.PI / 4, Math.PI / 2, 0, "XYZ")
      ),
      new THREE.Vector3(1, 1, 1)
    );
    // Instance matrices live in a float32 buffer, so compare above its
    // representation noise rather than bit-exactly.
    let maxDiff = 0;
    const actual = batch.getMatrix("leaner")!;
    for (let i = 0; i < 16; i++) {
      maxDiff = Math.max(
        maxDiff,
        Math.abs(actual.elements[i] - expected.elements[i])
      );
    }
    expect(maxDiff).toBeLessThan(1e-5);
  });

  it("keeps a fresh slot hidden until its transform is placed", () => {
    const batch = makeBatch();
    batch.add("fresh");
    const hidden = new THREE.Matrix4().makeScale(0, 0, 0);
    expect(matricesClose(batch.getMatrix("fresh")!, hidden)).toBe(true);
  });

  it("removes densely: the last live entity fills the hole with its colour", () => {
    const batch = makeBatch();
    batch.add("a", new THREE.Color(1, 0, 0));
    batch.add("b", new THREE.Color(0, 1, 0));
    batch.add("c", new THREE.Color(0, 0, 1));
    batch.place("a", { x: 1, y: 0, z: 0 });
    batch.place("b", { x: 2, y: 0, z: 0 });
    batch.place("c", { x: 3, y: 0, z: 0 });
    const cMatrix = batch.getMatrix("c")!;

    expect(batch.remove("b")).toBe(true);
    expect(batch.has("b")).toBe(false);
    expect(batch.liveCount).toBe(2);
    expect(batch.mesh.count).toBe(2);

    // c moved from slot 2 into b's hole, keeping its matrix and colour.
    expect(batch.slotOf("c")).toBe(1);
    expect(matricesClose(batch.getMatrix("c")!, cMatrix)).toBe(true);
    const movedColor = new THREE.Color();
    batch.mesh.getColorAt(batch.slotOf("c")!, movedColor);
    expect(movedColor.equals(new THREE.Color(0, 0, 1))).toBe(true);

    // Removing an entity that is not tracked is a no-op, not an error.
    expect(batch.remove("nobody")).toBe(false);
    expect(batch.liveCount).toBe(2);
  });

  it("reuses capacity across add/remove cycles without growing", () => {
    const batch = makeBatch(4);
    const capacity = batch.capacity;
    for (let i = 0; i < 20; i++) {
      batch.add(`e${i}`);
      batch.place(`e${i}`, { x: i, y: 0, z: 0 });
      batch.remove(`e${i}`);
    }
    expect(batch.capacity).toBe(capacity);
    expect(batch.liveCount).toBe(0);
    expect(batch.mesh.count).toBe(0);
  });

  it("grows by doubling when full, carrying matrices and colours to the new mesh", () => {
    const grown: THREE.InstancedMesh[] = [];
    const batch = makeBatch(2, (mesh) => grown.push(mesh));
    batch.add("x", new THREE.Color(0.25, 0.5, 0.75));
    batch.add("y", new THREE.Color(1, 0, 0.5));
    batch.place("x", { x: 10, y: 0, z: 0 });
    batch.place("y", { x: 20, y: 0, z: 0 });
    const xMatrix = batch.getMatrix("x")!;
    const yMatrix = batch.getMatrix("y")!;
    const previousMesh = batch.mesh;

    batch.add("z");
    batch.place("z", { x: 30, y: 0, z: 0 });

    expect(batch.capacity).toBe(4);
    expect(batch.liveCount).toBe(3);
    expect(grown).toHaveLength(1);
    expect(grown[0]).toBe(batch.mesh);
    expect(previousMesh).not.toBe(batch.mesh);
    expect(matricesClose(batch.getMatrix("x")!, xMatrix)).toBe(true);
    expect(matricesClose(batch.getMatrix("y")!, yMatrix)).toBe(true);
    const zColor = new THREE.Color();
    batch.mesh.getColorAt(batch.slotOf("z")!, zColor);
    // The colour buffer is allocated white-filled, so a slot added without
    // a colour keeps the shared material's own colour (white multiplier).
    expect(zColor.equals(new THREE.Color(1, 1, 1))).toBe(true);
    const xColor = new THREE.Color();
    batch.mesh.getColorAt(batch.slotOf("x")!, xColor);
    expect(xColor.equals(new THREE.Color(0.25, 0.5, 0.75))).toBe(true);
  });

  it("refuses duplicate adds and mutations of unknown ids", () => {
    const batch = makeBatch();
    batch.add("only");
    expect(() => batch.add("only")).toThrow(/already in the batch/);
    expect(() => batch.place("missing", { x: 0, y: 0, z: 0 })).toThrow(
      /not in the batch/
    );
    expect(() => batch.setMatrix("missing", new THREE.Matrix4())).toThrow(
      /not in the batch/
    );
    expect(() => batch.setColor("missing", new THREE.Color())).toThrow(
      /not in the batch/
    );
    expect(batch.getMatrix("missing")).toBeNull();
  });

  it("rejects a non-positive or fractional capacity", () => {
    expect(() => makeBatch(0)).toThrow(RangeError);
    expect(() => makeBatch(-3)).toThrow(RangeError);
    expect(() => makeBatch(2.5)).toThrow(RangeError);
  });

  it("exposes raw matrix writes for callers integrating their own transforms", () => {
    const batch = makeBatch();
    batch.add("raw");
    const matrix = new THREE.Matrix4().makeTranslation(7, 8, 9);
    batch.setMatrix("raw", matrix);
    expect(matricesClose(batch.getMatrix("raw")!, matrix)).toBe(true);
  });
});
