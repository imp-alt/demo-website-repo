import * as THREE from "three";
import type { MunicipalBuilding } from "./municipal-types.js";
import {
  buildingMaterial,
  roofMaterial,
  trunkMaterial,
  signMaterial,
  windowMaterial,
} from "../render/materials.js";

/** Thickness of the flat roof slab sitting on top of the body. */
export const ROOF_SLAB_THICKNESS = 0.3;

/** Rise of the depot's low-pitched gable roof above the wall top. */
export const DEPOT_GABLE_HEIGHT = 1.5;

/** Thickness of one depot roof slab. */
const DEPOT_SLAB_THICKNESS = 0.22;

/** Extra slab length past the slope so the depot roof overhangs walls. */
const DEPOT_OVERHANG = 0.3;

/** Height of the depot vehicle-bay door above the ground plane. */
const BAY_DOOR_HEIGHT = 3.0;

/** Width of the depot vehicle-bay door as a fraction of the body width. */
const BAY_DOOR_WIDTH_FRACTION = 0.55;

/** Height of the depot apron slab in front of the bay. */
const APRON_HEIGHT = 0.25;

/** Depth of the depot apron slab protruding from the south face. */
const APRON_DEPTH = 2.2;

/** Height of one depot roof vent above the roof slab. */
export const DEPOT_VENT_HEIGHT = 0.7;

/** Width of one depot roof vent. */
export const DEPOT_VENT_WIDTH = 1.4;

/** Depth of one depot roof vent. */
export const DEPOT_VENT_DEPTH = 1.0;

/** Height of the utility office annex wing. */
export const ANNEX_HEIGHT = 2.6;

/** Width of the utility office annex wing as a fraction of body depth. */
const ANNEX_WIDTH_FRACTION = 0.45;

/** Depth of the utility office annex wing protruding from the side face. */
const ANNEX_DEPTH = 2.0;

/** Height of the utility office service counter above the ground plane. */
const COUNTER_HEIGHT = 1.1;

/** Height of the utility office service-window canopy above the counter. */
const COUNTER_CANOPY_HEIGHT = 1.4;

/** Width of the utility office service window as a fraction of width. */
const SERVICE_WINDOW_WIDTH_FRACTION = 0.4;

/** Height of one utility meter box on the north face. */
export const METER_HEIGHT = 1.2;

/** Width of one utility meter box. */
export const METER_WIDTH = 0.9;

/** Depth of one utility meter box protruding from the wall. */
export const METER_DEPTH = 0.35;

/**
 * Creates a low-poly municipal service building mesh from a
 * MunicipalBuilding entity.
 *
 * The building has a civic silhouette — a broad body under a clearly
 * readable roof — with kind-specific functional props:
 * - Depot: pitched gable roof (terracotta slabs), a wide vehicle-bay
 *   door and apron on the south (entry) face, roof vents, a signage
 *   band, and side windows.
 * - Utility office: flat roof slab, a service counter with a glazed
 *   service window and canopy on the south face, a side annex wing,
 *   utility meter boxes on the north (exit) face, a signage band, and
 *   windows.
 *
 * Dimensions are derived from `municipal.dimensions`. The group is
 * positioned at `municipal.position` so it sits correctly in the world.
 *
 * Every roof attachment, prop, and facade piece is a child of the body
 * mesh so procedural variation can rescale the body without breaking
 * their alignment. Coordinates below are body-local: the body origin is
 * its center, so the wall top is at +height/2 and the ground is at
 * -height/2.
 *
 * @param municipal - The MunicipalBuilding entity to generate a mesh
 *   for.
 * @returns A THREE.Group containing the building geometry.
 */
export function createMunicipalBuildingMesh(
  municipal: MunicipalBuilding
): THREE.Group {
  const group = new THREE.Group();
  group.name = `municipal-${municipal.id}`;

  const { width, depth, height } = municipal.dimensions;
  const wallTopY = height / 2;
  const groundY = -height / 2;

  // Body: a box centered at y = height/2 so the bottom is at y = 0.
  const bodyGeometry = new THREE.BoxGeometry(width, height, depth);
  const body = new THREE.Mesh(bodyGeometry, buildingMaterial);
  body.name = "municipal-body";
  body.position.set(0, wallTopY, 0);
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  if (municipal.kind === "depot") {
    buildDepot(body, width, depth, wallTopY, groundY);
  } else {
    buildUtilityOffice(body, width, depth, height, wallTopY, groundY);
  }

  // Position the entire group at the building's world position.
  group.position.set(
    municipal.position.x,
    municipal.position.y,
    municipal.position.z
  );

  return group;
}

/**
 * Builds the depot's functional geometry: gable roof, vehicle bay,
 * apron, roof vents, signage band, and side windows.
 *
 * @param body - The body mesh; all props are added as its children.
 * @param width - Body width (X extent).
 * @param depth - Body depth (Z extent).
 * @param wallTopY - Body-local Y of the wall top.
 * @param groundY - Body-local Y of the ground plane.
 */
function buildDepot(
  body: THREE.Mesh,
  width: number,
  depth: number,
  wallTopY: number,
  groundY: number
): void {
  // Pitched gable roof: two tilted slabs meeting at a ridge along X,
  // the civic silhouette marker for the depot.
  body.add(createDepotRoof(width, depth, wallTopY));

  // Vehicle bay: a wide roll-up door recessed into the south face and
  // an apron slab on the ground in front of it. The entry point sits
  // one unit clear of the wall.
  body.add(createVehicleBay(width, depth, groundY));

  // Roof vents along the ridge: low boxes reading as extraction hoods.
  body.add(createDepotVent(-width * 0.22, wallTopY, "municipal-vent-0"));
  body.add(createDepotVent(width * 0.22, wallTopY, "municipal-vent-1"));

  // Signage band above the bay on the south face.
  const signGeometry = new THREE.BoxGeometry(width * 0.45, 0.6, 0.15);
  const sign = new THREE.Mesh(signGeometry, signMaterial);
  sign.name = "municipal-sign";
  sign.position.set(0, groundY + BAY_DOOR_HEIGHT + 0.55, depth / 2 + 0.075);
  sign.castShadow = false;
  sign.receiveShadow = false;
  body.add(sign);

  // Windows: small panes on both side faces, above bay-door height.
  const windows = new THREE.Group();
  windows.name = "municipal-windows";
  const paneGeometry = new THREE.BoxGeometry(0.1, 0.9, 1.4);
  const paneY = groundY + BAY_DOOR_HEIGHT + 0.55;
  for (const side of [1, -1] as const) {
    for (const zOffset of [-depth / 4, depth / 4]) {
      const pane = new THREE.Mesh(paneGeometry, windowMaterial);
      pane.position.set(side * (width / 2 + 0.05), paneY, zOffset);
      pane.castShadow = false;
      pane.receiveShadow = false;
      windows.add(pane);
    }
  }
  body.add(windows);
}

/**
 * Builds the utility office's functional geometry: flat roof, service
 * counter with glazed window and canopy, side annex wing, utility meter
 * boxes, signage band, and windows.
 *
 * @param body - The body mesh; all props are added as its children.
 * @param width - Body width (X extent).
 * @param depth - Body depth (Z extent).
 * @param height - Body height.
 * @param wallTopY - Body-local Y of the wall top.
 * @param groundY - Body-local Y of the ground plane.
 */
function buildUtilityOffice(
  body: THREE.Mesh,
  width: number,
  depth: number,
  height: number,
  wallTopY: number,
  groundY: number
): void {
  // Flat roof: slab with a small overhang sitting on top of the walls.
  const roofGeometry = new THREE.BoxGeometry(
    width + 0.4,
    ROOF_SLAB_THICKNESS,
    depth + 0.4
  );
  const roof = new THREE.Mesh(roofGeometry, roofMaterial);
  roof.name = "municipal-roof";
  roof.position.set(0, wallTopY + ROOF_SLAB_THICKNESS / 2, 0);
  roof.castShadow = true;
  roof.receiveShadow = true;
  body.add(roof);

  // Service counter: a low slab against the south face with a glazed
  // service window above it under a small canopy.
  body.add(createServiceCounter(width, depth, groundY));

  // Annex wing: a lower box attached to the east side face.
  body.add(createAnnex(width, depth, groundY));

  // Utility meter boxes on the north (exit) face: small protruding
  // boxes reading as utility infrastructure.
  body.add(createMeterBox(-width * 0.2, depth, groundY, "municipal-meter-0"));
  body.add(createMeterBox(width * 0.2, depth, groundY, "municipal-meter-1"));

  // Signage band above the service window on the south face.
  const signGeometry = new THREE.BoxGeometry(width * 0.4, 0.55, 0.15);
  const sign = new THREE.Mesh(signGeometry, signMaterial);
  sign.name = "municipal-sign";
  sign.position.set(
    0,
    groundY + COUNTER_HEIGHT + COUNTER_CANOPY_HEIGHT + 0.5,
    depth / 2 + 0.075
  );
  sign.castShadow = false;
  sign.receiveShadow = false;
  body.add(sign);

  // Windows: panes on the north face and both side faces.
  const windows = new THREE.Group();
  windows.name = "municipal-windows";
  const northPaneGeometry = new THREE.BoxGeometry(1.3, 0.9, 0.1);
  const sidePaneGeometry = new THREE.BoxGeometry(0.1, 0.9, 1.3);
  const paneY = groundY + height * 0.6;
  const paneSpecs: Array<[THREE.BoxGeometry, number, number]> = [
    [northPaneGeometry, -width / 4, -(depth / 2 + 0.05)],
    [northPaneGeometry, width / 4, -(depth / 2 + 0.05)],
    [sidePaneGeometry, width / 2 + 0.05, -depth / 4],
    [sidePaneGeometry, width / 2 + 0.05, depth / 4],
    [sidePaneGeometry, -(width / 2 + 0.05), -depth / 4],
    [sidePaneGeometry, -(width / 2 + 0.05), depth / 4],
  ];
  for (const [geometry, x, z] of paneSpecs) {
    const pane = new THREE.Mesh(geometry, windowMaterial);
    pane.position.set(x, paneY, z);
    pane.castShadow = false;
    pane.receiveShadow = false;
    windows.add(pane);
  }
  body.add(windows);
}

/**
 * Builds the depot's pitched gable roof: two terracotta slabs tilted to
 * meet at a ridge running along the width (X).
 *
 * @param width - Body width (X extent); the ridge runs along it.
 * @param depth - Body depth (Z extent); the eaves sit over the long
 *   faces.
 * @param wallTopY - Body-local Y of the wall top (eave height).
 * @returns A THREE.Group named "municipal-roof" holding the two slabs.
 */
export function createDepotRoof(
  width: number,
  depth: number,
  wallTopY: number
): THREE.Group {
  const roof = new THREE.Group();
  roof.name = "municipal-roof";

  const halfDepth = depth / 2;
  const slopeLength =
    Math.sqrt(halfDepth * halfDepth + DEPOT_GABLE_HEIGHT ** 2) + DEPOT_OVERHANG;
  const tilt = Math.atan2(DEPOT_GABLE_HEIGHT, halfDepth);

  // One slab geometry shared by both slopes (repeated sub-part).
  const slabGeometry = new THREE.BoxGeometry(
    width + 0.5,
    DEPOT_SLAB_THICKNESS,
    slopeLength
  );

  for (const side of [1, -1] as const) {
    const slab = new THREE.Mesh(slabGeometry, roofMaterial);
    slab.name = side === 1 ? "municipal-roof-south" : "municipal-roof-north";
    // Positive X rotation tips the +Z end down, so each slab slopes
    // from the ridge down to its eave.
    slab.position.set(0, wallTopY + DEPOT_GABLE_HEIGHT / 2, (side * depth) / 4);
    slab.rotation.x = side * tilt;
    slab.castShadow = true;
    slab.receiveShadow = true;
    roof.add(slab);
  }

  return roof;
}

/**
 * Builds the depot's vehicle bay: a wide roll-up door recessed into the
 * south face and an apron slab on the ground in front of it.
 *
 * @param width - Body width (X extent).
 * @param depth - Body depth (Z extent), used to place the bay on face.
 * @param groundY - Body-local Y of the ground plane.
 * @returns A group named "municipal-bay".
 */
export function createVehicleBay(
  width: number,
  depth: number,
  groundY: number
): THREE.Group {
  const bay = new THREE.Group();
  bay.name = "municipal-bay";

  const doorWidth = width * BAY_DOOR_WIDTH_FRACTION;

  // Apron: a low slab on the ground, protruding from the south face.
  const apronGeometry = new THREE.BoxGeometry(
    doorWidth + 1.2,
    APRON_HEIGHT,
    APRON_DEPTH
  );
  const apron = new THREE.Mesh(apronGeometry, trunkMaterial);
  apron.name = "municipal-apron";
  apron.position.set(
    0,
    groundY + APRON_HEIGHT / 2,
    depth / 2 + APRON_DEPTH / 2
  );
  apron.castShadow = true;
  apron.receiveShadow = true;
  bay.add(apron);

  // Roll-up door: a wide inset panel on the south face.
  const doorGeometry = new THREE.BoxGeometry(doorWidth, BAY_DOOR_HEIGHT, 0.12);
  const door = new THREE.Mesh(doorGeometry, trunkMaterial);
  door.name = "municipal-bay-door";
  door.position.set(0, groundY + BAY_DOOR_HEIGHT / 2, depth / 2 + 0.06);
  door.castShadow = false;
  door.receiveShadow = false;
  bay.add(door);

  return bay;
}

/**
 * Builds one depot roof vent: a low box sitting on the gable ridge at
 * the body center, reading as an extraction hood.
 *
 * @param x - Body-local X offset from the body center.
 * @param wallTopY - Body-local Y of the wall top (eave height).
 * @param name - Object name used to find the vent during variation.
 * @returns A mesh named `name`.
 */
export function createDepotVent(
  x: number,
  wallTopY: number,
  name: string
): THREE.Mesh {
  const ventGeometry = new THREE.BoxGeometry(
    DEPOT_VENT_WIDTH,
    DEPOT_VENT_HEIGHT,
    DEPOT_VENT_DEPTH
  );
  const vent = new THREE.Mesh(ventGeometry, trunkMaterial);
  vent.name = name;
  // The ridge runs along X at z = 0, so the vent is centered on the
  // ridge; its base is sunk 0.25 below the ridge height so the box
  // intersects both gable slabs instead of touching only at the ridge
  // line.
  const ridgeY = wallTopY + DEPOT_GABLE_HEIGHT;
  vent.position.set(x, ridgeY + DEPOT_VENT_HEIGHT / 2 - 0.25, 0);
  vent.castShadow = true;
  vent.receiveShadow = true;
  return vent;
}

/**
 * Builds the utility office's service counter: a low slab against the
 * south face, a glazed service window above it, and a small canopy.
 *
 * @param width - Body width (X extent).
 * @param depth - Body depth (Z extent), used to place the counter.
 * @param groundY - Body-local Y of the ground plane.
 * @returns A group named "municipal-counter".
 */
export function createServiceCounter(
  width: number,
  depth: number,
  groundY: number
): THREE.Group {
  const counter = new THREE.Group();
  counter.name = "municipal-counter";

  const windowWidth = width * SERVICE_WINDOW_WIDTH_FRACTION;

  // Counter slab: a low box protruding from the south face.
  const slabGeometry = new THREE.BoxGeometry(
    windowWidth + 0.6,
    COUNTER_HEIGHT,
    1.0
  );
  const slab = new THREE.Mesh(slabGeometry, trunkMaterial);
  slab.name = "municipal-counter-slab";
  slab.position.set(0, groundY + COUNTER_HEIGHT / 2, depth / 2 + 0.5);
  slab.castShadow = true;
  slab.receiveShadow = true;
  counter.add(slab);

  // Service window: a glazed inset panel above the counter.
  const windowGeometry = new THREE.BoxGeometry(windowWidth, 0.9, 0.1);
  const serviceWindow = new THREE.Mesh(windowGeometry, windowMaterial);
  serviceWindow.name = "municipal-service-window";
  serviceWindow.position.set(
    0,
    groundY + COUNTER_HEIGHT + 0.55,
    depth / 2 + 0.05
  );
  serviceWindow.castShadow = false;
  serviceWindow.receiveShadow = false;
  counter.add(serviceWindow);

  // Canopy: a thin slab over the service window on two small posts.
  const canopyGeometry = new THREE.BoxGeometry(windowWidth + 0.8, 0.15, 1.1);
  const canopy = new THREE.Mesh(canopyGeometry, roofMaterial);
  canopy.name = "municipal-counter-canopy";
  canopy.position.set(
    0,
    groundY + COUNTER_HEIGHT + COUNTER_CANOPY_HEIGHT,
    depth / 2 + 0.55
  );
  canopy.castShadow = true;
  canopy.receiveShadow = true;
  counter.add(canopy);

  const postGeometry = new THREE.BoxGeometry(0.14, COUNTER_CANOPY_HEIGHT, 0.14);
  for (const side of [1, -1] as const) {
    const post = new THREE.Mesh(postGeometry, trunkMaterial);
    post.name =
      side === 1 ? "municipal-counter-post-0" : "municipal-counter-post-1";
    post.position.set(
      side * (windowWidth / 2 + 0.3),
      groundY + COUNTER_HEIGHT + COUNTER_CANOPY_HEIGHT / 2,
      depth / 2 + 0.95
    );
    post.castShadow = true;
    post.receiveShadow = true;
    counter.add(post);
  }

  return counter;
}

/**
 * Builds the utility office's annex wing: a lower box attached to the
 * east side face, reading as back-of-house plant space.
 *
 * @param width - Body width (X extent).
 * @param depth - Body depth (Z extent).
 * @param groundY - Body-local Y of the ground plane.
 * @returns A group named "municipal-annex".
 */
export function createAnnex(
  width: number,
  depth: number,
  groundY: number
): THREE.Group {
  const annex = new THREE.Group();
  annex.name = "municipal-annex";

  const annexWidth = depth * ANNEX_WIDTH_FRACTION;

  // Wing: a box protruding from the east (+X) face.
  const wingGeometry = new THREE.BoxGeometry(
    ANNEX_DEPTH,
    ANNEX_HEIGHT,
    annexWidth
  );
  const wing = new THREE.Mesh(wingGeometry, buildingMaterial);
  wing.name = "municipal-annex-wing";
  wing.position.set(
    width / 2 + ANNEX_DEPTH / 2,
    groundY + ANNEX_HEIGHT / 2,
    -depth / 6
  );
  wing.castShadow = true;
  wing.receiveShadow = true;
  annex.add(wing);

  // Annex roof: a thin terracotta slab on top of the wing.
  const annexRoofGeometry = new THREE.BoxGeometry(
    ANNEX_DEPTH + 0.3,
    0.18,
    annexWidth + 0.3
  );
  const annexRoof = new THREE.Mesh(annexRoofGeometry, roofMaterial);
  annexRoof.name = "municipal-annex-roof";
  annexRoof.position.set(
    width / 2 + ANNEX_DEPTH / 2,
    groundY + ANNEX_HEIGHT + 0.09,
    -depth / 6
  );
  annexRoof.castShadow = true;
  annexRoof.receiveShadow = true;
  annex.add(annexRoof);

  return annex;
}

/**
 * Builds one utility meter box: a small box protruding from the north
 * (exit) face, reading as utility infrastructure.
 *
 * @param x - Body-local X offset from the body center.
 * @param depth - Body depth (Z extent), used to place the box against
 *   the north face.
 * @param groundY - Body-local Y of the ground plane.
 * @param name - Object name used to find the meter during variation.
 * @returns A mesh named `name`.
 */
export function createMeterBox(
  x: number,
  depth: number,
  groundY: number,
  name: string
): THREE.Mesh {
  const meterGeometry = new THREE.BoxGeometry(
    METER_WIDTH,
    METER_HEIGHT,
    METER_DEPTH
  );
  const meter = new THREE.Mesh(meterGeometry, trunkMaterial);
  meter.name = name;
  meter.position.set(
    x,
    groundY + METER_HEIGHT / 2,
    -(depth / 2 + METER_DEPTH / 2)
  );
  meter.castShadow = true;
  meter.receiveShadow = true;
  return meter;
}
