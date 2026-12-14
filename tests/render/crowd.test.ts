import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { CitizenCrowdRenderer } from "../../src/render/crowd.js";
import { createCitizen } from "../../src/sim/citizen.js";
import {
  CITIZEN_ARCHETYPES,
  hashString,
  hashSeed,
  resolveCitizenAppearance,
  resolveArchetype,
} from "../../src/render/citizen-appearance.js";
import {
  CITIZEN_ADULT_HEIGHT,
  CITIZEN_BODY_DIMENSIONS as DIM,
  CITIZEN_BODY_PARTS,
  countCitizenTriangles,
  getCitizenPartColor,
  getCitizenPartGeometry,
} from "../../src/render/citizen-body.js";
import type { Position } from "../../src/core/types/index.js";

/** A camera at the origin looking down -Z, with an updated projection. */
function makeCamera(): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 500);
  camera.position.set(0, 0, 0);
  camera.lookAt(0, 0, -1);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  return camera;
}

function citizenAt(id: string, position: Position) {
  return createCitizen(id, id, 7, position);
}

/** True when an instance matrix parks its entity at zero scale and origin.
 * Decompose cannot express this (three maps singular matrices to unit
 * scale), so the hidden state is checked on the raw elements. */
function isParkedHidden(matrix: THREE.Matrix4): boolean {
  const e = matrix.elements;
  return (
    e[0] === 0 &&
    e[5] === 0 &&
    e[10] === 0 && // no basis vectors
    e[12] === 0 &&
    e[13] === 0 &&
    e[14] === 0 // parked at the origin
  );
}

describe("CitizenCrowdRenderer", () => {
  it("draws every body part for each citizen through a shared batch", () => {
    const scene = new THREE.Scene();
    const citizens = [
      citizenAt("a", { x: 0, y: 0, z: -10 }),
      citizenAt("b", { x: 2, y: 0, z: -12 }),
    ];
    const renderer = new CitizenCrowdRenderer(scene, citizens);

    // One named instanced mesh per body part; each carries every citizen.
    for (const part of CITIZEN_BODY_PARTS) {
      const mesh = renderer.partMesh(part);
      expect(mesh, `${part} batch exists`).toBeDefined();
      expect(mesh!.count).toBe(2);
      expect(mesh!.name).toBe(`citizen-crowd:${part}`);
    }
    expect(renderer.liveCount).toBe(2);
    // Geometries are shared across parts: four distinct geometries total.
    const geometries = new Set(
      CITIZEN_BODY_PARTS.map((part) => getCitizenPartGeometry(part))
    );
    expect(geometries.size).toBe(4);
  });

  it("places visible citizens on the ground plane and hides those outside the detail band", () => {
    const scene = new THREE.Scene();
    const near = citizenAt("near", { x: 0, y: 0, z: -10 });
    const far = citizenAt("far", { x: 0, y: 0, z: -200 });
    const behind = citizenAt("behind", { x: 0, y: 0, z: 10 });
    const renderer = new CitizenCrowdRenderer(scene, [near, far, behind]);
    expect(renderer.liveCount).toBe(3);

    const camera = makeCamera();
    renderer.update(camera, "full");

    // The near citizen stands with its FEET on the ground plane: the head
    // instance sits roughly a full stature above the contact point.
    const nearFootY = renderer.getGroundContactY("near");
    expect(nearFootY).toBeCloseTo(0);
    const head = new THREE.Matrix4();
    renderer.partMesh("head")!.getMatrixAt(0, head);
    const headPosition = new THREE.Vector3().setFromMatrixPosition(head);
    // Head base sits between child-stature and adult-stature above feet.
    expect(headPosition.y).toBeGreaterThan(1.0);
    expect(headPosition.y).toBeLessThan(1.8);
    expect(headPosition.z).toBeCloseTo(-10, 5);

    // Beyond the 150-unit LOD band: every part parked at zero scale.
    for (const part of CITIZEN_BODY_PARTS) {
      const matrix = new THREE.Matrix4();
      renderer.partMesh(part)!.getMatrixAt(1, matrix);
      expect(isParkedHidden(matrix), `${part} far slot parked`).toBe(true);
      renderer.partMesh(part)!.getMatrixAt(2, matrix);
      expect(isParkedHidden(matrix), `${part} behind slot parked`).toBe(true);
    }
    // Behind the camera: frustum-culled like the far citizen.
    expect(renderer.getGroundContactY("far")).toBeNull();
    expect(renderer.getGroundContactY("behind")).toBeNull();
    expect(renderer.getGroundContactY("near")).not.toBeNull();
  });

  it("hides everything beyond the minimal level's shorter band", () => {
    const scene = new THREE.Scene();
    const citizen = citizenAt("mid", { x: 0, y: 0, z: -80 });
    const renderer = new CitizenCrowdRenderer(scene, [citizen]);
    const camera = makeCamera();

    renderer.update(camera, "full");
    renderer.update(camera, "minimal");

    const matrix = new THREE.Matrix4();
    // 80 units is inside the full band but outside the minimal band.
    renderer.partMesh("torso")!.getMatrixAt(0, matrix);
    expect(isParkedHidden(matrix)).toBe(true);
    expect(renderer.getGroundContactY("mid")).toBeNull();
  });

  it("follows a citizen that walks between updates", () => {
    const scene = new THREE.Scene();
    const citizen = citizenAt("walker", { x: 0, y: 0, z: -10 });
    const renderer = new CitizenCrowdRenderer(scene, [citizen]);
    const camera = makeCamera();
    renderer.update(camera, "full");

    citizen.position = { x: 3, y: 0, z: -12 };
    renderer.update(camera, "full");

    const matrix = new THREE.Matrix4();
    renderer.partMesh("torso")!.getMatrixAt(0, matrix);
    const position = new THREE.Vector3().setFromMatrixPosition(matrix);
    expect(position.x).toBeCloseTo(3);
    expect(position.z).toBeCloseTo(-12);
    expect(renderer.getGroundContactY("walker")).toBeCloseTo(0);
  });

  it("is deterministic: the same citizens and updates give identical matrices", () => {
    const buildScene = (): {
      renderer: CitizenCrowdRenderer;
      scene: THREE.Scene;
      citizens: ReturnType<typeof citizenAt>[];
    } => {
      const scene = new THREE.Scene();
      const citizens = Array.from({ length: 12 }, (_, i) =>
        citizenAt(`citizen-${i}`, { x: i * 2 - 10, y: 0, z: -12 - (i % 4) })
      );
      const renderer = new CitizenCrowdRenderer(scene, citizens);
      return { renderer, scene, citizens };
    };

    const first = buildScene();
    const second = buildScene();
    const camera = makeCamera();
    // Identical scripted movement and simulated-time schedule.
    const script: ReadonlyArray<{ x: number; simTime: number }> = [
      { x: 0.4, simTime: 0 },
      { x: 0.9, simTime: 1.7 },
      { x: 0.9, simTime: 1.7 },
      { x: 1.3, simTime: 4.2 },
    ];
    for (const step of script) {
      first.citizens.forEach((citizen, i) => {
        citizen.position = { x: step.x + i * 0.1, y: 0, z: citizen.position.z };
      });
      second.citizens.forEach((citizen, i) => {
        citizen.position = { x: step.x + i * 0.1, y: 0, z: citizen.position.z };
      });
      first.renderer.update(camera, "full", { simTime: step.simTime });
      second.renderer.update(camera, "full", { simTime: step.simTime });
    }

    for (const part of CITIZEN_BODY_PARTS) {
      const a = first.renderer.partMesh(part)!;
      const b = second.renderer.partMesh(part)!;
      const ma = new THREE.Matrix4();
      const mb = new THREE.Matrix4();
      for (let slot = 0; slot < a.count; slot++) {
        a.getMatrixAt(slot, ma);
        b.getMatrixAt(slot, mb);
        expect(
          ma.elements.every((value, k) => value === mb.elements[k]),
          `${part} slot ${slot} matches`
        ).toBe(true);
      }
    }
  });

  it("spreads appearances across at least four deterministic archetypes", () => {
    const seen = new Map<string, number>();
    const shirts = new Set<number>();
    for (let i = 0; i < 200; i++) {
      const citizen = {
        id: `person-${i}`,
        identity: { appearanceSeed: i * 31 },
      };
      const archetype = resolveCitizenAppearance(citizen);
      // Same input always resolves to the same archetype (pure function).
      expect(resolveCitizenAppearance(citizen)).toBe(archetype);
      seen.set(archetype.id, (seen.get(archetype.id) ?? 0) + 1);
      shirts.add(archetype.shirtColor);
    }
    expect(seen.size).toBeGreaterThanOrEqual(4);
    // The table itself carries at least four archetypes with distinct
    // colour blocking per silhouette variant.
    expect(CITIZEN_ARCHETYPES.length).toBeGreaterThanOrEqual(4);
    expect(
      new Set(CITIZEN_ARCHETYPES.map((a) => a.shirtColor)).size
    ).toBeGreaterThanOrEqual(4);
    expect(shirts.size).toBeGreaterThanOrEqual(4);
  });
});

describe("citizen body model", () => {
  it("keeps one citizen under the 200-triangle budget", () => {
    expect(countCitizenTriangles()).toBeLessThanOrEqual(200);
  });

  it("gives recognizable human proportions", () => {
    // Adults land in the 1.7–1.9 unit stature band.
    const adultHeights = CITIZEN_ARCHETYPES.filter((a) =>
      a.id.startsWith("adult")
    ).map((a) => CITIZEN_ADULT_HEIGHT * a.heightScale);
    for (const height of adultHeights) {
      expect(height).toBeGreaterThanOrEqual(1.7);
      expect(height).toBeLessThanOrEqual(1.9);
    }
    // Head is roughly a 0.3-unit sphere; torso roughly 0.8 tall.
    const head = getCitizenPartGeometry("head");
    head.computeBoundingSphere();
    expect(head.boundingSphere!.radius * 2).toBeCloseTo(0.3, 5);
    expect(DIM.torsoHeight).toBeCloseTo(0.8);
    // Two legs and two arms exist as distinct instanced parts.
    expect(CITIZEN_BODY_PARTS.filter((p) => p.startsWith("leg"))).toHaveLength(
      2
    );
    expect(CITIZEN_BODY_PARTS.filter((p) => p.startsWith("arm"))).toHaveLength(
      2
    );
  });

  it("colour-blocks parts from the resolved archetype", () => {
    const archetype = resolveArchetype(hashSeed(hashString("probe")));
    expect(getCitizenPartColor("head", archetype)).toBe(archetype.skinColor);
    expect(getCitizenPartColor("torso", archetype)).toBe(archetype.shirtColor);
    expect(getCitizenPartColor("armLeft", archetype)).toBe(
      archetype.shirtColor
    );
    expect(getCitizenPartColor("legRight", archetype)).toBe(
      archetype.pantsColor
    );
  });
});
