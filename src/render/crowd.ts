import * as THREE from "three";
import type { Citizen } from "../core/types/index.js";
import {
  advanceCitizenPose,
  createCitizenPoseState,
  type CitizenPoseState,
} from "./animation/index.js";
import {
  FrustumCuller,
  InstancedEntityBatch,
  selectLodTier,
} from "./perf/index.js";
import type { AdaptiveLevel } from "./perf/frame-budget.js";

/**
 * Render distance per adaptive level, in world units from the camera. The
 * LOD convention never draws beyond tier 2 (150 units); a lower level just
 * cuts the radius earlier so fewer instances are touched per frame.
 */
const RENDER_DISTANCE_BY_LEVEL: Record<AdaptiveLevel, number> = {
  full: 150,
  reduced: 90,
  minimal: 45,
};

/** Capsule body matching the reference citizen mesh (radius 0.3, body 1.0). */
const CITIZEN_GEOMETRY = new THREE.CapsuleGeometry(0.3, 1.0, 4, 2);

/** Vertical offset putting the capsule's bottom on the ground plane. */
const GROUND_OFFSET_Y = 0.8;

/** Golden-ratio hue spread: distinct neighbours without random flicker. */
const HUE_STEP = 0.6180339887498949;

export interface CrowdRendererOptions {
  /** Slots reserved up front; the batch doubles its reservation when exceeded. */
  readonly capacity?: number;
  /**
   * Terrain elevation at a world position. When present every instance rests
   * on the rendered landscape instead of the datum plane; absent, the crowd
   * keeps its classic flat-ground behaviour.
   */
  readonly elevationAt?: (x: number, z: number) => number;
}

/** Per-sweep refresh options. */
export interface CrowdUpdateOptions {
  /**
   * Cyclic gait poses on or off. Off (reduced motion) keeps every citizen
   * upright and bob-free; facing still follows travel because it is a static
   * orientation read from simulated movement, not an animated loop.
   */
  readonly animatePoses?: boolean;
}

/**
 * Draws a population of citizens through one instanced batch.
 *
 * One shared geometry and material back every citizen — colour comes from a
 * per-instance tint derived from the citizen's appearance seed — and each
 * frame only visible, in-range citizens get a matrix write. Visibility is
 * gated by camera distance band (`selectLodTier` semantics), the frame
 * budget's adaptive level, and a frustum test; anything else is parked at
 * zero scale so the GPU skips it without changing the batch's live count.
 *
 * Citizens move on simulation ticks, not frames: between ticks their cached
 * transform is still valid, so unchanged, still-visible citizens cost no
 * buffer writes at all.
 *
 * Gait comes from {@link advanceCitizenPose}: stride phase advances only with
 * walked distance, so a walk reads as heading, forward lean, and a small bob,
 * and a citizen that stops settles onto one final neutral write. With the
 * simulation paused nothing moves and no pose changes — the crowd never runs
 * a decorative loop of its own.
 */
export class CitizenCrowdRenderer {
  private readonly citizens: readonly Citizen[];
  /** Terrain elevation under each citizen, or undefined on flat ground. */
  private readonly elevationAt: ((x: number, z: number) => number) | undefined;
  private readonly batch: InstancedEntityBatch;
  private readonly culler = new FrustumCuller();
  /** Per-citizen cache of the last written visibility and position. */
  private readonly writtenVisible: boolean[];
  private readonly writtenX: number[];
  private readonly writtenZ: number[];
  /** Per-citizen gait state: accumulated stride phase and held heading. */
  private readonly poses: CitizenPoseState[];
  /** True while the last sweep counted the citizen as actually moving. */
  private readonly moving: boolean[];

  constructor(
    scene: THREE.Scene,
    citizens: readonly Citizen[],
    options: CrowdRendererOptions = {}
  ) {
    this.citizens = citizens;
    this.elevationAt = options.elevationAt;

    const material = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.6,
      metalness: 0.0,
    });
    // Growth replaces the batch mesh; the holder tracks whichever mesh is
    // currently attached so the replacement can take its place immediately.
    const attached: { mesh: THREE.InstancedMesh | null } = { mesh: null };
    this.batch = new InstancedEntityBatch(CITIZEN_GEOMETRY, material, {
      capacity: options.capacity ?? Math.max(16, citizens.length),
      onGrow: (mesh) => {
        if (attached.mesh !== null) {
          scene.remove(attached.mesh);
        }
        scene.add(mesh);
        attached.mesh = mesh;
      },
    });
    attached.mesh = this.batch.mesh;
    scene.add(this.batch.mesh);

    const color = new THREE.Color();
    citizens.forEach((citizen, index) => {
      this.batch.add(citizen.id);
      const seed =
        (citizen as { identity?: { appearanceSeed: number } }).identity
          ?.appearanceSeed ?? index;
      color.setHSL((seed * HUE_STEP) % 1, 0.45, 0.55);
      this.batch.setColor(citizen.id, color);
      this.batch.place(citizen.id, {
        x: citizen.position.x,
        y:
          citizen.position.y + GROUND_OFFSET_Y + this.groundY(citizen.position),
        z: citizen.position.z,
      });
    });

    this.writtenVisible = citizens.map(() => true);
    this.writtenX = citizens.map((c) => c.position.x);
    this.writtenZ = citizens.map((c) => c.position.z);
    this.poses = citizens.map(() => createCitizenPoseState());
    this.moving = citizens.map(() => false);
  }

  /** Number of citizens held by the batch. */
  get liveCount(): number {
    return this.batch.liveCount;
  }

  /** Terrain lift at a citizen's position; zero without an elevation provider. */
  private groundY(citizenPosition: {
    x: number;
    y: number;
    z: number;
  }): number {
    if (this.elevationAt === undefined) {
      return 0;
    }
    return this.elevationAt(citizenPosition.x, citizenPosition.z);
  }

  /**
   * Refreshes instance transforms for the current camera and adaptive level.
   * Call once per rendered frame after the camera has moved.
   */
  update(
    camera: THREE.PerspectiveCamera,
    level: AdaptiveLevel,
    options: CrowdUpdateOptions = {}
  ): void {
    const animatePoses = options.animatePoses ?? true;
    this.culler.update(camera);
    const maxDistance = RENDER_DISTANCE_BY_LEVEL[level];
    const maxDistanceSq = maxDistance * maxDistance;
    const cameraX = camera.position.x;
    const cameraZ = camera.position.z;

    for (let i = 0; i < this.citizens.length; i++) {
      const citizen = this.citizens[i];
      const dx = citizen.position.x - cameraX;
      const dz = citizen.position.z - cameraZ;
      const distSq = dx * dx + dz * dz;

      // Beyond the level's band the LOD convention already drops the citizen
      // (tier 2), and inside the band the frustum decides.
      const visible =
        distSq <= maxDistanceSq &&
        selectLodTier(Math.sqrt(distSq)) < 2 &&
        this.culler.isVisible(citizen.position);

      const moved =
        citizen.position.x !== this.writtenX[i] ||
        citizen.position.z !== this.writtenZ[i];

      // Skip only when nothing observable changed: identical visibility, an
      // unchanged position, and no pending settle write from a stop.
      if (visible === this.writtenVisible[i] && !moved && !this.moving[i]) {
        continue;
      }

      if (visible) {
        const pose = advanceCitizenPose(
          this.poses[i],
          citizen.position.x - this.writtenX[i],
          citizen.position.z - this.writtenZ[i],
          animatePoses
        );
        this.batch.place(
          citizen.id,
          {
            x: citizen.position.x,
            y:
              citizen.position.y +
              GROUND_OFFSET_Y +
              pose.bobY +
              this.groundY(citizen.position),
            z: citizen.position.z,
          },
          { rotationY: pose.yaw, rotationX: pose.lean }
        );
        this.moving[i] = pose.moving;
      } else {
        // Zero-scale parking hides the instance without touching live count.
        this.batch.place(citizen.id, { x: 0, y: 0, z: 0 }, { scale: 0 });
        this.moving[i] = false;
      }
      this.writtenVisible[i] = visible;
      this.writtenX[i] = citizen.position.x;
      this.writtenZ[i] = citizen.position.z;
    }
  }
}
