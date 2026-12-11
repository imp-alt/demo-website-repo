import * as THREE from "three";
import type { Citizen } from "../../core/types/index.js";
import type { Selection } from "./types.js";

/**
 * Pointer travel (CSS pixels) beyond which a press-release counts as a drag,
 * not a click: OrbitControls drags must never change the selection.
 */
export const CLICK_MOVE_THRESHOLD_PX = 6;

/**
 * Pixel radius around a citizen's projected body centre that still counts as
 * clicking them: capsules are only a few pixels wide at orbit distance, so
 * picking uses a generous screen-space target instead of exact mesh hits.
 */
export const CITIZEN_PICK_RADIUS_PX = 16;

/**
 * Height above a citizen's feet that their rendered capsule centres on, in
 * world units. Matches the ground offset CitizenCrowdRenderer places
 * instances at, so the projection lands on the visible body.
 */
const CITIZEN_BODY_CENTER_Y = 0.8;

/** View-space depths closer than this are treated as behind the camera. */
const MIN_VIEW_DEPTH = 0.1;

/** True when the pointer barely moved between press and release. */
export function isClickGesture(
  downX: number,
  downY: number,
  upX: number,
  upY: number,
  thresholdPx: number = CLICK_MOVE_THRESHOLD_PX
): boolean {
  return Math.hypot(upX - downX, upY - downY) <= thresholdPx;
}

/**
 * Maps each generated building placement to the mesh name its factory gives
 * it (`<type>-<placementId>`), the resolution table for hits inside the
 * buildings group. Placement ids are unique, so names cannot collide.
 */
export function buildingIdByMeshName(
  placements: readonly {
    readonly id: string;
    readonly type: string;
  }[]
): Map<string, string> {
  const byName = new Map<string, string>();
  for (const placement of placements) {
    byName.set(`${placement.type}-${placement.id}`, placement.id);
  }
  return byName;
}

/**
 * Resolves any object hit inside `group` to its building placement id by
 * walking ancestors up to the direct child of `group` and looking its name
 * up in the map built by {@link buildingIdByMeshName}. Returns null when the
 * hit sits outside the group or its top-level mesh is unknown.
 */
export function resolveBuildingHit(
  object: THREE.Object3D,
  group: THREE.Group,
  idByMeshName: ReadonlyMap<string, string>
): string | null {
  let node: THREE.Object3D | null = object;
  while (node !== null && node.parent !== group) {
    node = node.parent;
  }
  if (node === null || node.parent !== group) {
    return null;
  }
  return idByMeshName.get(node.name) ?? null;
}

/** A citizen picked near the click point, with its camera distance. */
export interface CitizenHit {
  readonly id: string;
  /** Straight-line distance from the camera, for depth ordering. */
  readonly distance: number;
}

/**
 * The citizen whose projected body centre lies nearest to (`px`, `py`) within
 * `radiusPx`, or null when none is close enough or in front of the camera.
 * Citizens move every tick, so this projects live positions on demand.
 */
export function pickCitizenAtPixel(
  camera: THREE.Camera,
  citizens: readonly Citizen[],
  px: number,
  py: number,
  width: number,
  height: number,
  radiusPx: number = CITIZEN_PICK_RADIUS_PX
): CitizenHit | null {
  const world = new THREE.Vector3();
  const view = new THREE.Vector3();
  let best: CitizenHit | null = null;
  let bestDistance = Infinity;
  for (const citizen of citizens) {
    world.set(
      citizen.position.x,
      citizen.position.y + CITIZEN_BODY_CENTER_Y,
      citizen.position.z
    );
    view.copy(world).applyMatrix4(camera.matrixWorldInverse);
    if (view.z > -MIN_VIEW_DEPTH) {
      // Behind (or level with) the camera plane: never a candidate.
      continue;
    }
    const distance = camera.position.distanceTo(world);
    world.project(camera);
    const screenX = ((world.x + 1) / 2) * width;
    const screenY = ((1 - world.y) / 2) * height;
    if (Math.hypot(screenX - px, screenY - py) > radiusPx) {
      continue;
    }
    if (distance < bestDistance) {
      best = { id: citizen.id, distance };
      bestDistance = distance;
    }
  }
  return best;
}

/** Inputs {@link pickTarget} resolves a click against. */
export interface PickTargetOptions {
  readonly camera: THREE.Camera;
  readonly citizens: readonly Citizen[];
  /** Group holding every generated building mesh; see addGeneratedBuildings. */
  readonly buildingsGroup: THREE.Group;
  /** Name→id table from {@link buildingIdByMeshName}. */
  readonly buildingIdByName: ReadonlyMap<string, string>;
  /** Canvas size in CSS pixels, matching the coordinate space of `px`/`py`. */
  readonly width: number;
  readonly height: number;
  readonly citizenRadiusPx?: number;
}

/**
 * Resolves one click to the entity under it: citizens win ties when a citizen
 * stands nearer the camera than the building ray also passes through, and an
 * empty click yields null so callers can clear the selection.
 */
export function pickTarget(
  options: PickTargetOptions,
  px: number,
  py: number
): Selection | null {
  const citizen = pickCitizenAtPixel(
    options.camera,
    options.citizens,
    px,
    py,
    options.width,
    options.height,
    options.citizenRadiusPx
  );

  const ndc = new THREE.Vector2(
    (px / options.width) * 2 - 1,
    -(py / options.height) * 2 + 1
  );
  const raycaster = new THREE.Raycaster();
  raycaster.setFromCamera(ndc, options.camera);
  let building: { id: string; distance: number } | null = null;
  for (const hit of raycaster.intersectObject(options.buildingsGroup, true)) {
    const id = resolveBuildingHit(
      hit.object,
      options.buildingsGroup,
      options.buildingIdByName
    );
    if (id !== null) {
      building = { id, distance: hit.distance };
      break;
    }
  }

  if (
    citizen !== null &&
    (building === null || citizen.distance <= building.distance)
  ) {
    return { kind: "citizen", id: citizen.id };
  }
  if (building !== null) {
    return { kind: "building", id: building.id };
  }
  return null;
}
