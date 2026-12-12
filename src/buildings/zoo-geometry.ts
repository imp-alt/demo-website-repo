import * as THREE from "three";
import type { Zoo } from "./zoo-types.js";
import {
  buildingMaterial,
  roofMaterial,
  trunkMaterial,
  signMaterial,
  vegetationMaterial,
  windowMaterial,
} from "../render/materials.js";

/** Thickness of the grass lawn pad under the grounds. */
export const PAD_THICKNESS = 0.12;

/** Grounds half-extents where the fence stands, inset from the footprint. */
const FENCE_HALF_X = 6.6;
const FENCE_HALF_Z = 4.1;

/** Half-gap of the south gate opening in the fence line. */
const GATE_HALF_GAP = 1.5;

/** Shared fence-post geometry: one upload for every post. */
const POST_GEOMETRY = new THREE.BoxGeometry(0.14, 1.1, 0.14);

/**
 * Creates the low-poly zoo mesh for a Zoo entity.
 *
 * The landmark reads as an animal grounds at street level:
 * - A grass lawn pad filling the footprint.
 * - A perimeter fence of wood posts and pale rails, broken by a tall
 *   arched entrance gate with a warm sign plate on the south face.
 * - A paved walkway leading from the gate into the grounds.
 * - Shelter huts with pyramid roofs, a pond disc, and corner trees.
 *
 * Coordinates are group-local with the footprint centre at the origin and
 * the ground at y = 0; the group is positioned at `zoo.position`. Repeated
 * sub-parts share module-level geometries, following
 * `src/render/geometry-conventions.ts`.
 *
 * @param zoo - The Zoo entity to generate a mesh for.
 * @returns A THREE.Group containing the zoo geometry.
 */
export function createZooMesh(zoo: Zoo): THREE.Group {
  const group = new THREE.Group();
  group.name = `zoo-${zoo.id}`;

  // Grass lawn pad.
  const lawn = new THREE.Mesh(
    new THREE.BoxGeometry(
      zoo.dimensions.width,
      PAD_THICKNESS,
      zoo.dimensions.depth
    ),
    vegetationMaterial
  );
  lawn.name = "zoo-lawn";
  lawn.position.set(0, PAD_THICKNESS / 2, 0);
  lawn.receiveShadow = true;
  group.add(lawn);

  group.add(createFence());
  group.add(createGate());

  // Paved walkway from the gate toward the middle of the grounds.
  const walkway = new THREE.Mesh(
    new THREE.BoxGeometry(2.2, 0.06, FENCE_HALF_Z + 0.7),
    buildingMaterial
  );
  walkway.name = "zoo-walkway";
  walkway.position.set(
    0,
    PAD_THICKNESS + 0.03,
    FENCE_HALF_Z - (FENCE_HALF_Z + 0.7) / 2
  );
  walkway.receiveShadow = true;
  group.add(walkway);

  // Shelter huts, pond, and corner trees at fixed spots inside the fence.
  const hutSpots: readonly [number, number][] = [
    [-4.6, -2.2],
    [4.5, -2.0],
    [4.3, 2.3],
  ];
  for (let i = 0; i < hutSpots.length; i++) {
    const [x, z] = hutSpots[i];
    const hut = createZooHut(`zoo-hut-${i}`);
    hut.position.set(x, PAD_THICKNESS, z);
    group.add(hut);
  }

  const pond = new THREE.Mesh(
    new THREE.CylinderGeometry(1.5, 1.5, 0.08, 12),
    windowMaterial
  );
  pond.name = "zoo-pond";
  pond.position.set(-4.4, PAD_THICKNESS + 0.04, 2.4);
  group.add(pond);

  const treeSpots: readonly [number, number][] = [
    [-5.5, -0.3],
    [5.5, 0.8],
  ];
  for (let i = 0; i < treeSpots.length; i++) {
    const [x, z] = treeSpots[i];
    const tree = createZooTree(`zoo-tree-fixed-${i}`);
    tree.position.set(x, PAD_THICKNESS, z);
    group.add(tree);
  }

  group.position.set(zoo.position.x, zoo.position.y, zoo.position.z);
  return group;
}

/**
 * Builds one fence run along an axis-aligned segment: evenly spaced wood
 * posts with two pale rails between them. Posts sharing a corner would be
 * duplicated by adjacent runs, so callers pass half-open spans.
 */
function createFence(): THREE.Group {
  const fence = new THREE.Group();
  fence.name = "zoo-fence";

  let postIndex = 0;
  let railIndex = 0;

  const addPost = (x: number, z: number): void => {
    const post = new THREE.Mesh(POST_GEOMETRY, trunkMaterial);
    post.name = `zoo-fence-post-${postIndex++}`;
    post.position.set(x, PAD_THICKNESS + 0.55, z);
    post.castShadow = true;
    fence.add(post);
  };

  const addRail = (
    cx: number,
    cz: number,
    length: number,
    alongX: boolean,
    y: number
  ): void => {
    const geometry = alongX
      ? new THREE.BoxGeometry(length, 0.08, 0.08)
      : new THREE.BoxGeometry(0.08, 0.08, length);
    const rail = new THREE.Mesh(geometry, buildingMaterial);
    rail.name = `zoo-fence-rail-${railIndex++}`;
    rail.position.set(cx, y, cz);
    fence.add(rail);
  };

  // North and south runs across X; the south run breaks at the gate gap.
  const xSpan = 2 * FENCE_HALF_X;
  const xPosts = 9;
  for (const zSide of [1, -1] as const) {
    const z = zSide * FENCE_HALF_Z;
    for (let i = 0; i < xPosts; i++) {
      const x = -FENCE_HALF_X + (i * xSpan) / (xPosts - 1);
      if (zSide === 1 && Math.abs(x) < GATE_HALF_GAP) {
        continue;
      }
      addPost(x, z);
    }
    if (zSide === 1) {
      const segmentLength = FENCE_HALF_X - GATE_HALF_GAP;
      for (const side of [1, -1] as const) {
        const centerX = (side * (GATE_HALF_GAP + FENCE_HALF_X)) / 2;
        for (const y of [0.55, 0.95]) {
          addRail(centerX, z, segmentLength, true, PAD_THICKNESS + y);
        }
      }
    } else {
      for (const y of [0.55, 0.95]) {
        addRail(0, z, xSpan, true, PAD_THICKNESS + y);
      }
    }
  }

  // East and west runs down Z, excluding the corner posts above.
  const innerPosts = 4;
  for (const xSide of [1, -1] as const) {
    const x = xSide * FENCE_HALF_X;
    for (let j = 1; j <= innerPosts; j++) {
      const z = -FENCE_HALF_Z + (j * 2 * FENCE_HALF_Z) / (innerPosts + 1);
      addPost(x, z);
    }
    for (const y of [0.55, 0.95]) {
      addRail(x, 0, 2 * FENCE_HALF_Z, false, PAD_THICKNESS + y);
    }
  }

  return fence;
}

/**
 * Builds the entrance gate: two tall wood posts under a terracotta arch
 * lintel with a warm sign plate facing the street. Origin at the footprint
 * centre.
 */
function createGate(): THREE.Group {
  const gate = new THREE.Group();
  gate.name = "zoo-gate";

  const postGeometry = new THREE.BoxGeometry(0.26, 2.3, 0.26);
  for (const side of [1, -1] as const) {
    const post = new THREE.Mesh(postGeometry, trunkMaterial);
    post.name = `zoo-gate-post-${side === 1 ? "east" : "west"}`;
    post.position.set(side * GATE_HALF_GAP, PAD_THICKNESS + 1.15, FENCE_HALF_Z);
    post.castShadow = true;
    gate.add(post);
  }

  const lintel = new THREE.Mesh(
    new THREE.BoxGeometry(2 * GATE_HALF_GAP + 0.8, 0.55, 0.35),
    roofMaterial
  );
  lintel.name = "zoo-gate-lintel";
  lintel.position.set(0, PAD_THICKNESS + 2.55, FENCE_HALF_Z);
  lintel.castShadow = true;
  gate.add(lintel);

  const sign = new THREE.Mesh(
    new THREE.BoxGeometry(2.0, 0.5, 0.1),
    signMaterial
  );
  sign.name = "zoo-gate-sign";
  sign.position.set(0, PAD_THICKNESS + 1.95, FENCE_HALF_Z + 0.22);
  gate.add(sign);

  return gate;
}

/**
 * Builds one shelter hut: a cream cabinet under a terracotta pyramid roof.
 * Exposed so seeded variation can scatter extra huts. Origin at the base.
 *
 * @param name - Object name used to find the hut during variation.
 * @returns A THREE.Group named `name`.
 */
export function createZooHut(name: string): THREE.Group {
  const hut = new THREE.Group();
  hut.name = name;

  const body = new THREE.Mesh(
    new THREE.BoxGeometry(2.0, 1.5, 1.8),
    buildingMaterial
  );
  body.name = `${name}-body`;
  body.position.set(0, 0.75, 0);
  body.castShadow = true;
  body.receiveShadow = true;
  hut.add(body);

  const roof = new THREE.Mesh(
    new THREE.ConeGeometry(1.7, 0.9, 4),
    roofMaterial
  );
  roof.name = `${name}-roof`;
  roof.position.set(0, 1.95, 0);
  roof.rotation.y = Math.PI / 4;
  roof.castShadow = true;
  hut.add(roof);

  return hut;
}

/**
 * Builds one low-poly tree: a wood trunk under a foliage cone. Exposed so
 * seeded variation can scatter extra trees. Origin at the base.
 *
 * @param name - Object name used to find the tree during variation.
 * @returns A THREE.Group named `name`.
 */
export function createZooTree(name: string): THREE.Group {
  const tree = new THREE.Group();
  tree.name = name;

  const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.12, 0.16, 0.9, 6),
    trunkMaterial
  );
  trunk.name = `${name}-trunk`;
  trunk.position.set(0, 0.45, 0);
  trunk.castShadow = true;
  tree.add(trunk);

  const crown = new THREE.Mesh(
    new THREE.ConeGeometry(0.95, 1.9, 7),
    vegetationMaterial
  );
  crown.name = `${name}-crown`;
  crown.position.set(0, 1.85, 0);
  crown.castShadow = true;
  tree.add(crown);

  return tree;
}
