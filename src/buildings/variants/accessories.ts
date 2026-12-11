/**
 * Shared seeded accessory builders for procedural building variation.
 *
 * Every builder returns a low-poly object whose origin sits at its base
 * (bottom-centre) so callers seat it on a wall top, a roof slab, or the
 * ground plane by setting one position. Geometries and materials are
 * module-level singletons derived from palette tokens — never raw hex of
 * their own — following the repeated-sub-part rule in
 * `src/render/geometry-conventions.ts`: one geometry upload shared by
 * every instance, transforms doing the varying.
 */
import * as THREE from "three";
import {
  ACCENT_LIGHT,
  ACCENT_MEDICAL,
  ACCENT_ROUGHNESS,
  ACCENT_METALNESS,
  ACCENT_SIGN,
  ACCENT_WINDOW,
  BUILDING_WALL,
  BUILDING_ROOF,
} from "../../render/palette.js";
import {
  buildingMaterial,
  roofMaterial,
  windowMaterial,
  trunkMaterial,
  signMaterial,
  vegetationMaterial,
} from "../../render/materials.js";
import { shiftTokenHex } from "./seeded.js";

// ---------------------------------------------------------------------------
// Shared accessory materials (derived from palette tokens at module load)
// ---------------------------------------------------------------------------

/** Warm tan for rooftop mechanical housings: the wall cream, deepened. */
const unitMaterial = new THREE.MeshStandardMaterial({
  color: shiftTokenHex(BUILDING_WALL, 0, 1, -0.12),
  roughness: 0.85,
  metalness: 0.0,
});

/** Warm brown-grey metal for masts, fans, curbs, and poles. */
const metalMaterial = new THREE.MeshStandardMaterial({
  color: shiftTokenHex(BUILDING_ROOF, -0.02, 0.35, -0.12),
  roughness: 0.6,
  metalness: 0.25,
});

/** Deep clay for water tanks and cisterns. */
const tankMaterial = new THREE.MeshStandardMaterial({
  color: shiftTokenHex(BUILDING_ROOF, 0, 0.9, -0.08),
  roughness: 0.9,
  metalness: 0.0,
});

/** Dark photovoltaic blue: the window glass hue, dimmed and de-glossed. */
const solarMaterial = new THREE.MeshStandardMaterial({
  color: shiftTokenHex(ACCENT_WINDOW, 0, 0.75, -0.34),
  roughness: 0.45,
  metalness: 0.2,
});

/** Lamp-white for floodlight heads: the warm light token, softened. */
const lampMaterial = new THREE.MeshStandardMaterial({
  color: shiftTokenHex(ACCENT_LIGHT, 0, 0.7, -0.1),
  roughness: ACCENT_ROUGHNESS,
  metalness: 0.0,
});

/** Warning beacon red with a gentle constant glow. */
const beaconMaterial = new THREE.MeshStandardMaterial({
  color: ACCENT_MEDICAL,
  emissive: ACCENT_MEDICAL,
  emissiveIntensity: 0.4,
  roughness: ACCENT_ROUGHNESS,
  metalness: ACCENT_METALNESS,
});

/** Foliage green shared by shrubs and produce crates. */
const greensMaterial = vegetationMaterial;

// ---------------------------------------------------------------------------
// Shared accessory geometries (one upload per shape, every instance reuses)
// ---------------------------------------------------------------------------

const G = {
  acHousing: new THREE.BoxGeometry(0.9, 0.55, 0.7),
  fanDisc: new THREE.CylinderGeometry(0.22, 0.22, 0.08, 8),
  tankStand: new THREE.BoxGeometry(1.0, 0.25, 1.0),
  tankBody: new THREE.CylinderGeometry(0.42, 0.5, 0.9, 8),
  tankCap: new THREE.ConeGeometry(0.5, 0.3, 8),
  mast: new THREE.BoxGeometry(0.07, 2.4, 0.07),
  crossbar: new THREE.BoxGeometry(0.6, 0.06, 0.06),
  solarPanel: new THREE.BoxGeometry(1.7, 0.08, 1.1),
  solarLeg: new THREE.BoxGeometry(0.08, 0.5, 0.08),
  domeCurb: new THREE.CylinderGeometry(0.42, 0.42, 0.14, 8),
  dome: new THREE.SphereGeometry(0.35, 8, 5, 0, Math.PI * 2, 0, Math.PI / 2),
  fanDrum: new THREE.CylinderGeometry(0.32, 0.38, 0.3, 8),
  fanCowl: new THREE.CylinderGeometry(0.2, 0.34, 0.16, 8),
  cupolaTurret: new THREE.BoxGeometry(1.0, 0.7, 1.0),
  cupolaCap: new THREE.ConeGeometry(0.85, 0.6, 4),
  dormerBody: new THREE.BoxGeometry(0.95, 0.8, 0.8),
  dormerCap: new THREE.ConeGeometry(0.78, 0.42, 4),
  dormerPane: new THREE.BoxGeometry(0.5, 0.45, 0.08),
  flowerTrough: new THREE.BoxGeometry(0.78, 0.26, 0.26),
  flowerShrub: new THREE.BoxGeometry(0.64, 0.24, 0.2),
  bladeArm: new THREE.BoxGeometry(0.09, 0.09, 0.8),
  bladePanel: new THREE.BoxGeometry(0.14, 1.0, 0.66),
  flagPole: new THREE.CylinderGeometry(0.05, 0.07, 3.4, 6),
  flagBanner: new THREE.BoxGeometry(0.85, 0.5, 0.04),
  floodPole: new THREE.BoxGeometry(0.14, 3.6, 0.14),
  floodHead: new THREE.BoxGeometry(0.55, 0.32, 0.3),
  beaconBlock: new THREE.BoxGeometry(0.16, 0.22, 0.16),
  kioskCabinet: new THREE.BoxGeometry(0.95, 1.15, 0.75),
  kioskCap: new THREE.BoxGeometry(1.1, 0.08, 0.9),
  kioskPoster: new THREE.BoxGeometry(0.6, 0.55, 0.06),
  standLeg: new THREE.BoxGeometry(0.09, 0.55, 0.7),
  standTop: new THREE.BoxGeometry(1.2, 0.1, 0.75),
  produceCrate: new THREE.BoxGeometry(0.42, 0.26, 0.42),
};

/**
 * Sets the shadow flags a varied accessory should carry. The generated-city
 * traversal in `placement-meshes.ts` turns shadows off wholesale, so this
 * only matters for hand-placed uses of these builders.
 */
function seat(group: THREE.Object3D): void {
  group.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.castShadow = true;
      child.receiveShadow = true;
    }
  });
}

// ---------------------------------------------------------------------------
// Rooftop detail
// ---------------------------------------------------------------------------

/**
 * Creates one rooftop mechanical (AC) unit: a tan housing with a metal
 * fan disc on top. Origin at the unit's base.
 *
 * @param name - Object name used to find the unit during variation.
 * @returns A group named `name`.
 */
export function createAcUnit(name: string): THREE.Group {
  const group = new THREE.Group();
  group.name = name;

  const housing = new THREE.Mesh(G.acHousing, unitMaterial);
  housing.position.set(0, 0.275, 0);
  group.add(housing);

  const fan = new THREE.Mesh(G.fanDisc, metalMaterial);
  fan.position.set(0, 0.59, 0);
  group.add(fan);

  seat(group);
  return group;
}

/**
 * Creates a rooftop water tank: a deep-clay cistern with a conical cap on
 * a low metal stand. Origin at the stand's base.
 *
 * @param name - Object name used to find the tank during variation.
 * @returns A group named `name`.
 */
export function createWaterTank(name: string): THREE.Group {
  const group = new THREE.Group();
  group.name = name;

  const stand = new THREE.Mesh(G.tankStand, metalMaterial);
  stand.position.set(0, 0.125, 0);
  group.add(stand);

  const tank = new THREE.Mesh(G.tankBody, tankMaterial);
  tank.position.set(0, 0.7, 0);
  group.add(tank);

  const cap = new THREE.Mesh(G.tankCap, tankMaterial);
  cap.position.set(0, 1.3, 0);
  group.add(cap);

  seat(group);
  return group;
}

/**
 * Creates a mast antenna with one crossbar. Origin at the mast's base.
 *
 * @param name - Object name used to find the antenna during variation.
 * @returns A group named `name`.
 */
export function createAntenna(name: string): THREE.Group {
  const group = new THREE.Group();
  group.name = name;

  const mast = new THREE.Mesh(G.mast, metalMaterial);
  mast.position.set(0, 1.2, 0);
  group.add(mast);

  const crossbar = new THREE.Mesh(G.crossbar, metalMaterial);
  crossbar.position.set(0, 1.9, 0);
  group.add(crossbar);

  seat(group);
  return group;
}

/**
 * Creates a tilted rooftop solar array on two legs. Origin at the base
 * plane under the panel.
 *
 * @param name - Object name used to find the array during variation.
 * @returns A group named `name`.
 */
export function createSolarArray(name: string): THREE.Group {
  const group = new THREE.Group();
  group.name = name;

  const panel = new THREE.Mesh(G.solarPanel, solarMaterial);
  panel.position.set(0, 0.5, 0);
  panel.rotation.x = -0.38; // Tip the +Z (south) edge up toward the sky.
  group.add(panel);

  for (const x of [-0.6, 0.6]) {
    const leg = new THREE.Mesh(G.solarLeg, metalMaterial);
    leg.position.set(x, 0.25, 0.3);
    group.add(leg);
  }

  seat(group);
  return group;
}

/**
 * Creates a rounded roof ventilator dome on a low curb. Origin at the
 * curb's base.
 *
 * @param name - Object name used to find the dome during variation.
 * @returns A group named `name`.
 */
export function createRoofDome(name: string): THREE.Group {
  const group = new THREE.Group();
  group.name = name;

  const curb = new THREE.Mesh(G.domeCurb, metalMaterial);
  curb.position.set(0, 0.07, 0);
  group.add(curb);

  const dome = new THREE.Mesh(G.dome, metalMaterial);
  dome.position.set(0, 0.14, 0);
  group.add(dome);

  seat(group);
  return group;
}

/**
 * Creates a cowl exhaust fan for industrial roofs. Origin at the fan's
 * base.
 *
 * @param name - Object name used to find the fan during variation.
 * @returns A group named `name`.
 */
export function createExhaustFan(name: string): THREE.Group {
  const group = new THREE.Group();
  group.name = name;

  const drum = new THREE.Mesh(G.fanDrum, metalMaterial);
  drum.position.set(0, 0.15, 0);
  group.add(drum);

  const cowl = new THREE.Mesh(G.fanCowl, unitMaterial);
  cowl.position.set(0, 0.38, 0);
  group.add(cowl);

  seat(group);
  return group;
}

/**
 * Creates a civic cupola: a small square turret with a pyramid cap, the
 * silhouette marker for utility offices. Origin at the turret's base.
 *
 * @param name - Object name used to find the cupola during variation.
 * @returns A group named `name`.
 */
export function createCupola(name: string): THREE.Group {
  const group = new THREE.Group();
  group.name = name;

  const turret = new THREE.Mesh(G.cupolaTurret, buildingMaterial);
  turret.position.set(0, 0.35, 0);
  group.add(turret);

  const cap = new THREE.Mesh(G.cupolaCap, roofMaterial);
  cap.position.set(0, 1.0, 0);
  cap.rotation.y = Math.PI / 4; // Align the pyramid edges with the turret.
  group.add(cap);

  seat(group);
  return group;
}

/**
 * Creates a front-slope dormer: a cream box with a mini pyramid cap and a
 * glazed pane facing +Z. The caller sinks the dormer into the host roof so
 * no gap shows. Origin at the dormer body's base.
 *
 * @param name - Object name used to find the dormer during variation.
 * @returns A group named `name`.
 */
export function createDormer(name: string): THREE.Group {
  const group = new THREE.Group();
  group.name = name;

  const body = new THREE.Mesh(G.dormerBody, buildingMaterial);
  body.position.set(0, 0.4, 0);
  group.add(body);

  const cap = new THREE.Mesh(G.dormerCap, roofMaterial);
  cap.position.set(0, 1.01, 0);
  cap.rotation.y = Math.PI / 4;
  group.add(cap);

  const pane = new THREE.Mesh(G.dormerPane, windowMaterial);
  pane.position.set(0, 0.42, 0.42);
  pane.castShadow = false;
  pane.receiveShadow = false;
  group.add(pane);

  seat(group);
  return group;
}

/**
 * Creates a window flower box: a wood trough with a shrub top. Origin at
 * the trough's base.
 *
 * @param name - Object name used to find the box during variation.
 * @returns A group named `name`.
 */
export function createFlowerBox(name: string): THREE.Group {
  const group = new THREE.Group();
  group.name = name;

  const trough = new THREE.Mesh(G.flowerTrough, trunkMaterial);
  trough.position.set(0, 0.13, 0);
  group.add(trough);

  const shrub = new THREE.Mesh(G.flowerShrub, greensMaterial);
  shrub.position.set(0, 0.34, 0);
  group.add(shrub);

  seat(group);
  return group;
}

// ---------------------------------------------------------------------------
// Signage and civic markers
// ---------------------------------------------------------------------------

/**
 * Creates a projecting blade sign: a metal arm standing perpendicular to
 * the host wall with a coloured panel hanging from its outer end. The
 * caller places the group on the facade; the arm extends along +Z.
 *
 * @param name - Object name used to find the sign during variation.
 * @param panelMaterial - Per-instance recoloured panel material.
 * @returns A group named `name`.
 */
export function createBladeSign(
  name: string,
  panelMaterial: THREE.Material
): THREE.Group {
  const group = new THREE.Group();
  group.name = name;

  const arm = new THREE.Mesh(G.bladeArm, metalMaterial);
  arm.position.set(0, 0, 0.4);
  group.add(arm);

  const panel = new THREE.Mesh(G.bladePanel, panelMaterial);
  panel.position.set(0, -0.55, 0.68);
  group.add(panel);

  seat(group);
  return group;
}

/**
 * Clones the shared sign material and shifts its hue within the warm
 * amber range — the same discipline every category's signage variation
 * follows — so one building's colour never leaks to another.
 *
 * @param hueShift - Hue offset in turns added to the sign amber.
 * @returns A fresh material instance owned by the caller.
 */
export function warmSignClone(hueShift: number): THREE.MeshStandardMaterial {
  const varied = signMaterial.clone();
  const hsl = { h: 0, s: 0, l: 0 };
  varied.color.getHSL(hsl);
  varied.color.setHSL((hsl.h + hueShift) % 1, 0.85, 0.6);
  return varied;
}

/** Warm banner colours flagpoles pick from (palette tokens). */
export const BANNER_COLORS: readonly number[] = [
  ACCENT_SIGN,
  ACCENT_MEDICAL,
  ACCENT_WINDOW,
];

/** Banner cloth material for one flagpole, from a palette token. */
function bannerMaterial(color: number): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: ACCENT_ROUGHNESS,
    metalness: ACCENT_METALNESS,
  });
}

/**
 * Creates a flagpole with a coloured banner. Origin at the pole's base.
 *
 * @param name - Object name used to find the pole during variation.
 * @param bannerColor - Palette token hex for the banner cloth.
 * @returns A group named `name`.
 */
export function createFlagpole(name: string, bannerColor: number): THREE.Group {
  const group = new THREE.Group();
  group.name = name;

  const pole = new THREE.Mesh(G.flagPole, metalMaterial);
  pole.position.set(0, 1.7, 0);
  group.add(pole);

  const banner = new THREE.Mesh(G.flagBanner, bannerMaterial(bannerColor));
  banner.position.set(0.45, 2.95, 0);
  group.add(banner);

  seat(group);
  return group;
}

/**
 * Creates a floodlight pole with a tilted lamp head. Origin at the pole's
 * base; the head tips toward local +Z.
 *
 * @param name - Object name used to find the light during variation.
 * @returns A group named `name`.
 */
export function createFloodlight(name: string): THREE.Group {
  const group = new THREE.Group();
  group.name = name;

  const pole = new THREE.Mesh(G.floodPole, metalMaterial);
  pole.position.set(0, 1.8, 0);
  group.add(pole);

  const head = new THREE.Mesh(G.floodHead, lampMaterial);
  head.position.set(0, 3.55, 0.12);
  head.rotation.x = 0.5;
  group.add(head);

  seat(group);
  return group;
}

/**
 * Creates a small warning beacon: a glowing red block that seats on top
 * of a stack or mast. Origin at the beacon's base.
 *
 * @param name - Object name used to find the beacon during variation.
 * @returns A mesh named `name`.
 */
export function createBeacon(name: string): THREE.Mesh {
  const beacon = new THREE.Mesh(G.beaconBlock, beaconMaterial);
  beacon.name = name;
  beacon.castShadow = false;
  beacon.receiveShadow = false;
  return beacon;
}

/**
 * Creates a stop-side kiosk: a wood cabinet with a roof slab and a
 * poster panel facing +Z. Origin at the cabinet's base.
 *
 * @param name - Object name used to find the kiosk during variation.
 * @returns A group named `name`.
 */
export function createKiosk(name: string): THREE.Group {
  const group = new THREE.Group();
  group.name = name;

  const cabinet = new THREE.Mesh(G.kioskCabinet, trunkMaterial);
  cabinet.position.set(0, 0.575, 0);
  group.add(cabinet);

  const cap = new THREE.Mesh(G.kioskCap, roofMaterial);
  cap.position.set(0, 1.19, 0);
  group.add(cap);

  const poster = new THREE.Mesh(G.kioskPoster, signMaterial);
  poster.position.set(0, 0.7, 0.4);
  poster.castShadow = false;
  poster.receiveShadow = false;
  group.add(poster);

  seat(group);
  return group;
}

/**
 * Creates a storefront produce stand: a wood-topped table carrying two
 * crates of greens and a crate of ripe accent-coloured produce. Origin at
 * the ground under the table.
 *
 * @param name - Object name used to find the stand during variation.
 * @returns A group named `name`.
 */
export function createProduceStand(name: string): THREE.Group {
  const group = new THREE.Group();
  group.name = name;

  for (const x of [-0.5, 0.5]) {
    const leg = new THREE.Mesh(G.standLeg, trunkMaterial);
    leg.position.set(x, 0.275, 0);
    group.add(leg);
  }

  const top = new THREE.Mesh(G.standTop, trunkMaterial);
  top.position.set(0, 0.6, 0);
  group.add(top);

  const greens = new THREE.Mesh(G.produceCrate, greensMaterial);
  greens.position.set(-0.28, 0.78, 0);
  group.add(greens);

  const ripe = new THREE.Mesh(G.produceCrate, signMaterial);
  ripe.position.set(0.28, 0.78, 0);
  group.add(ripe);

  seat(group);
  return group;
}
