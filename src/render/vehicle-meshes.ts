import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import {
  ACCENT_LIGHT,
  ACCENT_MEDICAL,
  ACCENT_SIGN,
  ACCENT_WINDOW,
  ROAD_SURFACE,
} from "./palette.js";

/**
 * Detailed vehicle meshes for the low-poly diorama.
 *
 * Every fleet type is one merged BufferGeometry with one material group per
 * surface category, so each vehicle is a single THREE.Mesh sharing its
 * geometry with every other vehicle of the same type: one geometry upload
 * per fleet instead of one allocation per instance.
 *
 * Conventions shared with the frame-loop sync in the live view:
 * - local +Z is the facing axis;
 * - the body envelope spans y ∈ [-BODY_HEIGHT/2, +BODY_HEIGHT/2] around the
 *   mesh origin, which is what the callers' Y offsets assume when resting a
 *   mesh on terrain via heightAt;
 * - construction is pure geometry math: no randomness, so the same input
 *   color always yields identical meshes.
 */

/** A built asset: one shared geometry plus its material groups. */
export interface VehicleMeshAsset {
  readonly geometry: THREE.BufferGeometry;
  readonly materials: THREE.Material[];
}

const CHASSIS_ROUGHNESS = 0.85;
const BODY_ROUGHNESS = 0.6;
const GLASS_ROUGHNESS = 0.3;

/** Dark chassis/wheel tone derived from the asphalt token, never flat gray. */
function chassisColor(): number {
  return new THREE.Color(ROAD_SURFACE).multiplyScalar(0.45).getHex();
}

/** A darker or lighter shade of a palette-derived color for part contrast. */
function shade(color: number, scale: number): number {
  return new THREE.Color(color).multiplyScalar(scale).getHex();
}

function standardMaterial(
  color: number,
  roughness: number,
  metalness = 0
): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness });
}

function box(
  width: number,
  height: number,
  depth: number,
  x: number,
  y: number,
  z: number
): THREE.BufferGeometry {
  return new THREE.BoxGeometry(width, height, depth).translate(x, y, z);
}

function wheel(
  radius: number,
  width: number,
  x: number,
  z: number
): THREE.BufferGeometry {
  // Cylinder axis defaults to +Y; rotating about Z lays it along X, the axle
  // direction of a vehicle facing +Z.
  return new THREE.CylinderGeometry(radius, radius, width, 10)
    .rotateZ(Math.PI / 2)
    .translate(x, -0.7 + radius, z);
}

/**
 * Collects parts into per-material slots and merges them into one geometry
 * whose groups map onto the slot order. Slots without parts are dropped, so
 * the material array never holds an unused entry.
 */
class AssetBuilder {
  private readonly slots = new Map<
    string,
    { material: THREE.Material; geometries: THREE.BufferGeometry[] }
  >();

  add(
    materialKey: string,
    material: THREE.Material,
    geometry: THREE.BufferGeometry
  ): void {
    const slot = this.slots.get(materialKey);
    if (slot) {
      slot.geometries.push(geometry);
    } else {
      this.slots.set(materialKey, { material, geometries: [geometry] });
    }
  }

  build(): VehicleMeshAsset {
    const merged: THREE.BufferGeometry[] = [];
    const materials: THREE.Material[] = [];
    for (const slot of this.slots.values()) {
      if (slot.geometries.length === 0) {
        continue;
      }
      const slotGeometry = mergeGeometries(slot.geometries, false);
      if (!slotGeometry) {
        throw new Error("vehicle-meshes: failed to merge material slot");
      }
      merged.push(slotGeometry);
      materials.push(slot.material);
    }
    const geometry = mergeGeometries(merged, true);
    if (!geometry) {
      throw new Error("vehicle-meshes: failed to merge asset");
    }
    return { geometry, materials };
  }
}

/** Four wheels at ±x, one pair near the front axle and one near the rear. */
function addWheels(
  builder: AssetBuilder,
  material: THREE.Material,
  frontZ: number,
  rearZ: number
): void {
  for (const z of [frontZ, rearZ]) {
    builder.add("chassis", material, wheel(0.28, 0.2, 0.86, z));
    builder.add("chassis", material, wheel(0.28, 0.2, -0.86, z));
  }
}

/** Delivery truck: forward cab plus a tall cargo box behind it. */
export function createDeliveryTruckAsset(bodyColor: number): VehicleMeshAsset {
  const builder = new AssetBuilder();
  const body = standardMaterial(bodyColor, BODY_ROUGHNESS);
  const cab = standardMaterial(shade(bodyColor, 0.8), BODY_ROUGHNESS);
  const glass = standardMaterial(ACCENT_WINDOW, GLASS_ROUGHNESS, 0.1);
  const chassis = standardMaterial(chassisColor(), CHASSIS_ROUGHNESS);

  builder.add("chassis", chassis, box(1.5, 0.22, 3.0, 0, -0.59, 0));
  // Cargo box occupies the rear two thirds; the cab sits lower in front.
  builder.add("body", body, box(1.72, 1.1, 1.95, 0, 0.07, -0.5));
  builder.add("cab", cab, box(1.6, 0.95, 1.05, 0, -0.225, 1.02));
  builder.add("glass", glass, box(1.3, 0.34, 0.06, 0, 0.02, 1.56));
  builder.add("glass", glass, box(0.06, 0.3, 0.5, 0.81, 0.02, 1.05));
  builder.add("glass", glass, box(0.06, 0.3, 0.5, -0.81, 0.02, 1.05));
  // Rear doors read as a darker panel across the back face.
  builder.add("cab", cab, box(1.4, 0.8, 0.05, 0, 0.05, -1.49));
  addWheels(builder, chassis, 1.05, -0.85);
  return builder.build();
}

/** Waste collection vehicle: crew cab, container body, rear loading hopper. */
export function createWasteTruckAsset(bodyColor: number): VehicleMeshAsset {
  const builder = new AssetBuilder();
  const body = standardMaterial(bodyColor, BODY_ROUGHNESS);
  const darkBody = standardMaterial(shade(bodyColor, 0.7), BODY_ROUGHNESS);
  const glass = standardMaterial(ACCENT_WINDOW, GLASS_ROUGHNESS, 0.1);
  const chassis = standardMaterial(chassisColor(), CHASSIS_ROUGHNESS);

  builder.add("chassis", chassis, box(1.5, 0.22, 3.1, 0, -0.59, -0.05));
  builder.add("dark", darkBody, box(1.6, 0.9, 0.95, 0, -0.25, 1.05));
  builder.add("glass", glass, box(1.3, 0.32, 0.06, 0, -0.02, 1.54));
  builder.add("body", body, box(1.75, 1.15, 1.5, 0, 0.0, -0.15));
  // Rear loader: a tilted hopper ramp up to a vertical tailgate, the shape
  // that marks a garbage truck from behind.
  builder.add(
    "dark",
    darkBody,
    box(1.6, 0.75, 0.7, 0, -0.33, -1.15).rotateX(-0.35)
  );
  builder.add("dark", darkBody, box(1.6, 0.5, 0.12, 0, -0.42, -1.5));
  builder.add("body", body, box(0.5, 0.3, 0.5, 0, 0.62, -0.9));
  addWheels(builder, chassis, 1.1, -0.7);
  builder.add("chassis", chassis, wheel(0.28, 0.2, 0.86, -1.2));
  builder.add("chassis", chassis, wheel(0.28, 0.2, -0.86, -1.2));
  return builder.build();
}

/** Public transit bus: elongated body, side window band, contrasting doors. */
export function createBusAsset(bodyColor: number): VehicleMeshAsset {
  const builder = new AssetBuilder();
  const body = standardMaterial(bodyColor, BODY_ROUGHNESS);
  const band = standardMaterial(shade(bodyColor, 0.55), GLASS_ROUGHNESS, 0.1);
  const roof = standardMaterial(ACCENT_LIGHT, BODY_ROUGHNESS);
  const door = standardMaterial(ACCENT_SIGN, BODY_ROUGHNESS);
  const lights = standardMaterial(ACCENT_LIGHT, GLASS_ROUGHNESS, 0.1);
  const chassis = standardMaterial(chassisColor(), CHASSIS_ROUGHNESS);

  builder.add("chassis", chassis, box(1.7, 0.3, 3.2, 0, -0.55, 0));
  builder.add("body", body, box(1.8, 1.25, 3.3, 0, -0.075, 0));
  builder.add("roof", roof, box(1.7, 0.12, 3.1, 0, 0.61, 0));
  // Window bands run nearly the full length on both flanks.
  builder.add("band", band, box(0.04, 0.42, 2.7, 0.91, 0.25, 0));
  builder.add("band", band, box(0.04, 0.42, 2.7, -0.91, 0.25, 0));
  builder.add("band", band, box(1.5, 0.5, 0.06, 0, 0.25, 1.66));
  // Door indications flank the front and rear axles on both sides.
  for (const z of [0.95, -1.15]) {
    builder.add("door", door, box(0.05, 0.8, 0.5, 0.92, -0.1, z));
    builder.add("door", door, box(0.05, 0.8, 0.5, -0.92, -0.1, z));
  }
  builder.add("lights", lights, box(0.25, 0.12, 0.05, 0.6, -0.42, 1.66));
  builder.add("lights", lights, box(0.25, 0.12, 0.05, -0.6, -0.42, 1.66));
  addWheels(builder, chassis, 1.05, -1.0);
  return builder.build();
}

/** Merchant hauler: tractor cab drawing a cylindrical tanker drum. */
export function createCargoHaulerAsset(bodyColor: number): VehicleMeshAsset {
  const builder = new AssetBuilder();
  const tank = standardMaterial(bodyColor, BODY_ROUGHNESS, 0.15);
  const cab = standardMaterial(shade(bodyColor, 0.8), BODY_ROUGHNESS);
  const glass = standardMaterial(ACCENT_WINDOW, GLASS_ROUGHNESS, 0.1);
  const chassis = standardMaterial(chassisColor(), CHASSIS_ROUGHNESS);

  builder.add("chassis", chassis, box(1.5, 0.25, 3.0, 0, -0.575, -0.1));
  builder.add("cab", cab, box(1.65, 0.95, 0.95, 0, -0.225, 1.05));
  builder.add("glass", glass, box(1.35, 0.34, 0.06, 0, 0.02, 1.54));
  // Tanker drum lies along the facing axis between cab and tail.
  const drum = new THREE.CylinderGeometry(0.62, 0.62, 2.1, 14)
    .rotateX(Math.PI / 2)
    .translate(0, -0.02, -0.4);
  builder.add("tank", tank, drum);
  builder.add("chassis", chassis, box(0.35, 0.35, 0.12, 0, 0.68, -0.4));
  builder.add("chassis", chassis, box(1.2, 0.18, 0.1, 0, -0.55, -1.48));
  addWheels(builder, chassis, 1.05, -0.85);
  builder.add("chassis", chassis, wheel(0.28, 0.2, 0.86, -1.25));
  builder.add("chassis", chassis, wheel(0.28, 0.2, -0.86, -1.25));
  return builder.build();
}

/** One rail car placed at a z offset within the consist. */
function addRailCar(
  builder: AssetBuilder,
  centerZ: number,
  body: THREE.Material,
  dark: THREE.Material,
  glass: THREE.Material,
  underframe: THREE.Material
): void {
  builder.add("underframe", underframe, box(1.9, 0.3, 2.4, 0, -0.8, centerZ));
  builder.add("body", body, box(2.2, 1.45, 2.6, 0, 0.075, centerZ));
  builder.add("dark", dark, box(2.0, 0.18, 2.5, 0, 0.89, centerZ));
  builder.add("glass", glass, box(0.05, 0.4, 2.0, 1.11, 0.3, centerZ));
  builder.add("glass", glass, box(0.05, 0.4, 2.0, -1.11, 0.3, centerZ));
  for (const z of [centerZ - 0.8, centerZ + 0.8]) {
    builder.add("underframe", underframe, box(1.8, 0.24, 0.45, 0, -0.83, z));
  }
}

/**
 * Train consist: two coupled rail cars with a gangway bellows between them.
 * The whole consist is one merged geometry, so the train stays a single
 * THREE.Mesh following one simulated position.
 */
export function createTrainConsistAsset(): VehicleMeshAsset {
  const builder = new AssetBuilder();
  const body = standardMaterial(ACCENT_MEDICAL, 0.55, 0.05);
  const dark = standardMaterial(shade(ROAD_SURFACE, 0.55), 0.8, 0.1);
  const glass = standardMaterial(ACCENT_WINDOW, GLASS_ROUGHNESS, 0.1);
  const underframe = standardMaterial(chassisColor(), CHASSIS_ROUGHNESS);

  // Car centers sit at ±1.5 with 2.6-long bodies: total length matches the
  // former single-car footprint while reading as two coupled cars.
  addRailCar(builder, 1.5, body, dark, glass, underframe);
  addRailCar(builder, -1.5, body, dark, glass, underframe);
  // Gangway between the cars and couplers below it.
  builder.add("dark", dark, box(1.0, 1.1, 0.42, 0, -0.05, 0));
  builder.add("underframe", underframe, box(0.5, 0.2, 0.6, 0, -0.8, 0));
  return builder.build();
}
