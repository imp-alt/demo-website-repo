import * as THREE from "three";
import type { Citizen } from "../core/types/index.js";
import {
  advanceCitizenPose,
  createCitizenPoseState,
  advanceCitizenIdle,
  createCitizenIdleState,
  type CitizenPoseState,
  type CitizenIdleState,
} from "./animation/index.js";
import {
  resolveCitizenAppearance,
  citizenRandomSeed,
  type CitizenArchetype,
} from "./citizen-appearance.js";
import {
  CITIZEN_BODY_PARTS,
  CITIZEN_BODY_DIMENSIONS as DIM,
  getCitizenPartGeometry,
  getCitizenPartColor,
  type CitizenBodyPart,
} from "./citizen-body.js";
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

/** Name prefix of every crowd instanced mesh; scenes find parts by name. */
export const CROWD_MESH_NAME_PREFIX = "citizen-crowd:";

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
   * upright and swing-free; facing still follows travel because it is a
   * static orientation read from simulated movement, not an animated loop.
   * Idle choreography is suppressed by the same flag.
   */
  readonly animatePoses?: boolean;
  /**
   * Current simulated time in seconds, the only driver of idle motion.
   * Absent (or frozen) means no idle updates: a paused simulation must
   * never run a decorative loop, so callers advance this from the tick
   * count, not from wall-clock time.
   */
  readonly simTime?: number;
}

/** Scratch quaternion for composing one part matrix; sweeps are sequential. */
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _axisY = new THREE.Vector3(0, 1, 0);
const _axisX = new THREE.Vector3(1, 0, 0);
const _vec = new THREE.Vector3();
const _scale = new THREE.Vector3();
const _mat = new THREE.Matrix4();
const _matB = new THREE.Matrix4();
const _matRoot = new THREE.Matrix4();
const _matUpper = new THREE.Matrix4();
const _hiddenMatrix = new THREE.Matrix4().makeScale(0, 0, 0);

/** Per-citizen resolved appearance, cached at construction. */
interface CitizenVisual {
  readonly archetype: CitizenArchetype;
  readonly randomSeed: number;
  readonly pose: CitizenPoseState;
  readonly idle: CitizenIdleState;
}

/**
 * Draws a population of citizens as low-poly humanoids through one instanced
 * batch per body part (legs, arms, torso, head) sharing four geometries.
 *
 * Every citizen carries six dense slots — one per part — registered in the
 * same order, so a citizen's slot index is identical across batches. Colour
 * comes from the citizen's deterministic archetype (skin/shirt/pants colour
 * blocks); proportions come from the same archetype's height and build
 * scales baked into each instance matrix.
 *
 * Only visible, in-range citizens get matrix writes each frame. Visibility
 * is gated by camera distance band (`selectLodTier` semantics), the frame
 * budget's adaptive level, and a frustum test; anything else is parked at
 * zero scale in every part batch so the GPU skips it without changing live
 * counts.
 *
 * Citizens move on simulation ticks, not frames: between ticks their cached
 * transform is still valid, so unchanged, still-visible citizens cost no
 * buffer writes at all. Gait comes from {@link advanceCitizenPose}: stride
 * phase, leg/arm swing, and bob advance only with walked distance, so a
 * citizen that stops settles onto one final neutral write. Idle choreography
 * ({@link advanceCitizenIdle}) adds a subtle weight shift and look-around
 * driven by the caller-supplied simulated time — frozen while paused, gone
 * under reduced motion.
 */
export class CitizenCrowdRenderer {
  private readonly citizens: readonly Citizen[];
  /** Terrain elevation under each citizen, or undefined on flat ground. */
  private readonly elevationAt: ((x: number, z: number) => number) | undefined;
  private readonly batches: Partial<
    Record<CitizenBodyPart, InstancedEntityBatch>
  > = {};
  private readonly culler = new FrustumCuller();
  /** Per-citizen cache of the last written visibility and position. */
  private readonly writtenVisible: boolean[];
  private readonly writtenX: number[];
  private readonly writtenZ: number[];
  /** True while the last sweep counted the citizen as actually moving. */
  private readonly moving: boolean[];
  private readonly visuals: CitizenVisual[];
  /** Simulated time of the last sweep that consumed idle motion. */
  private lastIdleSimTime: number | null = null;
  /** Feet-plane Y of the last non-parked write per citizen; NaN when parked. */
  private readonly footYs: number[];
  private readonly indexOf = new Map<string, number>();

  constructor(
    scene: THREE.Scene,
    citizens: readonly Citizen[],
    options: CrowdRendererOptions = {}
  ) {
    this.citizens = citizens;
    this.elevationAt = options.elevationAt;

    const material = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.7,
      metalness: 0.0,
    });

    // Growth replaces a batch's mesh; each holder tracks whichever mesh is
    // currently attached so the replacement can take its place immediately
    // and carry the same discoverable name.
    const capacity = options.capacity ?? Math.max(16, citizens.length);
    for (const part of CITIZEN_BODY_PARTS) {
      const holder: { mesh: THREE.InstancedMesh | null } = { mesh: null };
      const attach = (mesh: THREE.InstancedMesh): void => {
        if (holder.mesh !== null && holder.mesh !== mesh) {
          scene.remove(holder.mesh);
        }
        mesh.name = `${CROWD_MESH_NAME_PREFIX}${part}`;
        scene.add(mesh);
        holder.mesh = mesh;
      };
      const batch = new InstancedEntityBatch(
        getCitizenPartGeometry(part),
        material,
        { capacity, onGrow: attach }
      );
      attach(batch.mesh);
      this.batches[part] = batch;
    }

    const color = new THREE.Color();
    this.visuals = [];
    citizens.forEach((citizen, index) => {
      const seed =
        (citizen as { identity?: { appearanceSeed: number } }).identity
          ?.appearanceSeed ?? index;
      const archetype = resolveCitizenAppearance(citizen, index);
      const randomSeed = citizenRandomSeed(citizen.id, seed);
      for (const part of CITIZEN_BODY_PARTS) {
        const batch = this.batches[part];
        if (batch === undefined) {
          continue;
        }
        batch.add(citizen.id);
        color.setHex(getCitizenPartColor(part, archetype));
        batch.setColor(citizen.id, color);
      }
      this.visuals.push({
        archetype,
        randomSeed,
        pose: createCitizenPoseState(),
        idle: createCitizenIdleState(randomSeed),
      });
    });

    this.writtenVisible = citizens.map(() => true);
    this.writtenX = citizens.map((c) => c.position.x);
    this.writtenZ = citizens.map((c) => c.position.z);
    this.moving = citizens.map(() => false);
    this.footYs = citizens.map(() => Number.NaN);
    citizens.forEach((citizen, index) => this.indexOf.set(citizen.id, index));

    // Place everyone once at a neutral standing pose so no citizen flashes
    // hidden at the origin before the first sweep.
    for (let i = 0; i < citizens.length; i++) {
      this.writeCitizen(
        i,
        {
          x: citizens[i].position.x,
          y: citizens[i].position.y + this.groundY(citizens[i].position),
          z: citizens[i].position.z,
        },
        0,
        0,
        0,
        0,
        0,
        0
      );
    }
  }

  /** Number of citizens held by the part batches. */
  get liveCount(): number {
    const batch = this.batches.legLeft;
    return batch === undefined ? 0 : batch.liveCount;
  }

  /** The instanced mesh drawing one body part, for scene-level queries. */
  partMesh(part: CitizenBodyPart): THREE.InstancedMesh | undefined {
    return this.batches[part]?.mesh;
  }

  /**
   * Feet-plane world Y written for a citizen on its last visible sweep —
   * the surface its humanoid stands on, terrain lift and bob included — or
   * null when the citizen was never drawn or is currently parked. Grounding
   * checks compare this against the terrain sample under the citizen.
   */
  getGroundContactY(citizenId: string): number | null {
    const index = this.indexOf.get(citizenId);
    if (index === undefined) {
      return null;
    }
    const footY = this.footYs[index];
    return Number.isNaN(footY) ? null : footY;
  }

  /** Terrain lift at a world position; zero without an elevation provider. */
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
   * Writes one citizen's six part matrices from its root pose plus limb and
   * idle angles. Angles are radians; zeroes produce the neutral stance.
   *
   * Chain: root (feet position, yaw) → hip translate → upper-body rotation
   * (forward lean, weight-shift roll) → per-joint offsets → limb swing →
   * archetype scale. Legs hang from the root so they stay planted while the
   * torso rolls; arms and head ride the upper-body rotation.
   */
  private writeCitizen(
    index: number,
    root: { x: number; y: number; z: number },
    yaw: number,
    lean: number,
    torsoRoll: number,
    headYaw: number,
    legSwing: number,
    armSwing: number
  ): void {
    const citizen = this.citizens[index];
    const visual = this.visuals[index];
    const { archetype } = visual;
    const sx = archetype.buildScale;
    const sy = archetype.heightScale;
    const sz = sx;

    _quat.setFromAxisAngle(_axisY, yaw);
    _matRoot.compose(
      _vec.set(root.x, root.y, root.z),
      _quat,
      _scale.set(1, 1, 1)
    );
    this.footYs[index] = root.y;

    const hipY = DIM.legHeight * sy;
    const hipX = DIM.hipHalfSpacing * sx;
    const shoulderRelY = (DIM.shoulderY - DIM.legHeight) * sy;
    const shoulderX = DIM.shoulderHalfSpacing * sx;
    const headRelY = (DIM.headBaseY - DIM.legHeight) * sy;

    // Upper-body rotation about the hip point: forward lean around X, then
    // weight-shift roll around Z (Euler XYZ with y = 0 yields Rx·Rz).
    _euler.set(lean, 0, torsoRoll, "XYZ");
    _quat.setFromEuler(_euler);
    _matUpper
      .makeTranslation(0, hipY, 0)
      .premultiply(_matRoot)
      .multiply(_matB.makeRotationFromQuaternion(_quat));

    const write = (part: CitizenBodyPart, matrix: THREE.Matrix4): void => {
      const batch = this.batches[part];
      if (batch !== undefined) {
        batch.setMatrix(citizen.id, matrix);
      }
    };

    // Torso: base at the hip joint, oriented and scaled with the upper body.
    write("torso", _mat.copy(_matUpper).multiply(_matB.makeScale(sx, sy, sz)));

    // Head: neck-base offset inside the upper frame, plus look-around yaw.
    _mat
      .copy(_matUpper)
      .multiply(_matB.makeTranslation(0, headRelY, 0))
      .multiply(
        _matB.makeRotationFromQuaternion(
          _quat.setFromAxisAngle(_axisY, headYaw)
        )
      )
      .multiply(_matB.makeScale(sx, sy, sz));
    write("head", _mat);

    // Arms: shoulder joints inside the upper frame, counter-swinging legs.
    _mat
      .copy(_matUpper)
      .multiply(_matB.makeTranslation(-shoulderX, shoulderRelY, 0))
      .multiply(
        _matB.makeRotationFromQuaternion(
          _quat.setFromAxisAngle(_axisX, armSwing)
        )
      )
      .multiply(_matB.makeScale(sx, sy, sz));
    write("armLeft", _mat);
    _mat
      .copy(_matUpper)
      .multiply(_matB.makeTranslation(shoulderX, shoulderRelY, 0))
      .multiply(
        _matB.makeRotationFromQuaternion(
          _quat.setFromAxisAngle(_axisX, -armSwing)
        )
      )
      .multiply(_matB.makeScale(sx, sy, sz));
    write("armRight", _mat);

    // Legs: hip joints directly off the root (never leaning), alternating
    // swing about X so the geometry — whose pivot is its top edge — sweeps
    // forward and back around the hip.
    _mat
      .makeTranslation(-hipX, hipY, 0)
      .premultiply(_matRoot)
      .multiply(
        _matB.makeRotationFromQuaternion(
          _quat.setFromAxisAngle(_axisX, legSwing)
        )
      )
      .multiply(_matB.makeScale(sx, sy, sz));
    write("legLeft", _mat);
    _mat
      .makeTranslation(hipX, hipY, 0)
      .premultiply(_matRoot)
      .multiply(
        _matB.makeRotationFromQuaternion(
          _quat.setFromAxisAngle(_axisX, -legSwing)
        )
      )
      .multiply(_matB.makeScale(sx, sy, sz));
    write("legRight", _mat);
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
    const simTime = options.simTime;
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

      // Idle choreography only rewrites a citizen when simulated time moved;
      // with simTime absent or repeated the sweep stays byte-quiet like the
      // historic gait-only path.
      const idleDue =
        animatePoses &&
        simTime !== undefined &&
        simTime !== this.lastIdleSimTime;

      // Skip only when nothing observable changed: identical visibility, an
      // unchanged position, no pending settle write from a stop, and no
      // elapsed simulated time to re-pose an idle body.
      if (
        visible === this.writtenVisible[i] &&
        !moved &&
        !this.moving[i] &&
        !idleDue
      ) {
        continue;
      }

      if (visible) {
        const visual = this.visuals[i];
        const pose = advanceCitizenPose(
          visual.pose,
          citizen.position.x - this.writtenX[i],
          citizen.position.z - this.writtenZ[i],
          animatePoses
        );
        // Idle choreography needs a simulated-time driver; without one (or
        // under reduced motion) every body stays strictly upright.
        const idleActive = animatePoses && simTime !== undefined;
        const idle = advanceCitizenIdle(
          visual.idle,
          visual.randomSeed,
          simTime ?? this.lastIdleSimTime ?? 0,
          { moving: pose.moving, animatePoses: idleActive }
        );
        this.writeCitizen(
          i,
          {
            x: citizen.position.x,
            y: citizen.position.y + pose.bobY + this.groundY(citizen.position),
            z: citizen.position.z,
          },
          pose.yaw,
          pose.lean,
          idle.torsoRoll,
          idle.headYaw,
          pose.legSwing,
          pose.armSwing
        );
        this.moving[i] = pose.moving;
      } else {
        // Zero-scale parking hides the instance without touching live count.
        for (const part of CITIZEN_BODY_PARTS) {
          const batch = this.batches[part];
          if (batch !== undefined) {
            batch.setMatrix(citizen.id, _hiddenMatrix);
          }
        }
        this.footYs[i] = Number.NaN;
        this.moving[i] = false;
      }
      this.writtenVisible[i] = visible;
      this.writtenX[i] = citizen.position.x;
      this.writtenZ[i] = citizen.position.z;
    }
    if (simTime !== undefined) {
      this.lastIdleSimTime = simTime;
    }
  }
}
