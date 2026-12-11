import { describe, expect, it } from "vitest";
import * as THREE from "three";
import type { Citizen } from "../../src/core/types/index.js";
import {
  BUILDING_MARKER_RADIUS,
  CITIZEN_MARKER_RADIUS,
  SelectionController,
  SelectionHighlight,
  buildingIdByMeshName,
  isClickGesture,
  pickCitizenAtPixel,
  pickTarget,
  resolveBuildingHit,
  type Selection,
} from "../../src/render/selection/index.js";

const WIDTH = 800;
const HEIGHT = 600;

function makeCitizen(id: string, x: number, z: number): Citizen {
  return {
    id,
    name: id,
    position: { x, y: 0, z },
    needs: {},
    money: { amount: 0, currency: "USD" },
    currentActivity: null,
    homeBuildingId: null,
    workBuildingId: null,
  };
}

function makeCamera(
  position: readonly [number, number, number],
  target: readonly [number, number, number] = [0, 0, 0]
): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(60, WIDTH / HEIGHT, 0.1, 1000);
  camera.position.set(position[0], position[1], position[2]);
  camera.lookAt(new THREE.Vector3(target[0], target[1], target[2]));
  camera.updateMatrixWorld();
  return camera;
}

/** Screen pixel a world point projects to, matching the picker's mapping. */
function pixelOf(
  camera: THREE.Camera,
  x: number,
  y: number,
  z: number
): { px: number; py: number } {
  const projected = new THREE.Vector3(x, y, z).project(camera);
  return {
    px: ((projected.x + 1) / 2) * WIDTH,
    py: ((1 - projected.y) / 2) * HEIGHT,
  };
}

/** A "generated-buildings"-style group with one factory-shaped mesh. */
function makeBuildingsGroup(
  meshName: string,
  center: readonly [number, number, number]
): THREE.Group {
  const group = new THREE.Group();
  group.name = "generated-buildings";
  // Factories wrap their parts in a group named `<type>-<placementId>`
  // positioned at the building's world spot; mirror that shape here.
  const building = new THREE.Group();
  building.name = meshName;
  building.position.set(center[0], 0, center[2]);
  const walls = new THREE.Mesh(
    new THREE.BoxGeometry(8, 6, 8),
    new THREE.MeshBasicMaterial()
  );
  walls.position.set(0, 3, 0);
  building.add(walls);
  group.add(building);
  group.updateMatrixWorld(true);
  return group;
}

describe("click gesture discrimination", () => {
  it("treats sub-threshold movement as a click and larger travel as a drag", () => {
    expect(isClickGesture(10, 10, 12, 13)).toBe(true); // 3.6px ≤ 6px
    expect(isClickGesture(0, 0, 6, 0)).toBe(true); // exactly at threshold
    expect(isClickGesture(0, 0, 10, 0)).toBe(false); // an orbit drag
  });
});

describe("building hit resolution", () => {
  const placements = [{ id: "building-0-0-0", type: "house" }];

  it("maps placements to their factory mesh names", () => {
    const byName = buildingIdByMeshName(placements);
    expect(byName.get("house-building-0-0-0")).toBe("building-0-0-0");
  });

  it("walks ancestors of a nested mesh up to the named building", () => {
    const group = makeBuildingsGroup("house-building-0-0-0", [0, 0, 0]);
    const nested = group.children[0]?.children[0];
    expect(nested).toBeInstanceOf(THREE.Mesh);
    const byName = buildingIdByMeshName(placements);
    if (nested !== undefined) {
      expect(resolveBuildingHit(nested, group, byName)).toBe("building-0-0-0");
    }
  });

  it("returns null for a mesh whose top level is unknown", () => {
    const group = makeBuildingsGroup("mystery-building-9-9-9", [0, 0, 0]);
    const byName = buildingIdByMeshName(placements);
    const nested = group.children[0]?.children[0];
    if (nested !== undefined) {
      expect(resolveBuildingHit(nested, group, byName)).toBeNull();
    }
  });
});

describe("citizen proximity picking", () => {
  it("selects the nearest citizen within the pixel radius", () => {
    const camera = makeCamera([0, 30, 60]);
    const near = makeCitizen("c-near", 0, 0);
    const far = makeCitizen("c-far", 40, 0);
    const pixel = pixelOf(camera, near.position.x, 0.8, near.position.z);

    const hit = pickCitizenAtPixel(
      camera,
      [near, far],
      pixel.px,
      pixel.py,
      WIDTH,
      HEIGHT
    );
    expect(hit?.id).toBe("c-near");

    // A point midway between two distant citizens matches neither.
    const middle = pixelOf(camera, 20, 0.8, 0);
    expect(
      pickCitizenAtPixel(
        camera,
        [near, far],
        middle.px,
        middle.py,
        WIDTH,
        HEIGHT
      )
    ).toBeNull();
  });

  it("ignores citizens behind the camera plane", () => {
    const camera = makeCamera([0, 30, 60]);
    const behind = makeCitizen("c-behind", 0, 90); // opposite side of the view
    const pixel = pixelOf(camera, behind.position.x, 0.8, behind.position.z);
    expect(
      pickCitizenAtPixel(camera, [behind], pixel.px, pixel.py, WIDTH, HEIGHT)
    ).toBeNull();
  });
});

describe("pickTarget over scene content", () => {
  it("resolves a click on a building to its placement id", () => {
    const camera = makeCamera([0, 30, 60]);
    const group = makeBuildingsGroup("house-building-0-0-0", [0, 0, 0]);
    const pixel = pixelOf(camera, 0, 3, 0); // the walls' centre

    const selection = pickTarget(
      {
        camera,
        citizens: [],
        buildingsGroup: group,
        buildingIdByName: buildingIdByMeshName([
          { id: "building-0-0-0", type: "house" },
        ]),
        width: WIDTH,
        height: HEIGHT,
      },
      pixel.px,
      pixel.py
    );
    expect(selection).toEqual({ kind: "building", id: "building-0-0-0" });
  });

  it("prefers a nearer citizen over the building behind it", () => {
    const camera = makeCamera([0, 5, 40]);
    const group = new THREE.Group();
    group.name = "generated-buildings";
    const slab = new THREE.Mesh(
      new THREE.BoxGeometry(200, 0.2, 200),
      new THREE.MeshBasicMaterial()
    );
    slab.name = "plaza-building-9-9-9";
    slab.position.set(0, 0.1, 0);
    group.add(slab);
    group.updateMatrixWorld(true);

    const citizen = makeCitizen("c-front", 0, 20);
    const pixel = pixelOf(camera, 0, 0.8, 20); // citizen chest, slab behind

    const selection = pickTarget(
      {
        camera,
        citizens: [citizen],
        buildingsGroup: group,
        buildingIdByName: buildingIdByMeshName([
          { id: "building-9-9-9", type: "plaza" },
        ]),
        width: WIDTH,
        height: HEIGHT,
      },
      pixel.px,
      pixel.py
    );
    expect(selection).toEqual({ kind: "citizen", id: "c-front" });
  });

  it("returns null on an empty click so callers can deselect", () => {
    const camera = makeCamera([0, 30, 60]);
    const group = makeBuildingsGroup("house-building-0-0-0", [0, 0, 0]);
    const selection = pickTarget(
      {
        camera,
        citizens: [makeCitizen("c-1", 0, 0)],
        buildingsGroup: group,
        buildingIdByName: buildingIdByMeshName([
          { id: "building-0-0-0", type: "house" },
        ]),
        width: WIDTH,
        height: HEIGHT,
      },
      5, // top-left corner: sky above the city
      5
    );
    expect(selection).toBeNull();
  });
});

// --- DOM-free controller behaviour -----------------------------------------

interface FakeCanvas extends HTMLElement {
  emit(type: string, event: object): void;
}

function makeFakeCanvas(): FakeCanvas {
  const handlers = new Map<string, ((event: never) => void)[]>();
  const canvas = {
    addEventListener(type: string, fn: (event: never) => void): void {
      const list = handlers.get(type) ?? [];
      list.push(fn);
      handlers.set(type, list);
    },
    removeEventListener(): void {},
    getBoundingClientRect() {
      return {
        left: 0,
        top: 0,
        width: WIDTH,
        height: HEIGHT,
      };
    },
    emit(type: string, event: object): void {
      for (const fn of handlers.get(type) ?? []) {
        fn(event as never);
      }
    },
  };
  return canvas as unknown as FakeCanvas;
}

function primaryPointer(
  clientX: number,
  clientY: number,
  overrides: Partial<PointerEvent> = {}
): PointerEvent {
  return {
    button: 0,
    pointerId: 1,
    clientX,
    clientY,
    ...overrides,
  } as unknown as PointerEvent;
}

function makeScene(): {
  camera: THREE.PerspectiveCamera;
  group: THREE.Group;
} {
  const camera = makeCamera([0, 30, 60]);
  const group = makeBuildingsGroup("house-building-0-0-0", [0, 0, 0]);
  return { camera, group };
}

function makeController(scene: ReturnType<typeof makeScene>): {
  controller: SelectionController;
  canvas: FakeCanvas;
  changes: (Selection | null)[];
} {
  const canvas = makeFakeCanvas();
  const changes: (Selection | null)[] = [];
  const controller = new SelectionController({
    domElement: canvas,
    camera: scene.camera,
    citizens: [],
    buildingsGroup: scene.group,
    buildingIdByName: buildingIdByMeshName([
      { id: "building-0-0-0", type: "house" },
    ]),
    onSelectionChange: (selection) => {
      changes.push(selection);
    },
  });
  return { controller, canvas, changes };
}

describe("SelectionController pointer handling", () => {
  it("selects on a click that barely moved", () => {
    const scene = makeScene();
    const { controller, canvas, changes } = makeController(scene);
    const pixel = pixelOf(scene.camera, 0, 3, 0);

    canvas.emit("pointerdown", primaryPointer(pixel.px, pixel.py));
    canvas.emit("pointerup", primaryPointer(pixel.px + 1, pixel.py + 1));

    expect(controller.selection).toEqual({
      kind: "building",
      id: "building-0-0-0",
    });
    expect(changes).toHaveLength(1);
  });

  it("never selects on a drag past the movement threshold", () => {
    const scene = makeScene();
    const { controller, canvas, changes } = makeController(scene);

    canvas.emit("pointerdown", primaryPointer(100, 100));
    canvas.emit("pointerup", primaryPointer(400, 350));

    expect(controller.selection).toBeNull();
    expect(changes).toHaveLength(0);
  });

  it("clears to null when an empty space is clicked", () => {
    const scene = makeScene();
    const { controller, canvas } = makeController(scene);
    controller.select({ kind: "citizen", id: "c-1" });

    canvas.emit("pointerdown", primaryPointer(5, 5));
    canvas.emit("pointerup", primaryPointer(5, 5));

    expect(controller.selection).toBeNull();
  });

  it("notifies only when the selection actually changes", () => {
    const scene = makeScene();
    const { controller, changes } = makeController(scene);
    const selection: Selection = { kind: "building", id: "building-0-0-0" };

    controller.select(selection);
    controller.select(selection); // same entity: no second notification
    controller.clear();
    controller.clear(); // already null

    expect(changes).toEqual([selection, null]);
  });
});

describe("SelectionHighlight marker", () => {
  it("follows the tracked position and hides when cleared", () => {
    const scene = new THREE.Scene();
    const highlight = new SelectionHighlight(scene);
    const tracked = { x: 3, y: 0, z: -4 };

    highlight.show(() => tracked, CITIZEN_MARKER_RADIUS);
    const marker = scene.children[0];
    expect(marker?.visible).toBe(true);
    expect(marker?.position.x).toBeCloseTo(3, 6);
    expect(marker?.position.z).toBeCloseTo(-4, 6);
    expect(marker?.scale.x).toBeCloseTo(CITIZEN_MARKER_RADIUS, 6);

    tracked.x = 10; // the entity walks
    highlight.sync();
    expect(marker?.position.x).toBeCloseTo(10, 6);

    highlight.show(() => null, BUILDING_MARKER_RADIUS);
    highlight.sync();
    expect(marker?.visible).toBe(false);

    highlight.clear();
    expect(marker?.visible).toBe(false);
  });
});
