import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { Position } from "../../core/types/index.js";
import type { CameraMode, EntityPositionProvider } from "./types.js";

/** Seconds a mode switch takes to ease into its new pose. */
const TRANSITION_SECONDS = 1.2;
/** Default orbit pose: elevated over the origin, the expanded region reads at start. */
export const ORBIT_POSITION = new THREE.Vector3(275, 250, 350);
const ORBIT_TARGET = new THREE.Vector3(0, 0, 0);
/** Eye-level constants for the street mode. */
const STREET_EYE_HEIGHT = 2;
const STREET_DISTANCE = 8;
/**
 * Height the top-down mode looks straight down from. At fov 60 this frames
 * a vertical span of 2·h·tan(30°) ≈ 1270 units — the full 1200-unit map plus
 * margin.
 */
export const TOPDOWN_HEIGHT = 1100;
/**
 * Farthest orbit zoom-out. From this distance the whole 1200×1200 map still
 * fits the fov-60 vertical view (half-map 600 / tan(30°) ≈ 1040), so the
 * entire world can be seen from above.
 */
export const ORBIT_MAX_DISTANCE = 1200;
/** Constant offset the follow modes keep behind the tracked entity. */
const FOLLOW_OFFSET = new THREE.Vector3(7, 5, 7);
/** Exponential chase rate: fraction of the gap closed per second. */
const CHASE_RATE = 5;

function toVector(position: Position): THREE.Vector3 {
  return new THREE.Vector3(position.x, position.y, position.z);
}

/** Smoothstep easing: zero velocity at both ends of a transition. */
function ease(t: number): number {
  return t * t * (3 - 2 * t);
}

/** The eased pose a mode settles into: position plus the look-at point. */
interface Pose {
  position: THREE.Vector3;
  look: THREE.Vector3;
}

/**
 * The city camera suite: one perspective camera driven through orbit,
 * free-flight resting, street-level, top-down, and citizen-/vehicle-follow
 * modes, with eased transitions between them.
 *
 * Invariants:
 * - A mode switch never teleports: the camera eases from its current pose
 *   to the new mode's pose over `TRANSITION_SECONDS`.
 * - Follow modes track the entity's live position each frame and hold their
 *   last pose when the provider reports the entity gone or none is set.
 * - OrbitControls are created only when a DOM element is supplied, so the
 *   mode and follow math runs in environments without a DOM (tests).
 *
 * UI controls are deliberately absent (card exclusion): modes are entered
 * programmatically via setMode / followCitizen / followVehicle.
 */
export class CameraSuite {
  readonly camera: THREE.PerspectiveCamera;
  private readonly controls: OrbitControls | null;
  private mode: CameraMode = "orbit";
  private focus = new THREE.Vector3(0, 0, 0);
  /** Point the camera looks at outside of orbit mode. */
  private lookTarget = new THREE.Vector3().copy(ORBIT_TARGET);
  /** Orbit pose saved when leaving orbit, restored when returning. */
  private savedOrbitPosition = new THREE.Vector3().copy(ORBIT_POSITION);
  private savedOrbitTarget = new THREE.Vector3().copy(ORBIT_TARGET);
  private transitionElapsed = Number.POSITIVE_INFINITY;
  private transitionFromPosition = new THREE.Vector3();
  private transitionToPosition = new THREE.Vector3();
  private transitionFromLook = new THREE.Vector3();
  private transitionToLook = new THREE.Vector3();
  private followingId: string | null = null;
  private citizenProvider: EntityPositionProvider | null = null;
  private vehicleProvider: EntityPositionProvider | null = null;
  private scratchDesired = new THREE.Vector3();

  constructor(domElement?: HTMLElement, aspect?: number) {
    const effectiveAspect =
      aspect ??
      (typeof window !== "undefined"
        ? window.innerWidth / window.innerHeight
        : 1);
    // Invariant: far must cover the maximum zoom-out distance plus the map's
    // far corner — ORBIT_MAX_DISTANCE + half-diagonal (~849 for the
    // 1200×1200 map) + hill relief stays well under 3000 with near 0.1.
    this.camera = new THREE.PerspectiveCamera(60, effectiveAspect, 0.1, 3000);
    this.camera.position.copy(ORBIT_POSITION);
    this.camera.lookAt(this.lookTarget);

    if (domElement !== undefined) {
      this.controls = new OrbitControls(this.camera, domElement);
      this.controls.target.copy(ORBIT_TARGET);
      this.controls.enableDamping = true;
      this.controls.dampingFactor = 0.08;
      this.controls.minDistance = 5;
      this.controls.maxDistance = ORBIT_MAX_DISTANCE;
      this.controls.maxPolarAngle = Math.PI / 2.1;
      this.controls.update();
    } else {
      this.controls = null;
    }
  }

  /** The mode the camera is heading to; a transition may still be running. */
  getMode(): CameraMode {
    return this.mode;
  }

  /** The point street and top-down modes frame; defaults to the city origin. */
  getFocus(): THREE.Vector3 {
    return this.focus.clone();
  }

  /** Moves the framing point used by street and top-down modes. */
  setFocus(focus: Position): void {
    this.focus.copy(toVector(focus));
  }

  /** Registers how citizen positions are resolved for citizen-follow. */
  setCitizenPositionProvider(provider: EntityPositionProvider | null): void {
    this.citizenProvider = provider;
  }

  /** Registers how vehicle positions are resolved for vehicle-follow. */
  setVehiclePositionProvider(provider: EntityPositionProvider | null): void {
    this.vehicleProvider = provider;
  }

  /** Enters a mode, easing from the current pose; never snaps. */
  setMode(mode: CameraMode): void {
    if (mode === this.mode) {
      return;
    }
    // OrbitControls drives the camera directly while orbiting; pull its
    // target into the managed look point so every later step reads one
    // source of truth.
    if (this.mode === "orbit" && this.controls !== null) {
      this.lookTarget.copy(this.controls.target);
    }
    this.saveOrbitPoseIfActive();
    const fromPosition = this.camera.position.clone();
    const fromLook = this.lookTarget.clone();
    this.mode = mode;
    const pose = this.poseFor(mode);
    if (this.controls !== null) {
      this.controls.enabled = false;
    }
    this.transitionFromPosition.copy(fromPosition);
    this.transitionFromLook.copy(fromLook);
    this.transitionToPosition.copy(pose.position);
    this.transitionToLook.copy(pose.look);
    this.transitionElapsed = 0;
  }

  /** Starts tracking a citizen; enters citizen-follow mode. */
  followCitizen(citizenId: string): void {
    this.followingId = citizenId;
    this.setMode("citizen-follow");
  }

  /** Starts tracking a vehicle; enters vehicle-follow mode. */
  followVehicle(vehicleId: string): void {
    this.followingId = vehicleId;
    this.setMode("vehicle-follow");
  }

  /** Stops tracking: the follow modes hold their last pose without one. */
  clearFollow(): void {
    this.followingId = null;
  }

  /** Call each frame: advances transitions, damping, and follow chasing. */
  update(dtSeconds: number): void {
    const dt = Number.isFinite(dtSeconds) && dtSeconds > 0 ? dtSeconds : 0;

    if (Number.isFinite(this.transitionElapsed)) {
      this.stepTransition(dt);
      return;
    }

    switch (this.mode) {
      case "orbit":
        // OrbitControls owns the camera (damped drag/zoom), including the
        // smooth scroll zoom; nothing else to do here.
        this.controls?.update();
        return;
      case "free":
        // Resting mode: the camera stays wherever it stands. Free-flight
        // input arrives with the UI card.
        return;
      case "street":
      case "topdown": {
        // Static poses derived from the focus; recomputed so a focus move
        // re-frames rather than drifting.
        const pose = this.poseFor(this.mode);
        this.camera.position.copy(pose.position);
        this.lookTarget.copy(pose.look);
        this.camera.lookAt(this.lookTarget);
        return;
      }
      case "citizen-follow":
      case "vehicle-follow": {
        const tracked = this.trackedPosition();
        if (tracked === null) {
          // Nothing tracked: hold the last pose instead of moving anywhere.
          return;
        }
        const alpha = 1 - Math.exp(-CHASE_RATE * dt);
        this.scratchDesired.copy(tracked).add(FOLLOW_OFFSET);
        this.camera.position.lerp(this.scratchDesired, alpha);
        this.lookTarget.lerp(tracked, alpha);
        this.camera.lookAt(this.lookTarget);
        return;
      }
    }
  }

  /** Update aspect ratio on window resize. */
  resize(width: number, height: number): void {
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  /** Remove event listeners and dispose of controls. */
  dispose(): void {
    this.controls?.dispose();
  }

  private stepTransition(dt: number): void {
    this.transitionElapsed += dt;
    const t = ease(Math.min(1, this.transitionElapsed / TRANSITION_SECONDS));
    this.camera.position.lerpVectors(
      this.transitionFromPosition,
      this.transitionToPosition,
      t
    );
    this.lookTarget.lerpVectors(
      this.transitionFromLook,
      this.transitionToLook,
      t
    );
    this.camera.lookAt(this.lookTarget);
    if (t >= 1) {
      this.transitionElapsed = Number.POSITIVE_INFINITY;
      if (this.mode === "orbit" && this.controls !== null) {
        this.controls.target.copy(this.lookTarget);
        this.controls.enabled = true;
        this.controls.update();
      }
    }
  }

  private saveOrbitPoseIfActive(): void {
    if (this.mode === "orbit") {
      this.savedOrbitPosition.copy(this.camera.position);
      this.savedOrbitTarget.copy(this.lookTarget);
    }
  }

  private trackedPosition(): THREE.Vector3 | null {
    if (this.followingId === null) {
      return null;
    }
    const provider =
      this.mode === "citizen-follow"
        ? this.citizenProvider
        : this.mode === "vehicle-follow"
          ? this.vehicleProvider
          : null;
    if (provider === null) {
      return null;
    }
    const position = provider(this.followingId);
    return position === null || position === undefined
      ? null
      : toVector(position);
  }

  /**
   * The pose `mode` settles into. Street keeps the approach azimuth by
   * deriving its viewing direction from the camera's current horizontal
   * offset from the focus.
   */
  private poseFor(mode: CameraMode): Pose {
    switch (mode) {
      case "orbit":
        return {
          position: this.savedOrbitPosition.clone(),
          look: this.savedOrbitTarget.clone(),
        };
      case "free":
        // Free flight rests where the camera stands; an identity pose.
        return {
          position: this.camera.position.clone(),
          look: this.lookTarget.clone(),
        };
      case "street": {
        const direction = new THREE.Vector3()
          .subVectors(this.camera.position, this.focus)
          .setY(0);
        if (direction.lengthSq() < 1e-6) {
          direction.set(0, 0, 1);
        }
        direction.normalize();
        const position = new THREE.Vector3()
          .copy(this.focus)
          .addScaledVector(direction, STREET_DISTANCE);
        position.y = this.focus.y + STREET_EYE_HEIGHT;
        return { position, look: this.focus.clone() };
      }
      case "topdown":
        return {
          position: new THREE.Vector3(
            this.focus.x,
            this.focus.y + TOPDOWN_HEIGHT,
            this.focus.z
          ),
          look: this.focus.clone(),
        };
      case "citizen-follow":
      case "vehicle-follow": {
        const tracked = this.trackedPosition();
        if (tracked === null) {
          // Nothing to track yet: settle onto the current pose.
          return {
            position: this.camera.position.clone(),
            look: this.lookTarget.clone(),
          };
        }
        return {
          position: tracked.clone().add(FOLLOW_OFFSET),
          look: tracked.clone(),
        };
      }
    }
  }
}
