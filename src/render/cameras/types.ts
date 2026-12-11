import type { Position } from "../../core/types/index.js";

/**
 * The camera modes the suite can hold.
 *
 * - `orbit`: damped orbit around a target (mouse drag / scroll, via
 *   OrbitControls when a DOM element was supplied).
 * - `free`: the camera rests at wherever it stands; free-flight input
 *   belongs to the UI card, so this mode neither moves nor orbits.
 * - `street`: eye-level view at the focus point.
 * - `topdown`: straight-down view over the focus point.
 * - `citizen-follow` / `vehicle-follow`: track a followed entity id.
 */
export type CameraMode =
  "orbit" | "free" | "street" | "topdown" | "citizen-follow" | "vehicle-follow";

/** Everything but the follow modes; those need a followed id first. */
export type StaticCameraMode = Exclude<CameraMode, FollowMode>;

/** The two modes whose pose derives from a followed entity. */
export type FollowMode = "citizen-follow" | "vehicle-follow";

/** Resolves a followed entity's current world position, or null if gone. */
export type EntityPositionProvider = (id: string) => Position | null;
