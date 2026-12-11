/**
 * Environmental-storytelling prop builders for the streetscape layer.
 *
 * Each builder returns one low-poly object whose origin sits at ground
 * level under the prop's centre, so the placement layer seats it with a
 * single position. Geometries and materials are module-level singletons
 * derived from palette tokens — never raw hex of their own — following the
 * repeated-sub-part rule in `src/render/geometry-conventions.ts`.
 */
import * as THREE from "three";
import {
  ACCENT_MEDICAL,
  ACCENT_SIGN,
  ACCENT_WINDOW,
  BUILDING_ROOF,
  VEGETATION_FOLIAGE,
  VEGETATION_TRUNK,
} from "../../render/palette.js";
import {
  buildingMaterial,
  signMaterial,
  trunkMaterial,
  vegetationMaterial,
} from "../../render/materials.js";

/**
 * Derives a colour hex from a palette token by shifting its HSL channels.
 * Prop tones stay inside the warm diorama palette because every one is a
 * transform of a palette token — no prop introduces a raw hex of its own.
 */
function shiftToken(token: number, satScale = 1, lightDelta = 0): number {
  const hsl = { h: 0, s: 0, l: 0 };
  new THREE.Color(token).getHSL(hsl);
  return new THREE.Color()
    .setHSL(
      hsl.h,
      Math.min(1, Math.max(0, hsl.s * satScale)),
      Math.min(1, Math.max(0, hsl.l + lightDelta))
    )
    .getHex();
}

// ---------------------------------------------------------------------------
// Shared prop materials (derived from palette tokens at module load)
// ---------------------------------------------------------------------------

/** Darker wood for crate lids and bands against the trunk brown. */
const crateSlatMaterial = new THREE.MeshStandardMaterial({
  color: shiftToken(VEGETATION_TRUNK, 0.9, -0.08),
  roughness: 0.85,
  metalness: 0.0,
});

/** Terracotta for planter pots: the roof token, deepened. */
const potMaterial = new THREE.MeshStandardMaterial({
  color: shiftToken(BUILDING_ROOF, 1, -0.05),
  roughness: 0.9,
  metalness: 0.0,
});

/** Drum body colours: oil-green, delivery-blue, and grain-gold tokens. */
const DRUM_COLORS = [VEGETATION_FOLIAGE, ACCENT_WINDOW, ACCENT_SIGN];

const drumMaterials = DRUM_COLORS.map(
  (token) =>
    new THREE.MeshStandardMaterial({
      color: token,
      roughness: 0.6,
      metalness: 0.15,
    })
);

/** Tiny flower-head colours dotting the flower beds. */
const flowerMaterials = [ACCENT_SIGN, ACCENT_MEDICAL].map(
  (token) => new THREE.MeshStandardMaterial({ color: token, roughness: 0.7 })
);

// ---------------------------------------------------------------------------
// Shared prop geometries (one upload per shape, every instance reuses)
// ---------------------------------------------------------------------------

const G = {
  crateBody: new THREE.BoxGeometry(0.8, 0.6, 0.8),
  crateLid: new THREE.BoxGeometry(0.86, 0.1, 0.86),
  drumBody: new THREE.CylinderGeometry(0.34, 0.34, 0.9, 10),
  drumRim: new THREE.CylinderGeometry(0.36, 0.36, 0.08, 10),
  planterPot: new THREE.BoxGeometry(0.7, 0.5, 0.7),
  planterShrub: new THREE.BoxGeometry(0.56, 0.46, 0.56),
  boardPanel: new THREE.BoxGeometry(0.55, 0.78, 0.06),
  boardPoster: new THREE.BoxGeometry(0.4, 0.52, 0.03),
  mailboxPost: new THREE.BoxGeometry(0.09, 0.9, 0.09),
  mailboxHead: new THREE.BoxGeometry(0.5, 0.32, 0.32),
  mailboxFlag: new THREE.BoxGeometry(0.05, 0.18, 0.05),
  bedSoil: new THREE.BoxGeometry(1.2, 0.26, 0.8),
  bedGreens: new THREE.BoxGeometry(1.02, 0.2, 0.62),
  bedFlower: new THREE.BoxGeometry(0.13, 0.13, 0.13),
  bollardPost: new THREE.CylinderGeometry(0.09, 0.11, 0.72, 6),
  bollardBand: new THREE.CylinderGeometry(0.1, 0.1, 0.12, 6),
};

/** Prop kinds and the names the placement layer gives them. */
export type DetailPropKind =
  | "crate"
  | "drum"
  | "planter"
  | "sandwich-board"
  | "mailbox"
  | "flower-bed"
  | "bollard";

/**
 * Builds one prop of `kind`, named `name`, ready to be seated at ground
 * level. Every prop pairs at least two palette-token materials so it reads
 * as a designed object, never a grey cube.
 *
 * @param name - Object name used to find the prop during cleanup.
 * @param kind - Which storytelling prop to build.
 * @param variant - Stable selector for the prop's colour/side accents.
 * @returns A group named `name` with its origin at ground level.
 */
export function createDetailProp(
  name: string,
  kind: DetailPropKind,
  variant: number
): THREE.Group {
  const group = new THREE.Group();
  group.name = name;
  switch (kind) {
    case "crate":
      buildCrate(group, variant);
      break;
    case "drum":
      buildDrum(group, variant);
      break;
    case "planter":
      buildPlanter(group);
      break;
    case "sandwich-board":
      buildSandwichBoard(group);
      break;
    case "mailbox":
      buildMailbox(group, variant);
      break;
    case "flower-bed":
      buildFlowerBed(group, variant);
      break;
    case "bollard":
      buildBollard(group);
      break;
  }
  return group;
}

/** A lidded shipping crate: trunk-brown body, darker slat lid. */
function buildCrate(group: THREE.Group, variant: number): void {
  const body = new THREE.Mesh(G.crateBody, trunkMaterial);
  body.position.set(0, 0.3, 0);
  group.add(body);

  const lid = new THREE.Mesh(G.crateLid, crateSlatMaterial);
  lid.position.set(0, 0.65, 0);
  lid.rotation.y = ((variant % 3) - 1) * 0.12; // Slightly askew, hand-stacked.
  group.add(lid);

  shade(group);
}

/** An oil drum: one of three palette-token bodies with a wood-tone rim. */
function buildDrum(group: THREE.Group, variant: number): void {
  const body = new THREE.Mesh(
    G.drumBody,
    drumMaterials[variant % drumMaterials.length]
  );
  body.position.set(0, 0.45, 0);
  group.add(body);

  const rim = new THREE.Mesh(G.drumRim, trunkMaterial);
  rim.position.set(0, 0.86, 0);
  group.add(rim);

  shade(group);
}

/** A terrace planter: terracotta pot with a clipped green shrub. */
function buildPlanter(group: THREE.Group): void {
  const pot = new THREE.Mesh(G.planterPot, potMaterial);
  pot.position.set(0, 0.25, 0);
  group.add(pot);

  const shrub = new THREE.Mesh(G.planterShrub, vegetationMaterial);
  shrub.position.set(0, 0.7, 0);
  group.add(shrub);

  shade(group);
}

/** An A-frame sandwich board: two leaning wood panels with a poster. */
function buildSandwichBoard(group: THREE.Group): void {
  const front = new THREE.Mesh(G.boardPanel, trunkMaterial);
  front.position.set(0, 0.37, 0.1);
  front.rotation.x = 0.26;
  group.add(front);

  const poster = new THREE.Mesh(G.boardPoster, signMaterial);
  poster.position.set(0, 0.42, 0.17);
  poster.rotation.x = 0.26;
  poster.castShadow = false;
  poster.receiveShadow = false;
  group.add(poster);

  const back = new THREE.Mesh(G.boardPanel, trunkMaterial);
  back.position.set(0, 0.37, -0.1);
  back.rotation.x = -0.26;
  group.add(back);

  shade(group);
}

/** A yard mailbox: wood post, cream head, accent-coloured flag. */
function buildMailbox(group: THREE.Group, variant: number): void {
  const post = new THREE.Mesh(G.mailboxPost, trunkMaterial);
  post.position.set(0, 0.45, 0);
  group.add(post);

  const head = new THREE.Mesh(G.mailboxHead, buildingMaterial);
  head.position.set(0, 1.02, 0);
  group.add(head);

  const flag = new THREE.Mesh(G.mailboxFlag, signMaterial);
  flag.position.set(0.28, 1.16, 0);
  flag.rotation.z = (variant % 2) * 0.6; // Up or half-cocked, per placement.
  group.add(flag);

  shade(group);
}

/** A raised flower bed: soil box, greens mat, two flower heads. */
function buildFlowerBed(group: THREE.Group, variant: number): void {
  const soil = new THREE.Mesh(G.bedSoil, trunkMaterial);
  soil.position.set(0, 0.13, 0);
  group.add(soil);

  const greens = new THREE.Mesh(G.bedGreens, vegetationMaterial);
  greens.position.set(0, 0.34, 0);
  group.add(greens);

  const offsets = [-0.3, 0.3];
  for (const [i, x] of offsets.entries()) {
    const flower = new THREE.Mesh(
      G.bedFlower,
      flowerMaterials[(variant + i) % flowerMaterials.length]
    );
    flower.position.set(x, 0.5, 0);
    group.add(flower);
  }

  shade(group);
}

/** A street bollard: warm post with an accent band near the top. */
function buildBollard(group: THREE.Group): void {
  const post = new THREE.Mesh(G.bollardPost, trunkMaterial);
  post.position.set(0, 0.36, 0);
  group.add(post);

  const band = new THREE.Mesh(G.bollardBand, signMaterial);
  band.position.set(0, 0.6, 0);
  group.add(band);

  shade(group);
}

/** Small props belong to the village-scale shadow pass, never the city's. */
function shade(group: THREE.Group): void {
  group.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.castShadow = false;
      child.receiveShadow = true;
    }
  });
}
