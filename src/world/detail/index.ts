/**
 * District-aware environmental storytelling: small street-level props
 * placed around each generated building's footprint.
 *
 * The prop vocabulary and density follow the owning district's kind — a
 * commercial frontage gathers boards, planters, and delivery crates while
 * an industrial lot stacks crates and drums — so neighbourhoods read as
 * different places at street level. Everything is deterministic from the
 * placement id and the district kind: the same city always renders the
 * same streetscape, and re-varying a mesh never stacks duplicate props.
 */
import * as THREE from "three";
import type { DistrictKind } from "../districts/types.js";
import { createDetailProp, type DetailPropKind } from "./props.js";

/** What one placement needs to gather its storytelling props. */
export interface WorldDetailInput {
  /** Unique placement identifier; every random choice derives from it. */
  readonly placementId: string;
  /** The kind of the district whose block holds the placement. */
  readonly districtKind: DistrictKind;
}

/** FNV-1a-style 32-bit hash over the placement id. */
function hashText(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** One independent deterministic stream, salted by its channel index. */
function stream(seed: number, channel: number): number {
  let h = (seed ^ Math.imul(channel + 1, 0x9e3779b1)) >>> 0;
  h = ((h >> 16) ^ h) * 0x45d9f3b;
  h = ((h >> 16) ^ h) * 0x45d9f3b;
  h = (h >> 16) ^ h;
  return h >>> 0;
}

/** A side of the building footprint a prop can stand against. */
type Side = "south" | "east" | "north" | "west";

/** Per-kind rules for which props appear and where they may stand. */
interface KindCharacter {
  /** Prop kinds cycled across the placement, richest districts first. */
  readonly props: readonly DetailPropKind[];
  /** Total prop count for this kind before seeding trims it. */
  readonly baseCount: number;
  /** Sides props may occupy; storefronts keep their south face clear. */
  readonly sides: readonly Side[];
  /** Distance band beyond the footprint wall, in world units. */
  readonly standoff: readonly [number, number];
  /** Per-side standoff overrides where fixed facade fittings intrude. */
  readonly standoffBySide?: Partial<Record<Side, readonly [number, number]>>;
  /** Lateral band as a fraction of the wall half-span, from centre. */
  readonly lateral: readonly [number, number];
}

const CHARACTERS: Record<DistrictKind, KindCharacter> = {
  commercial: {
    props: ["sandwich-board", "planter", "crate", "planter"],
    baseCount: 3,
    // The south face carries doors, awnings, and signage bands; the east
    // side of restaurants carries patio seating, whose tables reach about
    // 2.4 units out, so the east standoff starts beyond them.
    sides: ["west", "north", "east"],
    standoff: [1.1, 1.8],
    standoffBySide: { east: [2.7, 3.3] },
    lateral: [0.4, 0.85],
  },
  residential: {
    props: ["planter", "flower-bed", "mailbox"],
    baseCount: 3,
    sides: ["south", "east", "west", "north"],
    standoff: [0.9, 1.5],
    lateral: [0.4, 0.9],
  },
  industrial: {
    props: ["crate", "drum", "crate"],
    baseCount: 3,
    // Docks and bay doors own the south faces; yards clutter the rest.
    sides: ["east", "west", "north"],
    standoff: [1.2, 2.0],
    lateral: [0.45, 0.9],
  },
  park: {
    props: ["flower-bed", "planter"],
    baseCount: 2,
    sides: ["south", "east", "west", "north"],
    standoff: [1.0, 1.7],
    lateral: [0.4, 0.9],
  },
  public: {
    props: ["bollard", "planter", "flower-bed"],
    baseCount: 2,
    sides: ["south", "east", "west", "north"],
    standoff: [1.0, 1.6],
    lateral: [0.45, 0.9],
  },
};

/** Yaw that turns a prop to face outward from `side`. */
const SIDE_YAW: Record<Side, number> = {
  south: 0,
  north: Math.PI,
  east: -Math.PI / 2,
  west: Math.PI / 2,
};

/**
 * Seats a building's storytelling props around its footprint.
 *
 * Props are children of the building group, positioned in group-local
 * coordinates with the ground plane at y = 0, so they travel with the
 * building and stay outside its walls: the footprint is measured from the
 * largest box descendant scaled through its parent chain. Any props from
 * an earlier pass are removed first, keeping repeated calls stable.
 *
 * @param root - The varied building group to dress.
 * @param input - Placement identity and its district's kind.
 */
export function addWorldDetailProps(
  root: THREE.Object3D,
  input: WorldDetailInput
): void {
  removeByPrefix(root, "detail-");

  const character = CHARACTERS[input.districtKind];
  const seed = hashText(input.placementId);
  const { halfX, halfZ } = scaledFootprintHalfExtents(root);

  const count = character.baseCount;
  for (let i = 0; i < count; i++) {
    const s = stream(seed, 200 + i);
    const kind = character.props[(s >>> 3) % character.props.length];
    const side = character.sides[s % character.sides.length];

    // Lateral offset along the wall, kept off the centre so doorways and
    // dock doors stay readable; sign picks which half of the wall.
    const [latMin, latMax] = character.lateral;
    const lateral =
      (latMin + (((s >>> 5) % 1000) / 1000) * (latMax - latMin)) *
      ((s & 1) === 0 ? -1 : 1);

    // Standoff distance beyond the wall face on this side.
    const [standMin, standMax] =
      character.standoffBySide?.[side] ?? character.standoff;
    const stand =
      standMin + (((s >>> 12) % 1000) / 1000) * (standMax - standMin);

    const alongZ = side === "east" || side === "west";
    const span = alongZ ? halfZ : halfX;
    const extent = alongZ ? halfX : halfZ;
    const lateralPos = lateral * span;
    const outward = extent + stand;

    const x =
      side === "east" ? outward : side === "west" ? -outward : lateralPos;
    const z =
      side === "south" ? outward : side === "north" ? -outward : lateralPos;

    const prop = createDetailProp(`detail-${kind}-${i}`, kind, s >>> 16);
    prop.position.set(x, 0, z);
    prop.rotation.y = SIDE_YAW[side] + (((s >>> 8) % 5) - 2) * 0.08;
    root.add(prop);
  }
}

/**
 * Measures the building's footprint from its largest box descendant,
 * scaling each candidate through its parent chain up to `root` so varied
 * body scales are reflected. Falls back to a modest default when the
 * subtree holds no box geometry.
 *
 * @param root - The building group to measure.
 * @returns Half-extents of the widest box footprint in root-local units.
 */
export function scaledFootprintHalfExtents(root: THREE.Object3D): {
  readonly halfX: number;
  readonly halfZ: number;
} {
  let bestArea = -1;
  let halfX = 4;
  let halfZ = 4;
  root.traverse((child) => {
    if (
      !(child instanceof THREE.Mesh) ||
      !(child.geometry instanceof THREE.BoxGeometry)
    ) {
      return;
    }
    const { width, depth } = child.geometry.parameters;
    let scaleX = 1;
    let scaleZ = 1;
    let node: THREE.Object3D | null = child;
    while (node !== null && node !== root) {
      scaleX *= node.scale.x;
      scaleZ *= node.scale.z;
      node = node.parent;
    }
    const area = width * scaleX * depth * scaleZ;
    if (area > bestArea) {
      bestArea = area;
      halfX = (width * scaleX) / 2;
      halfZ = (depth * scaleZ) / 2;
    }
  });
  return { halfX, halfZ };
}

/** Removes every descendant of `root` whose name starts with `prefix`. */
function removeByPrefix(root: THREE.Object3D, prefix: string): void {
  const stale: THREE.Object3D[] = [];
  root.traverse((child) => {
    if (child.name.startsWith(prefix)) {
      stale.push(child);
    }
  });
  for (const child of stale) {
    child.parent?.remove(child);
  }
}
