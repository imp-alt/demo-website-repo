import * as THREE from "three";
import type { NavGraph } from "../nav/types.js";
import { graphToRoadLayout } from "../nav/roads.js";
import type { Position } from "../core/types/index.js";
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

/** Terrain elevation sampler every road surface is grounded against. */
export type HeightSampler = (x: number, z: number) => number;

/** Clearance above the sampled ground per corridor class. Corridors overlap
 * near junctions and crossings; the layered lifts keep the overlap ordered
 * so coincident surfaces never fight the depth buffer. */
const ROAD_LIFT = 0.02;
const PAVEMENT_LIFT = 0.03;
const INTERSECTION_LIFT = 0.04;
const CROSSING_LIFT = 0.06;

/** Longest one subdivision row along a corridor. Rows fine enough to track
 * relief let the surface tilt with the terrain gradient instead of cutting
 * a straight chord over slopes. */
const RIBBON_ROW_LENGTH = 2;

/** Cross-width subdivisions of a corridor ribbon: three vertex columns let
 * the surface bend across the carriageway instead of staying ruled. */
const RIBBON_COLS = 2;

/** How far the bridge deck skirt hangs below the driving surface, so a span
 * reads as a slab over the water instead of paper. */
const BRIDGE_SKIRT_DEPTH = 0.5;

/** Size of the placeholder mesh a degenerate (zero-length) element gets. */
const DEGENERATE_SIZE = 0.02;

/** Stripe dimensions for crossings. */
const STRIPE_WIDTH = 0.4;
const STRIPE_GAP = 0.3;

/**
 * Builds the road network meshes from the navigation graph and adds them to
 * the scene, conformed to the terrain: every corridor is a subdivided ribbon
 * whose vertices read {@link heightAt} along the length and across the width,
 * so surfaces tilt with the local gradient and transitions stay smooth.
 * Bridge-kind spans are the exception — their decks hold the straight chord
 * between the two bank elevations instead of dipping into the riverbed.
 * Deterministic: the geometry is a pure function of the inputs.
 */
export function buildRoadNetwork(
  scene: THREE.Scene,
  navGraph: NavGraph,
  heightAt: HeightSampler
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
    group.add(createSegmentMesh(segment, asphaltMat, heightAt));
  }

  // Build intersections.
  for (const intersection of layout.intersections) {
    group.add(createIntersectionMesh(intersection, intersectionMat, heightAt));
  }

  // Build pavements.
  for (const pavement of layout.pavements) {
    group.add(createPavementMesh(pavement, pavementMat, heightAt));
  }

  // Build crossings.
  for (const crossing of layout.crossings) {
    const meshes = createCrossingMeshes(crossing, crossingMat, heightAt);
    for (const mesh of meshes) {
      group.add(mesh);
    }
  }

  scene.add(group);
  return group;
}

/** A terrain-following corridor ribbon, or — for bridge spans — a deck whose
 * vertices hold the straight chord between the two bank elevations. */
function createSegmentMesh(
  segment: RoadSegment,
  material: THREE.Material,
  heightAt: HeightSampler
): THREE.Mesh {
  const { fromPosition, toPosition, width } = segment;
  const dx = toPosition.x - fromPosition.x;
  const dz = toPosition.z - fromPosition.z;
  const length = Math.sqrt(dx * dx + dz * dz);

  if (length < 0.001) {
    return degenerateMarker(
      fromPosition,
      ROAD_LIFT,
      material,
      heightAt,
      segment.id
    );
  }

  if (segment.kind === "bridge") {
    // Bank nodes sit on dry land, so the chord between the two bank
    // elevations clears the carved channel; sampling the bed underneath
    // would sink the deck into the river.
    const fromY = Number.isFinite(fromPosition.y)
      ? fromPosition.y
      : heightAt(fromPosition.x, fromPosition.z);
    const toY = Number.isFinite(toPosition.y)
      ? toPosition.y
      : heightAt(toPosition.x, toPosition.z);
    const mesh = new THREE.Mesh(
      bridgeDeckGeometry(
        fromPosition,
        toPosition,
        width,
        fromY,
        toY,
        ROAD_LIFT,
        BRIDGE_SKIRT_DEPTH
      ),
      material
    );
    mesh.name = `segment-${segment.id}`;
    mesh.receiveShadow = true;
    return mesh;
  }

  const mesh = new THREE.Mesh(
    ribbonGeometry(fromPosition, toPosition, width, ROAD_LIFT, heightAt),
    material
  );
  mesh.name = `segment-${segment.id}`;
  mesh.receiveShadow = true;
  return mesh;
}

/** Conforming square patch filling an intersection, sampled like corridors
 * so junctions stay connected under terrain relief. */
function createIntersectionMesh(
  intersection: Intersection,
  material: THREE.Material,
  heightAt: HeightSampler
): THREE.Mesh {
  const { position, width } = intersection;
  const mesh = new THREE.Mesh(
    patchGeometry(position, width, INTERSECTION_LIFT, heightAt),
    material
  );
  mesh.name = `intersection-${intersection.id}`;
  mesh.receiveShadow = true;
  return mesh;
}

/** Conforming sidewalk ribbon running alongside a roadway. */
function createPavementMesh(
  pavement: Pavement,
  material: THREE.Material,
  heightAt: HeightSampler
): THREE.Mesh {
  const { fromPosition, toPosition, width } = pavement;
  const dx = toPosition.x - fromPosition.x;
  const dz = toPosition.z - fromPosition.z;
  const length = Math.sqrt(dx * dx + dz * dz);

  if (length < 0.001) {
    return degenerateMarker(
      fromPosition,
      PAVEMENT_LIFT,
      material,
      heightAt,
      pavement.id
    );
  }

  const mesh = new THREE.Mesh(
    ribbonGeometry(fromPosition, toPosition, width, PAVEMENT_LIFT, heightAt),
    material
  );
  mesh.name = `pavement-${pavement.id}`;
  mesh.receiveShadow = true;
  return mesh;
}

/** Stripes for one pedestrian crossing, each a conforming ribbon resting
 * above the roadway it crosses. */
function createCrossingMeshes(
  crossing: Crossing,
  material: THREE.Material,
  heightAt: HeightSampler
): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = [];
  const { position, direction, stripeCount, width } = crossing;

  const totalStripeWidth =
    stripeCount * STRIPE_WIDTH + (stripeCount - 1) * STRIPE_GAP;
  const startOffset = -totalStripeWidth / 2 + STRIPE_WIDTH / 2;

  for (let i = 0; i < stripeCount; i++) {
    const offset = startOffset + i * (STRIPE_WIDTH + STRIPE_GAP);

    // Stripes run across the walking direction and are spaced along it.
    const from: Position =
      direction === "x"
        ? { x: position.x + offset, y: 0, z: position.z - width / 2 }
        : { x: position.x - width / 2, y: 0, z: position.z + offset };
    const to: Position =
      direction === "x"
        ? { x: position.x + offset, y: 0, z: position.z + width / 2 }
        : { x: position.x + width / 2, y: 0, z: position.z + offset };

    const mesh = new THREE.Mesh(
      ribbonGeometry(
        from,
        to,
        STRIPE_WIDTH,
        CROSSING_LIFT,
        heightAt,
        1 // One centre column is plenty across a 0.4-unit stripe.
      ),
      material
    );
    mesh.name = `crossing-${crossing.id}-${i}`;
    mesh.receiveShadow = true;
    meshes.push(mesh);
  }

  return meshes;
}

/** Tiny marker box standing in for a zero-length corridor at the sampled
 * ground, keeping the old flat-box behaviour for degenerate input. */
function degenerateMarker(
  at: Position,
  lift: number,
  material: THREE.Material,
  heightAt: HeightSampler,
  id: string
): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(DEGENERATE_SIZE, DEGENERATE_SIZE, DEGENERATE_SIZE),
    material
  );
  mesh.position.set(at.x, heightAt(at.x, at.z) + lift, at.z);
  mesh.name = `road-marker-${id}`;
  mesh.receiveShadow = true;
  return mesh;
}

/** Unit perpendicular axis for a corridor direction chosen so the ribbon's
 * triangle winding produces upward-pointing normals (u × t = +Y). */
function perpendicular(tx: number, tz: number): { ux: number; uz: number } {
  return { ux: -tz, uz: tx };
}

/** Row count for a corridor length: fine enough to track relief. */
function rowCountFor(length: number): number {
  return Math.max(1, Math.ceil(length / RIBBON_ROW_LENGTH));
}

/** Appends one grid cell strip of indices with upward-normal winding. */
function pushCell(
  indices: number[],
  v00: number,
  v01: number,
  v11: number,
  v10: number
): void {
  indices.push(v00, v01, v11, v00, v11, v10);
}

/**
 * Indexed ribbon geometry along `from`→`to`, `cols` subdivisions across the
 * width, every vertex lifted `lift` above the terrain sample beneath it.
 */
function ribbonGeometry(
  from: Position,
  to: Position,
  width: number,
  lift: number,
  heightAt: HeightSampler,
  cols = RIBBON_COLS
): THREE.BufferGeometry {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const length = Math.sqrt(dx * dx + dz * dz);
  const { ux, uz } = perpendicular(dx / length, dz / length);
  const rows = rowCountFor(length);

  const positions: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= rows; i++) {
    const t = i / rows;
    const baseX = from.x + dx * t;
    const baseZ = from.z + dz * t;
    for (let j = 0; j <= cols; j++) {
      const lateral = (j / cols - 0.5) * width;
      const x = baseX + ux * lateral;
      const z = baseZ + uz * lateral;
      positions.push(x, heightAt(x, z) + lift, z);
    }
  }

  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      const v00 = i * (cols + 1) + j;
      const v01 = v00 + 1;
      const v11 = v00 + (cols + 1) + 1;
      const v10 = v00 + (cols + 1);
      pushCell(indices, v00, v01, v11, v10);
    }
  }

  return finishGeometry(positions, indices);
}

/**
 * Bridge deck spanning `from`→`to` at the interpolated bank elevations plus
 * `lift`, with side skirts hanging `depth` below the driving surface so the
 * span reads as a slab over the water. The deck never reads the terrain, so
 * it holds its grade across the carved channel instead of sinking into it.
 */
function bridgeDeckGeometry(
  from: Position,
  to: Position,
  width: number,
  fromY: number,
  toY: number,
  lift: number,
  depth: number
): THREE.BufferGeometry {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const length = Math.sqrt(dx * dx + dz * dz);
  const { ux, uz } = perpendicular(dx / length, dz / length);
  const rows = rowCountFor(length);
  const half = width / 2;

  const positions: number[] = [];
  const indices: number[] = [];
  const deckY = (t: number): number => fromY + (toY - fromY) * t + lift;

  // Deck surface: rows advance along the chord, laterally flat.
  for (let i = 0; i <= rows; i++) {
    const t = i / rows;
    const baseX = from.x + dx * t;
    const baseZ = from.z + dz * t;
    const y = deckY(t);
    positions.push(baseX - ux * half, y, baseZ - uz * half);
    positions.push(baseX, y, baseZ);
    positions.push(baseX + ux * half, y, baseZ + uz * half);
  }
  for (let i = 0; i < rows; i++) {
    const stride = 3;
    const v00 = i * stride;
    const v01 = v00 + 1;
    const v11 = v00 + stride + 1;
    const v10 = v00 + stride;
    pushCell(indices, v00, v01, v11, v10);
    const w00 = v00 + 1;
    const w01 = v00 + 2;
    const w11 = v00 + stride + 2;
    const w10 = v00 + stride + 1;
    pushCell(indices, w00, w01, w11, w10);
  }

  // Side skirts: independent vertices per side keep the shading crisp where
  // the deck face meets the vertical drop. Right side (+perpendicular) winds
  // for an outward normal, left side mirrors the winding.
  const skirtTopBase = positions.length / 3;
  for (let i = 0; i <= rows; i++) {
    const t = i / rows;
    const baseX = from.x + dx * t;
    const baseZ = from.z + dz * t;
    const y = deckY(t);
    positions.push(baseX + ux * half, y, baseZ + uz * half);
    positions.push(baseX + ux * half, y - depth, baseZ + uz * half);
    positions.push(baseX - ux * half, y, baseZ - uz * half);
    positions.push(baseX - ux * half, y - depth, baseZ - uz * half);
  }
  for (let i = 0; i < rows; i++) {
    const rightTop = skirtTopBase + i * 4;
    const nextRightTop = rightTop + 4;
    // Right skirt faces +perpendicular.
    indices.push(rightTop, rightTop + 1, nextRightTop + 1);
    indices.push(rightTop, nextRightTop + 1, nextRightTop);
    const leftTop = rightTop + 2;
    const nextLeftTop = leftTop + 4;
    // Left skirt faces −perpendicular.
    indices.push(leftTop, nextLeftTop + 1, leftTop + 1);
    indices.push(leftTop, nextLeftTop, nextLeftTop + 1);
  }

  return finishGeometry(positions, indices);
}

/** Conforming square patch covering `width` × `width` around `position`. */
function patchGeometry(
  position: Position,
  width: number,
  lift: number,
  heightAt: HeightSampler
): THREE.BufferGeometry {
  const cells = Math.max(2, Math.ceil(width / RIBBON_ROW_LENGTH));
  const positions: number[] = [];
  const indices: number[] = [];
  const half = width / 2;

  for (let i = 0; i <= cells; i++) {
    const x = position.x - half + (width * i) / cells;
    for (let j = 0; j <= cells; j++) {
      const z = position.z - half + (width * j) / cells;
      positions.push(x, heightAt(x, z) + lift, z);
    }
  }

  for (let i = 0; i < cells; i++) {
    for (let j = 0; j < cells; j++) {
      const v00 = i * (cells + 1) + j;
      const v01 = v00 + 1;
      const v11 = v00 + (cells + 1) + 1;
      const v10 = v00 + (cells + 1);
      pushCell(indices, v00, v01, v11, v10);
    }
  }

  return finishGeometry(positions, indices);
}

/** Assembles positions and indices into an indexed BufferGeometry with
 * computed normals. */
function finishGeometry(
  positions: number[],
  indices: number[]
): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positions, 3)
  );
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}
