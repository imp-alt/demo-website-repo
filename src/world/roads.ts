import * as THREE from "three";
import type { NavGraph } from "../nav/types.js";
import { graphToRoadLayout } from "../nav/roads.js";
import type {
  RoadSegment,
  Intersection,
  Pavement,
  Crossing,
} from "./roads-types.js";
import {
  createAsphaltMaterial,
  createPavementMaterial,
  createIntersectionMaterial,
  createCrossingMaterial,
} from "./roads-materials.js";

/** Y offset to avoid z-fighting with the ground plane. */
const ROAD_Y = 0.01;
const PAVEMENT_Y = 0.02;
const CROSSING_Y = 0.03;

/** Thickness of road meshes (flat boxes). */
const ROAD_THICKNESS = 0.05;
const PAVEMENT_THICKNESS = 0.06;
const CROSSING_THICKNESS = 0.04;

/** Stripe dimensions for crossings. */
const STRIPE_WIDTH = 0.4;
const STRIPE_GAP = 0.3;

/**
 * Builds the road network meshes from the navigation graph and adds them
 * to the scene. Returns the Group containing all road meshes.
 */
export function buildRoadNetwork(
  scene: THREE.Scene,
  navGraph: NavGraph
): THREE.Group {
  const group = new THREE.Group();
  group.name = "road-network";

  const layout = graphToRoadLayout(navGraph);

  const asphaltMat = createAsphaltMaterial();
  const pavementMat = createPavementMaterial();
  const intersectionMat = createIntersectionMaterial();
  const crossingMat = createCrossingMaterial();

  // Build road segments.
  for (const segment of layout.segments) {
    const mesh = createSegmentMesh(segment, asphaltMat);
    group.add(mesh);
  }

  // Build intersections.
  for (const intersection of layout.intersections) {
    const mesh = createIntersectionMesh(intersection, intersectionMat);
    group.add(mesh);
  }

  // Build pavements.
  for (const pavement of layout.pavements) {
    const mesh = createPavementMesh(pavement, pavementMat);
    group.add(mesh);
  }

  // Build crossings.
  for (const crossing of layout.crossings) {
    const meshes = createCrossingMeshes(crossing, crossingMat);
    for (const mesh of meshes) {
      group.add(mesh);
    }
  }

  scene.add(group);
  return group;
}

/** Creates a flat box mesh for a road segment oriented along the edge direction. */
function createSegmentMesh(
  segment: RoadSegment,
  material: THREE.Material
): THREE.Mesh {
  const { fromPosition, toPosition, width } = segment;

  const dx = toPosition.x - fromPosition.x;
  const dz = toPosition.z - fromPosition.z;
  const length = Math.sqrt(dx * dx + dz * dz);

  if (length < 0.001) {
    // Degenerate segment (zero length) — skip.
    const dummy = new THREE.Mesh(
      new THREE.BoxGeometry(0.01, ROAD_THICKNESS, 0.01),
      material
    );
    dummy.position.set(fromPosition.x, ROAD_Y, fromPosition.z);
    return dummy;
  }

  const geometry = new THREE.BoxGeometry(width, ROAD_THICKNESS, length);
  const mesh = new THREE.Mesh(geometry, material);

  // Position at midpoint.
  const midX = (fromPosition.x + toPosition.x) / 2;
  const midZ = (fromPosition.z + toPosition.z) / 2;
  mesh.position.set(midX, ROAD_Y, midZ);

  // Rotate to align with edge direction.
  const angle = Math.atan2(dx, dz);
  mesh.rotation.y = angle;

  mesh.receiveShadow = true;
  return mesh;
}

/** Creates a flat box mesh for an intersection. */
function createIntersectionMesh(
  intersection: Intersection,
  material: THREE.Material
): THREE.Mesh {
  const { position, width } = intersection;
  const geometry = new THREE.BoxGeometry(width, ROAD_THICKNESS, width);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(position.x, ROAD_Y, position.z);
  mesh.receiveShadow = true;
  return mesh;
}

/** Creates a flat box mesh for a pavement (sidewalk) offset to the side. */
function createPavementMesh(
  pavement: Pavement,
  material: THREE.Material
): THREE.Mesh {
  const { fromPosition, toPosition, width } = pavement;

  const dx = toPosition.x - fromPosition.x;
  const dz = toPosition.z - fromPosition.z;
  const length = Math.sqrt(dx * dx + dz * dz);

  if (length < 0.001) {
    const dummy = new THREE.Mesh(
      new THREE.BoxGeometry(0.01, PAVEMENT_THICKNESS, 0.01),
      material
    );
    dummy.position.set(fromPosition.x, PAVEMENT_Y, fromPosition.z);
    return dummy;
  }

  const geometry = new THREE.BoxGeometry(width, PAVEMENT_THICKNESS, length);
  const mesh = new THREE.Mesh(geometry, material);

  const midX = (fromPosition.x + toPosition.x) / 2;
  const midZ = (fromPosition.z + toPosition.z) / 2;
  mesh.position.set(midX, PAVEMENT_Y, midZ);

  const angle = Math.atan2(dx, dz);
  mesh.rotation.y = angle;

  mesh.receiveShadow = true;
  return mesh;
}

/** Creates stripe meshes for a pedestrian crossing. */
function createCrossingMeshes(
  crossing: Crossing,
  material: THREE.Material
): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = [];
  const { position, direction, stripeCount, width } = crossing;

  const totalStripeWidth =
    stripeCount * STRIPE_WIDTH + (stripeCount - 1) * STRIPE_GAP;
  const startOffset = -totalStripeWidth / 2 + STRIPE_WIDTH / 2;

  for (let i = 0; i < stripeCount; i++) {
    const offset = startOffset + i * (STRIPE_WIDTH + STRIPE_GAP);

    let geometry: THREE.BoxGeometry;
    if (direction === "x") {
      // Stripes run along Z, spaced along X.
      geometry = new THREE.BoxGeometry(STRIPE_WIDTH, CROSSING_THICKNESS, width);
    } else {
      // Stripes run along X, spaced along Z.
      geometry = new THREE.BoxGeometry(width, CROSSING_THICKNESS, STRIPE_WIDTH);
    }

    const mesh = new THREE.Mesh(geometry, material);

    if (direction === "x") {
      mesh.position.set(position.x + offset, CROSSING_Y, position.z);
    } else {
      mesh.position.set(position.x, CROSSING_Y, position.z + offset);
    }

    mesh.receiveShadow = true;
    meshes.push(mesh);
  }

  return meshes;
}
