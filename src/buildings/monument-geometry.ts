import * as THREE from "three";
import type { Monument } from "./monument-types.js";
import {
  buildingMaterial,
  roofMaterial,
  trunkMaterial,
  signMaterial,
} from "../render/materials.js";

/** Height of the shared stepped base above the plaza pad's top surface. */
export const BASE_TOP = 1.0;

/** Thickness of the plaza paving pad. */
export const PAD_THICKNESS = 0.16;

/** Cross-section of one entrance gate post. */
const GATE_POST_WIDTH = 0.28;
/** Distance of the gate post line in from the south plaza edge. */
const GATE_INSET = 0.8;
/** Half-span between the two gate posts along X. */
const GATE_HALF_SPAN = 1.6;

/**
 * Creates the low-poly monument mesh for a Monument entity.
 *
 * Every design reads as a public square: a paved plaza pad, a two-step
 * stone base, and an entrance gate marking the south face. The seeded
 * design selects the silhouette rising from the base —
 *
 * - `obelisk`: a tapered four-sided shaft crowned with a gilded tip.
 * - `column`: a classical column carrying a small figure.
 * - `statue`: a robed figure on a tall pedestal with a raised arm.
 * - `monolith`: a single leaning stone slab over a low altar.
 *
 * Coordinates are group-local with the plaza centre at the origin and the
 * ground at y = 0; the group is positioned at `monument.position`. Repeated
 * sub-parts share one geometry instance, following
 * `src/render/geometry-conventions.ts`.
 *
 * @param monument - The Monument entity to generate a mesh for.
 * @returns A THREE.Group containing the monument geometry.
 */
export function createMonumentMesh(monument: Monument): THREE.Group {
  const group = new THREE.Group();
  group.name = `monument-${monument.id}`;

  const { width, depth, height } = monument.dimensions;

  // Paved plaza pad: the gathering surface every design stands on.
  const pad = new THREE.Mesh(
    new THREE.BoxGeometry(width, PAD_THICKNESS, depth),
    buildingMaterial
  );
  pad.name = "monument-plaza";
  pad.position.set(0, PAD_THICKNESS / 2, 0);
  pad.receiveShadow = true;
  group.add(pad);

  // Two-step base under the design.
  const lowerStep = new THREE.Mesh(
    new THREE.BoxGeometry(4.8, 0.44, 4.8),
    trunkMaterial
  );
  lowerStep.name = "monument-base-lower";
  lowerStep.position.set(0, PAD_THICKNESS + 0.22, 0);
  lowerStep.castShadow = true;
  lowerStep.receiveShadow = true;
  group.add(lowerStep);

  const upperStep = new THREE.Mesh(
    new THREE.BoxGeometry(3.8, BASE_TOP - PAD_THICKNESS - 0.44, 3.8),
    buildingMaterial
  );
  upperStep.name = "monument-base-upper";
  upperStep.position.set(
    0,
    PAD_THICKNESS + 0.44 + (BASE_TOP - PAD_THICKNESS - 0.44) / 2,
    0
  );
  upperStep.castShadow = true;
  upperStep.receiveShadow = true;
  group.add(upperStep);

  // Entrance gate marking the south face, aligned with the entry point.
  group.add(createGate(depth));

  // The seeded silhouette rises from the base top.
  const designGroup = new THREE.Group();
  designGroup.name = "monument-design";
  const designHeight = Math.max(1, height - BASE_TOP);
  switch (monument.design) {
    case "obelisk":
      buildObelisk(designGroup, designHeight);
      break;
    case "column":
      buildColumn(designGroup, designHeight);
      break;
    case "statue":
      buildStatue(designGroup, designHeight);
      break;
    case "monolith":
      buildMonolith(designGroup, designHeight);
      break;
  }
  group.add(designGroup);

  group.position.set(
    monument.position.x,
    monument.position.y,
    monument.position.z
  );
  return group;
}

/**
 * Builds the entrance gate: two wood posts under a terracotta lintel with a
 * warm sign plate facing the street. Origin at the plaza centre.
 */
function createGate(depth: number): THREE.Group {
  const gate = new THREE.Group();
  gate.name = "monument-gate";

  const postZ = depth / 2 - GATE_INSET;
  const postGeometry = new THREE.BoxGeometry(
    GATE_POST_WIDTH,
    1.7,
    GATE_POST_WIDTH
  );
  for (const side of [1, -1] as const) {
    const post = new THREE.Mesh(postGeometry, trunkMaterial);
    post.name = `monument-gate-post-${side === 1 ? "east" : "west"}`;
    post.position.set(side * GATE_HALF_SPAN, PAD_THICKNESS + 0.85, postZ);
    post.castShadow = true;
    gate.add(post);
  }

  const lintel = new THREE.Mesh(
    new THREE.BoxGeometry(2 * GATE_HALF_SPAN + 0.5, 0.3, 0.34),
    roofMaterial
  );
  lintel.name = "monument-gate-lintel";
  lintel.position.set(0, PAD_THICKNESS + 1.85, postZ);
  lintel.castShadow = true;
  gate.add(lintel);

  const sign = new THREE.Mesh(
    new THREE.BoxGeometry(1.6, 0.45, 0.08),
    signMaterial
  );
  sign.name = "monument-gate-sign";
  sign.position.set(0, PAD_THICKNESS + 1.45, postZ + 0.2);
  gate.add(sign);

  return gate;
}

/** Obelisk: tapered four-sided shaft with a gilded pyramidion. */
function buildObelisk(group: THREE.Group, designHeight: number): void {
  const shaftHeight = designHeight * 0.84;
  const shaft = new THREE.Mesh(
    new THREE.CylinderGeometry(0.5, 0.95, shaftHeight, 4),
    buildingMaterial
  );
  shaft.name = "monument-shaft";
  shaft.position.set(0, BASE_TOP + shaftHeight / 2, 0);
  shaft.rotation.y = Math.PI / 4;
  shaft.castShadow = true;
  group.add(shaft);

  const tipHeight = designHeight - shaftHeight;
  const tip = new THREE.Mesh(
    new THREE.ConeGeometry(0.62, tipHeight, 4),
    signMaterial
  );
  tip.name = "monument-tip";
  tip.position.set(0, BASE_TOP + shaftHeight + tipHeight / 2, 0);
  tip.rotation.y = Math.PI / 4;
  tip.castShadow = true;
  group.add(tip);
}

/** Column: stacked pedestal, fluted shaft, capital, and a small figure. */
function buildColumn(group: THREE.Group, designHeight: number): void {
  const pedestalHeight = designHeight * 0.1;
  const shaftHeight = designHeight * 0.56;
  const capitalHeight = designHeight * 0.07;
  const figureHeight =
    designHeight - pedestalHeight - shaftHeight - capitalHeight;

  let y = BASE_TOP;

  const pedestal = new THREE.Mesh(
    new THREE.CylinderGeometry(1.15, 1.35, pedestalHeight, 10),
    trunkMaterial
  );
  pedestal.name = "monument-pedestal";
  pedestal.position.set(0, y + pedestalHeight / 2, 0);
  pedestal.castShadow = true;
  group.add(pedestal);
  y += pedestalHeight;

  const shaft = new THREE.Mesh(
    new THREE.CylinderGeometry(0.55, 0.7, shaftHeight, 10),
    buildingMaterial
  );
  shaft.name = "monument-shaft";
  shaft.position.set(0, y + shaftHeight / 2, 0);
  shaft.castShadow = true;
  group.add(shaft);
  y += shaftHeight;

  const capital = new THREE.Mesh(
    new THREE.BoxGeometry(1.7, capitalHeight, 1.7),
    trunkMaterial
  );
  capital.name = "monument-capital";
  capital.position.set(0, y + capitalHeight / 2, 0);
  capital.castShadow = true;
  group.add(capital);
  y += capitalHeight;

  // The figure on top: a robed cone carrying a sphere head.
  const robe = new THREE.Mesh(
    new THREE.ConeGeometry(0.5, figureHeight * 0.75, 8),
    trunkMaterial
  );
  robe.name = "monument-figure-robe";
  robe.position.set(0, y + (figureHeight * 0.75) / 2, 0);
  robe.castShadow = true;
  group.add(robe);

  const head = new THREE.Mesh(
    new THREE.SphereGeometry(figureHeight * 0.16, 8, 6),
    buildingMaterial
  );
  head.name = "monument-figure-head";
  head.position.set(0, y + figureHeight * 0.82, 0);
  head.castShadow = true;
  group.add(head);
}

/** Statue: a robed figure with a raised arm on a tall pedestal. */
function buildStatue(group: THREE.Group, designHeight: number): void {
  const pedestalHeight = designHeight * 0.4;
  const bodyHeight = designHeight - pedestalHeight;

  const pedestal = new THREE.Mesh(
    new THREE.BoxGeometry(2.1, pedestalHeight, 2.1),
    buildingMaterial
  );
  pedestal.name = "monument-pedestal";
  pedestal.position.set(0, BASE_TOP + pedestalHeight / 2, 0);
  pedestal.castShadow = true;
  group.add(pedestal);

  const y = BASE_TOP + pedestalHeight;

  const robe = new THREE.Mesh(
    new THREE.ConeGeometry(0.95, bodyHeight * 0.72, 8),
    trunkMaterial
  );
  robe.name = "monument-robe";
  robe.position.set(0, y + (bodyHeight * 0.72) / 2, 0);
  robe.castShadow = true;
  group.add(robe);

  const head = new THREE.Mesh(
    new THREE.SphereGeometry(bodyHeight * 0.13, 8, 6),
    buildingMaterial
  );
  head.name = "monument-head";
  head.position.set(0, y + bodyHeight * 0.78, 0);
  head.castShadow = true;
  group.add(head);

  // Raised arm: a slim box angled up from the shoulder.
  const arm = new THREE.Mesh(
    new THREE.BoxGeometry(0.18, bodyHeight * 0.42, 0.18),
    trunkMaterial
  );
  arm.name = "monument-arm";
  arm.position.set(0.55, y + bodyHeight * 0.62, 0);
  arm.rotation.z = -0.5;
  arm.castShadow = true;
  group.add(arm);
}

/** Monolith: one leaning stone slab behind a low altar block. */
function buildMonolith(group: THREE.Group, designHeight: number): void {
  const slabHeight = designHeight * 0.92;
  const slab = new THREE.Mesh(
    new THREE.BoxGeometry(2.4, slabHeight, 0.55),
    trunkMaterial
  );
  slab.name = "monument-slab";
  slab.position.set(0, BASE_TOP + (slabHeight / 2) * Math.cos(0.09), -0.3);
  slab.rotation.z = 0.09;
  slab.castShadow = true;
  group.add(slab);

  const altar = new THREE.Mesh(
    new THREE.BoxGeometry(1.5, designHeight * 0.14, 1.1),
    buildingMaterial
  );
  altar.name = "monument-altar";
  altar.position.set(0, BASE_TOP + (designHeight * 0.14) / 2, 1.2);
  altar.castShadow = true;
  altar.receiveShadow = true;
  group.add(altar);
}
