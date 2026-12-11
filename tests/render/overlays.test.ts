import { describe, expect, it } from "vitest";
import * as THREE from "three";
import {
  OverlayManager,
  OVERLAY_SYSTEM_IDS,
  type OverlayEntity,
  type OverlaySystemId,
  writeStressColor,
} from "../../src/render/overlays/index.js";

const CALM_ENTITY: OverlayEntity = {
  id: "b-1",
  position: { x: 4, y: 0, z: -2 },
  value: 0,
};

const ALERT_ENTITY: OverlayEntity = {
  id: "b-2",
  position: { x: 9, y: 0, z: 5 },
  value: 1,
};

interface LayerView {
  readonly group: THREE.Group;
  readonly mesh: THREE.InstancedMesh;
}

/** Finds a layer's scene objects by its group name, as added to the scene. */
function layerOf(scene: THREE.Scene, systemId: OverlaySystemId): LayerView {
  const group = scene.getObjectByName(`overlay:${systemId}`);
  expect(group, `scene should contain the ${systemId} layer`).toBeDefined();
  const mesh = (group as THREE.Group).children.find(
    (child): child is THREE.InstancedMesh =>
      child instanceof THREE.InstancedMesh
  );
  expect(mesh, `${systemId} layer should draw an instanced mesh`).toBeDefined();
  return { group: group as THREE.Group, mesh: mesh! };
}

function setup(): { scene: THREE.Scene; manager: OverlayManager } {
  const scene = new THREE.Scene();
  return { scene, manager: new OverlayManager(scene) };
}

describe("OverlayManager toggling", () => {
  it("starts with every overlay hidden", () => {
    const { scene, manager } = setup();
    for (const systemId of OVERLAY_SYSTEM_IDS) {
      expect(manager.isEnabled(systemId)).toBe(false);
      expect(layerOf(scene, systemId).group.visible).toBe(false);
    }
  });

  it("enabling one system shows only that layer", () => {
    const { scene, manager } = setup();
    manager.setAllMarkers({
      waste: [CALM_ENTITY],
      traffic: [{ ...CALM_ENTITY, id: "s-1", end: { x: 0, y: 0, z: 8 } }],
    });
    manager.setEnabled("traffic", true);

    expect(manager.isEnabled("traffic")).toBe(true);
    expect(layerOf(scene, "traffic").group.visible).toBe(true);
    for (const systemId of OVERLAY_SYSTEM_IDS) {
      if (systemId !== "traffic") {
        expect(manager.isEnabled(systemId)).toBe(false);
        expect(layerOf(scene, systemId).group.visible).toBe(false);
      }
    }
  });

  it("disabling one system leaves other enabled layers untouched", () => {
    const { scene, manager } = setup();
    manager.setAllMarkers({
      waste: [CALM_ENTITY],
      cleanliness: [
        {
          ...ALERT_ENTITY,
          footprint: { width: 30, depth: 20 },
        },
      ],
    });
    manager.setEnabled("waste", true);
    manager.setEnabled("cleanliness", true);
    manager.setEnabled("waste", false);

    expect(layerOf(scene, "waste").group.visible).toBe(false);
    expect(layerOf(scene, "cleanliness").group.visible).toBe(true);
    expect(manager.isEnabled("cleanliness")).toBe(true);
  });

  it("removes every scene object on dispose", () => {
    const { scene, manager } = setup();
    manager.setAllMarkers({ waste: [CALM_ENTITY, ALERT_ENTITY] });
    manager.dispose();
    for (const systemId of OVERLAY_SYSTEM_IDS) {
      expect(scene.getObjectByName(`overlay:${systemId}`)).toBeUndefined();
    }
  });
});

describe("overlay snapshots", () => {
  it("draws one instance per supplied marker", () => {
    const { scene, manager } = setup();
    manager.setAllMarkers({ waste: [CALM_ENTITY, ALERT_ENTITY] });
    const { mesh } = layerOf(scene, "waste");
    expect(mesh.count).toBe(2);
  });

  it("colours calm and stressed markers at the ramp ends", () => {
    const { scene, manager } = setup();
    manager.setMarkers("economy", [CALM_ENTITY, ALERT_ENTITY]);
    const { mesh } = layerOf(scene, "economy");
    const colors = mesh.instanceColor!;
    // Read back through the buffer three.js keeps for the GPU.
    const calm = new THREE.Color().fromBufferAttribute(colors, 0);
    const alert = new THREE.Color().fromBufferAttribute(colors, 1);
    expect(calm.getHex()).toBe(writeStressColor(0, new THREE.Color()).getHex());
    expect(alert.getHex()).toBe(
      writeStressColor(1, new THREE.Color()).getHex()
    );
  });

  it("parks markers whose anchor is not finite instead of throwing", () => {
    const { scene, manager } = setup();
    manager.setMarkers("utilities", [
      CALM_ENTITY,
      { id: "broken", position: { x: NaN, y: 0, z: 0 }, value: 1 },
    ]);
    const { mesh } = layerOf(scene, "utilities");
    expect(mesh.count).toBe(2);
    const matrix = new THREE.Matrix4();
    mesh.getMatrixAt(1, matrix);
    // A parked instance collapses to zero scale, drawing nothing.
    expect(matrix.elements[0]).toBe(0);
    expect(matrix.elements[5]).toBe(0);
  });

  it("traffic ribbons mirror segment state values", () => {
    const { scene, manager } = setup();
    const freeFlow: OverlayEntity = {
      id: "seg-free",
      position: { x: 0, y: 0, z: 0 },
      end: { x: 0, y: 0, z: 10 },
      value: 0,
    };
    const gridlock: OverlayEntity = {
      id: "seg-jam",
      position: { x: 0, y: 0, z: 12 },
      end: { x: 0, y: 0, z: 20 },
      value: 0.9,
    };
    manager.setMarkers("traffic", [freeFlow, gridlock]);
    const { mesh } = layerOf(scene, "traffic");
    expect(mesh.count).toBe(2);

    // The free-flow ribbon spans its full segment length along Z.
    const freeMatrix = new THREE.Matrix4();
    mesh.getMatrixAt(0, freeMatrix);
    const freeScale = new THREE.Vector3();
    freeMatrix.decompose(
      new THREE.Vector3(),
      new THREE.Quaternion(),
      freeScale
    );
    expect(freeScale.z).toBeCloseTo(10, 5);
    expect(freeScale.x).toBeGreaterThan(0);

    // The congested ribbon reads further up the stress ramp.
    const colors = mesh.instanceColor!;
    const freeColor = new THREE.Color().fromBufferAttribute(colors, 0);
    const jamColor = new THREE.Color().fromBufferAttribute(colors, 1);
    expect(jamColor.getHex()).not.toBe(freeColor.getHex());
    expect(jamColor.r).toBeGreaterThan(freeColor.r);
    expect(jamColor.g).toBeLessThan(freeColor.g);
  });
});
