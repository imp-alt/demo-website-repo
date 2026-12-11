import { describe, it, expect } from "vitest";
import * as THREE from "three";
import {
  addGeneratedBuildings,
  createPlacementMesh,
  varyPlacementMesh,
} from "../../src/buildings/placement-meshes.js";
import { addWorldDetailProps } from "../../src/world/detail/index.js";
import type { BuildingPlacement } from "../../src/world/generation/types.js";
import type { DistrictKind } from "../../src/world/districts/types.js";
import type { GeneratedDistrict } from "../../src/world/generation/types.js";

/** Every generated building category this repo knows how to vary. */
const BUILDING_TYPES = [
  "house",
  "restaurant",
  "grocery",
  "office",
  "factory",
  "warehouse",
  "school",
  "medical",
  "recreation",
  "waste",
  "transit",
  "municipal",
] as const;

function makePlacement(
  id: string,
  type: string,
  districtId = "d0"
): BuildingPlacement {
  return { id, type, position: { x: 0, y: 0, z: 0 }, districtId };
}

function makeDistrict(id: string, kind: DistrictKind): GeneratedDistrict {
  return {
    id,
    kind,
    bounds: { minX: 0, maxX: 100, minZ: 0, maxZ: 100 },
  };
}

const round = (n: number): number => Math.round(n * 1e6) / 1e6;

/**
 * Serialises an object subtree into comparable text: every node's name,
 * transform, geometry shape, and material colour. Two subtrees produce the
 * same snapshot exactly when they render the same picture.
 */
function snapshot(root: THREE.Object3D): string {
  const lines: string[] = [];
  root.updateMatrixWorld(true);
  root.traverse((node) => {
    const parts = [
      node.name || node.type,
      `p=${round(node.position.x)},${round(node.position.y)},${round(node.position.z)}`,
      `s=${round(node.scale.x)},${round(node.scale.y)},${round(node.scale.z)}`,
      `r=${round(node.rotation.x)},${round(node.rotation.y)},${round(node.rotation.z)}`,
    ];
    if (node instanceof THREE.Mesh) {
      const geometry = node.geometry as THREE.BufferGeometry & {
        parameters?: Record<string, unknown>;
      };
      // Primitive-parameter geometries (box, cylinder, cone, sphere) carry
      // their shape in plain numbers; composite parameters such as a shape
      // outline embed per-instance uuids, so only numeric params compare.
      const params = geometry.parameters;
      const simple =
        params !== undefined &&
        Object.values(params).every((value) => typeof value === "number");
      parts.push(
        `g=${geometry.type}${simple ? `(${JSON.stringify(params)})` : ""}`
      );
      const material = node.material as THREE.MeshStandardMaterial;
      parts.push(
        `m=${material.color ? material.color.getHexString() : "none"}`
      );
    }
    lines.push(parts.join("|"));
  });
  return lines.join("\n");
}

/** Collects every descendant name under `root`, prefixed matches included. */
function collectNames(root: THREE.Object3D): Set<string> {
  const names = new Set<string>();
  root.traverse((node) => {
    if (node.name) {
      names.add(node.name);
    }
  });
  return names;
}

/** Builds one varied mesh exactly the way addGeneratedBuildings does. */
function buildVaried(placement: BuildingPlacement): THREE.Group {
  // createPlacementMesh derives its own seed from the placement id; the
  // vary pass reads the same seed, so two builds reproduce one picture.
  const mesh = createPlacementMesh(placement);
  varyPlacementMesh(mesh, placement);
  return mesh;
}

describe("seeded building variation", () => {
  it.each(BUILDING_TYPES)("varies %s deterministically", (type) => {
    const placement = makePlacement(`${type}-det`, type);
    const first = snapshot(buildVaried(placement));
    const second = snapshot(buildVaried(placement));
    expect(first).toEqual(second);
  });

  it.each(BUILDING_TYPES)(
    "gives %s distinguishable results across seeds",
    (type) => {
      const seen = new Set<string>();
      for (let seed = 1; seed <= 16; seed++) {
        const placement = makePlacement(`${type}-${seed}`, type);
        seen.add(snapshot(buildVaried(placement)));
      }
      expect(seen.size).toBeGreaterThanOrEqual(2);
    }
  );
});

describe("per-category accessories appear across seeds", () => {
  /** Unions the child names over a seed range, asserting coverage. */
  function namesOverSeeds(type: string, count = 24): Set<string> {
    const union = new Set<string>();
    for (let seed = 1; seed <= count; seed++) {
      const placement = makePlacement(`${type}-acc-${seed}`, type);
      for (const name of collectNames(buildVaried(placement))) {
        union.add(name);
      }
    }
    return union;
  }

  it("seeds house dormers and extra chimneys", () => {
    const names = namesOverSeeds("house");
    expect([...names].some((n) => n.startsWith("house-dormer"))).toBe(true);
    expect([...names].some((n) => n.startsWith("house-chimney-extra"))).toBe(
      true
    );
  });

  it("mounts restaurant and grocery blade signage", () => {
    expect(
      [...namesOverSeeds("restaurant")].some((n) =>
        n.startsWith("restaurant-blade")
      )
    ).toBe(true);
    const grocery = namesOverSeeds("grocery");
    expect(
      [...grocery].some((n) => n.startsWith("grocery-blade")) ||
        [...grocery].some((n) => n.startsWith("grocery-stand"))
    ).toBe(true);
  });

  it("dresses office roofs with mechanical plant", () => {
    const names = namesOverSeeds("office");
    const families = [
      "office-clutter-ac",
      "office-clutter-tank",
      "office-clutter-antenna",
      "office-clutter-solar",
    ].filter((prefix) => [...names].some((n) => n.startsWith(prefix)));
    expect(families.length).toBeGreaterThanOrEqual(2);
  });

  it.each([
    ["factory", "factory-fan"],
    ["warehouse", "warehouse-dome"],
    ["medical", "medical-clutter-ac"],
    ["school", "school-flag"],
    ["recreation", "recreation-light"],
    ["waste", "waste-beacon"],
    ["transit", "transit-kiosk"],
    ["municipal", "municipal-cupola"],
  ])("raises %s accessories (%s)", (type, prefix) => {
    const names = namesOverSeeds(type);
    expect([...names].some((n) => n.startsWith(prefix))).toBe(true);
  });
});

describe("district-aware environmental detail", () => {
  function buildWithDistrict(
    placement: BuildingPlacement,
    kind: DistrictKind
  ): THREE.Group {
    const scene = new THREE.Scene();
    const group = addGeneratedBuildings(
      scene,
      [placement],
      [makeDistrict("d0", kind)]
    );
    return group.children[0] as THREE.Group;
  }

  const propPrefixes = (mesh: THREE.Group): string[] =>
    [...collectNames(mesh)].filter((n) => n.startsWith("detail-")).sort();

  it("gives commercial and industrial streets different vocabularies", () => {
    const commercial = buildWithDistrict(
      makePlacement("frontage", "grocery"),
      "commercial"
    );
    const industrial = buildWithDistrict(
      makePlacement("yard", "warehouse"),
      "industrial"
    );
    const commercialProps = propPrefixes(commercial);
    const industrialProps = propPrefixes(industrial);
    expect(commercialProps.length).toBeGreaterThan(0);
    expect(industrialProps.length).toBeGreaterThan(0);
    expect(commercialProps).not.toEqual(industrialProps);
    expect(commercialProps.some((n) => n.includes("sandwich-board"))).toBe(
      true
    );
    expect(
      industrialProps.some((n) => n.includes("crate") || n.includes("drum"))
    ).toBe(true);
  });

  it.each(["residential", "park", "public"])(
    "dresses %s neighbourhoods with props too",
    (kind) => {
      const mesh = buildWithDistrict(
        makePlacement(`yard-${kind}`, "house"),
        kind
      );
      expect(propPrefixes(mesh).length).toBeGreaterThan(0);
    }
  );

  it("keeps props deterministic and non-stacking across passes", () => {
    const first = buildWithDistrict(
      makePlacement("stable", "house"),
      "residential"
    );
    const second = buildWithDistrict(
      makePlacement("stable", "house"),
      "residential"
    );
    expect(snapshot(first)).toEqual(snapshot(second));

    // A second dressing pass replaces rather than stacks props.
    addWorldDetailProps(first, {
      placementId: "stable",
      districtKind: "residential",
    });
    expect(propPrefixes(first).length).toEqual(propPrefixes(second).length);
  });

  it("falls back to the building family's kind without a district table", () => {
    const scene = new THREE.Scene();
    const group = addGeneratedBuildings(scene, [
      makePlacement("no-district", "house"),
    ]);
    expect(
      propPrefixes(group.children[0] as THREE.Group).length
    ).toBeGreaterThan(0);
  });
});
