import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { CitizenCrowdRenderer } from "../../src/render/crowd.js";
import {
  GROUND_MAX_TILT,
  groundToTerrain,
} from "../../src/render/animation/index.js";
import { createLiveWorld } from "../../src/sim/live-world.js";
import { createTerrainQueries } from "../../src/world/terrain/index.js";
import {
  TRAIN_MESH_Y_OFFSET,
  VEHICLE_MESH_Y_OFFSET,
  buildSceneContent,
} from "../../src/views/live/scene-content.js";
import type { LiveWorld } from "../../src/sim/live-world.js";
import type { Position } from "../../src/core/types/index.js";

/**
 * Grounding contract for every moving entity: the rendered mesh rests at
 * `bodyOffset + heightAt(renderedXZ)` — sampled fresh at the interpolated
 * position, never from the simulation's own y — and tilts with the local
 * surface tangent within the shared clamp.
 *
 * Seeds 19, 18, and 29 were verified (by measured relief and mean gradient
 * over the generated grid) to produce strongly hilly scale-city terrain with
 * full fleets: shuttles, a bus route, and three rail lines with six trains.
 */
const HILLY_SEEDS = [19, 18, 29];
const POPULATION = 24;
const GROUNDING_TOLERANCE = 0.3;

/** World + terrain query surface for one hilly seed. */
function hillyWorld(seed: number): {
  world: LiveWorld;
  heightAt: (x: number, z: number) => number;
} {
  const world = createLiveWorld({ seed, population: POPULATION });
  // Same bilinear query surface the live scene builds over the generated grid.
  const heightAt = createTerrainQueries(world.scaleWorld.city.terrain).heightAt;
  return { world, heightAt };
}

/** Terrain relief spanned by a list of samples, proving tests are not flat. */
function reliefOf(
  points: readonly Position[],
  heightAt: (x: number, z: number) => number
): number {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const p of points) {
    const h = heightAt(p.x, p.z);
    min = Math.min(min, h);
    max = Math.max(max, h);
  }
  return max - min;
}

/** Heading from two consecutive rendered samples, mirroring the view loop. */
function headingBetween(from: Position, to: Position): number | null {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  if (Math.hypot(dx, dz) < 1e-3) {
    return null;
  }
  return Math.atan2(dx, dz);
}

interface FleetSample {
  readonly id: string;
  readonly position: Position;
}

/** Advances a system in half-second steps, sampling render interpolation. */
function sampleFleet(
  ids: readonly string[],
  advance: (dt: number) => void,
  render: (id: string, alpha: number) => Position | null,
  steps: number
): FleetSample[] {
  const samples: FleetSample[] = [];
  for (let step = 0; step < steps; step++) {
    advance(0.5);
    for (const id of ids) {
      for (const alpha of [0, 0.25, 0.5, 0.75, 1]) {
        const position = render(id, alpha);
        if (position) {
          samples.push({ id, position });
        }
      }
    }
  }
  return samples;
}

describe("citizen grounding", () => {
  it.each(HILLY_SEEDS)(
    "rests every visible crowd instance on the terrain surface (seed %i)",
    (seed) => {
      const { world, heightAt } = hillyWorld(seed);
      // Pick a dense cluster so one overhead camera sees many citizens.
      const citizens = world.populationSim.citizens;
      const cx =
        citizens.reduce((s, c) => s + c.position.x, 0) / citizens.length;
      const cz =
        citizens.reduce((s, c) => s + c.position.z, 0) / citizens.length;
      const nearby = citizens.filter(
        (c) => Math.hypot(c.position.x - cx, c.position.z - cz) <= 140
      );
      expect(
        nearby.length,
        "cluster around the centroid"
      ).toBeGreaterThanOrEqual(10);

      const scene = new THREE.Scene();
      const renderer = new CitizenCrowdRenderer(scene, nearby, {
        elevationAt: heightAt,
      });
      const camera = new THREE.PerspectiveCamera(70, 1, 0.1, 2000);
      camera.position.set(cx, 600, cz);
      camera.lookAt(cx, 0, cz);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      renderer.update(camera, "full", { animatePoses: false });

      const instanced = scene.children.find(
        (child) => child instanceof THREE.InstancedMesh
      ) as THREE.InstancedMesh;
      expect(instanced).toBeDefined();

      let checked = 0;
      let worst = 0;
      const matrix = new THREE.Matrix4();
      const position = new THREE.Vector3();
      const quaternion = new THREE.Quaternion();
      const scale = new THREE.Vector3();
      for (let slot = 0; slot < instanced.count; slot++) {
        instanced.getMatrixAt(slot, matrix);
        matrix.decompose(position, quaternion, scale);
        if (scale.x === 0) {
          continue; // parked hidden instance
        }
        const surface = heightAt(position.x, position.z);
        const error = Math.abs(position.y - (surface + 0.8));
        worst = Math.max(worst, error);
        expect(
          error,
          `citizen slot ${slot} floats or sinks`
        ).toBeLessThanOrEqual(GROUNDING_TOLERANCE);
        checked++;
      }
      expect(checked).toBeGreaterThanOrEqual(10);
      // The cluster must straddle real relief, not a flat plain.
      expect(
        reliefOf(
          nearby.map((c) => c.position),
          heightAt
        )
      ).toBeGreaterThan(GROUNDING_TOLERANCE);
    }
  );
});

describe("vehicle and bus grounding", () => {
  it.each(HILLY_SEEDS)(
    "keeps shuttles and the bus on the surface with tangent tilt (seed %i)",
    (seed) => {
      const { world, heightAt } = hillyWorld(seed);
      const vehicleIds = world.vehicleSystem.listVehicleIds();
      const busIds = world.transitSystem.listBusIds();
      expect(vehicleIds.length).toBeGreaterThan(0);

      const samples = sampleFleet(
        vehicleIds,
        (dt) => world.vehicleSystem.advance(dt),
        (id, alpha) => world.vehicleSystem.renderPosition(id, alpha),
        40
      );
      const busSamples = sampleFleet(
        busIds,
        (dt) => world.transitSystem.advance(dt),
        (id, alpha) => world.transitSystem.renderPosition(id, alpha),
        40
      );
      const all = [...samples, ...busSamples];
      expect(all.length).toBeGreaterThan(20);

      let worstOldFormula = 0;
      let worstGrounded = 0;
      let tilted = 0;
      let previousByFleet = new Map<string, Position>();
      for (const sample of all) {
        const previous = previousByFleet.get(sample.id);
        previousByFleet.set(sample.id, sample.position);
        const yaw = previous ? headingBetween(previous, sample.position) : null;
        const pose = groundToTerrain(
          sample.position,
          heightAt,
          VEHICLE_MESH_Y_OFFSET,
          yaw
        );
        // Grounded rest height: exactly the fresh terrain sample plus offset.
        const surface = heightAt(sample.position.x, sample.position.z);
        const groundedError = Math.abs(
          pose.y - (surface + VEHICLE_MESH_Y_OFFSET)
        );
        worstGrounded = Math.max(worstGrounded, groundedError);
        expect(groundedError).toBeLessThanOrEqual(GROUNDING_TOLERANCE);

        // The retired formula added the terrain-lifted sim y on top of a
        // fresh sample; on this hilly seed it must miss the surface badly,
        // proving the test exercises the double-lift failure mode.
        const oldFormulaError = Math.abs(
          sample.position.y +
            VEHICLE_MESH_Y_OFFSET +
            surface -
            (surface + VEHICLE_MESH_Y_OFFSET)
        );
        worstOldFormula = Math.max(worstOldFormula, oldFormulaError);

        // Tilt follows the surface tangent and stays inside the clamp.
        expect(Math.abs(pose.pitch)).toBeLessThanOrEqual(
          GROUND_MAX_TILT + 1e-9
        );
        expect(Math.abs(pose.roll)).toBeLessThanOrEqual(GROUND_MAX_TILT + 1e-9);
        if (Math.abs(pose.pitch) + Math.abs(pose.roll) > 1e-6) {
          tilted++;
        }
      }
      expect(worstGrounded).toBeLessThanOrEqual(GROUNDING_TOLERANCE);
      expect(worstOldFormula).toBeGreaterThan(GROUNDING_TOLERANCE);
      expect(tilted, "some sample rides a gradient").toBeGreaterThan(0);
      expect(
        reliefOf(
          all.map((s) => s.position),
          heightAt
        )
      ).toBeGreaterThan(GROUNDING_TOLERANCE);
    }
  );
});

describe("train grounding", () => {
  it.each(HILLY_SEEDS)(
    "grounds trains and conforms every ballast piece (seed %i)",
    (seed) => {
      const { world, heightAt } = hillyWorld(seed);
      const trainIds = world.railSystem.listTrainIds();
      expect(trainIds.length).toBeGreaterThan(0);

      const samples = sampleFleet(
        trainIds,
        (dt) => world.railSystem.advance(dt),
        (id, alpha) => world.railSystem.renderPosition(id, alpha),
        40
      );
      expect(samples.length).toBeGreaterThan(20);

      let previousByFleet = new Map<string, Position>();
      let tilted = 0;
      for (const sample of samples) {
        const previous = previousByFleet.get(sample.id);
        previousByFleet.set(sample.id, sample.position);
        const yaw = previous ? headingBetween(previous, sample.position) : null;
        const pose = groundToTerrain(
          sample.position,
          heightAt,
          TRAIN_MESH_Y_OFFSET,
          yaw
        );
        const surface = heightAt(sample.position.x, sample.position.z);
        expect(
          Math.abs(pose.y - (surface + TRAIN_MESH_Y_OFFSET))
        ).toBeLessThanOrEqual(GROUNDING_TOLERANCE);
        if (Math.abs(pose.pitch) + Math.abs(pose.roll) > 1e-6) {
          tilted++;
        }
      }
      expect(tilted, "some train sample rides a gradient").toBeGreaterThan(0);
      expect(
        reliefOf(
          samples.map((s) => s.position),
          heightAt
        )
      ).toBeGreaterThan(GROUNDING_TOLERANCE);

      // Ballast: every vertex of every rail ribbon rests exactly at
      // heightAt + slab thickness under its own XZ (contact band mirrors the
      // road-conformity contract), and the track-direction sample spacing
      // never exceeds half a terrain cell.
      const scene = new THREE.Scene();
      buildSceneContent(scene, world, { groundSide: 1360 });
      const railGroup = scene.getObjectByName("rail-network");
      expect(railGroup).toBeDefined();

      // Mirrors the builder's grid: RAIL_BALLAST_COLUMNS=5 across the width.
      const COLUMNS = 5;
      // XZ spacing limit with headroom for float32 storage rounding.
      const MAX_SPACING = 1.001;
      let strips = 0;
      let vertices = 0;
      const p = new THREE.Vector3();
      railGroup!.traverse((node) => {
        const mesh = node as THREE.Mesh;
        if (!mesh.isMesh) {
          return;
        }
        strips++;
        const attr = mesh.geometry.getAttribute("position");
        for (let i = 0; i < attr.count; i++) {
          p.fromBufferAttribute(attr, i).applyMatrix4(mesh.matrix);
          const contact = p.y - heightAt(p.x, p.z);
          expect(contact, `${mesh.name} vertex hovers`).toBeLessThanOrEqual(
            0.15
          );
          expect(contact, `${mesh.name} vertex sinks`).toBeGreaterThanOrEqual(
            -0.01
          );
          vertices++;
        }
        // Center-column vertices trace the track alignment; consecutive
        // samples must stay within the subdivision limit horizontally.
        const midColumn = Math.floor(COLUMNS / 2);
        const rowCount = Math.ceil(attr.count / COLUMNS);
        for (let r = 0; r + 1 < rowCount; r++) {
          const aIdx = r * COLUMNS + midColumn;
          const bIdx = (r + 1) * COLUMNS + midColumn;
          if (bIdx >= attr.count) continue;
          p.fromBufferAttribute(attr, aIdx);
          const q = new THREE.Vector3().fromBufferAttribute(attr, bIdx);
          expect(
            Math.hypot(p.x - q.x, p.z - q.z),
            `${mesh.name} row spacing too coarse`
          ).toBeLessThanOrEqual(MAX_SPACING);
        }
      });
      expect(strips).toBeGreaterThan(0);
      // Every chord contributed a full grid of vertices.
      let requiredVertices = 0;
      for (const lineId of world.railSystem.listLineIds()) {
        const line = world.railSystem.lineOf(lineId);
        for (const leg of line?.legPaths ?? []) {
          for (let i = 0; i + 1 < leg.length; i++) {
            const dxChord = leg[i + 1].x - leg[i].x;
            const dzChord = leg[i + 1].z - leg[i].z;
            const chordLength = Math.hypot(dxChord, dzChord);
            // Zero-length chords are skipped by the builder, matching here.
            if (chordLength === 0) {
              continue;
            }
            const rows = Math.max(1, Math.ceil(chordLength));
            requiredVertices += (rows + 1) * COLUMNS;
          }
        }
      }
      expect(vertices).toBe(requiredVertices);
    }
  );
});

describe("mid-tick terrain re-sample", () => {
  it("tracks the interpolated XZ instead of snapping to tick positions", () => {
    const { world, heightAt } = hillyWorld(19);
    const id = world.vehicleSystem.listVehicleIds()[0];
    world.vehicleSystem.advance(0.5);

    const start = world.vehicleSystem.renderPosition(id, 0)!;
    const end = world.vehicleSystem.renderPosition(id, 1)!;
    expect(Math.hypot(end.x - start.x, end.z - start.z)).toBeGreaterThan(0.5);

    // Mid-tick the rendered XZ sits between the tick snapshots; the grounded
    // Y must equal the fresh terrain sample there, not either tick's value.
    for (const alpha of [0.25, 0.5, 0.75]) {
      const mid = world.vehicleSystem.renderPosition(id, alpha)!;
      const pose = groundToTerrain(mid, heightAt, VEHICLE_MESH_Y_OFFSET, null);
      expect(pose.y).toBeCloseTo(
        heightAt(mid.x, mid.z) + VEHICLE_MESH_Y_OFFSET,
        9
      );
      // Interpolated XZ really is between the ticks (Y is not lagging a tick).
      const progress =
        ((mid.x - start.x) * (end.x - start.x) +
          (mid.z - start.z) * (end.z - start.z)) /
        ((end.x - start.x) ** 2 + (end.z - start.z) ** 2);
      expect(progress).toBeCloseTo(alpha, 6);
    }
  });
});
