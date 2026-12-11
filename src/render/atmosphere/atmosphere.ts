import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { GTAOPass } from "three/examples/jsm/postprocessing/GTAOPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import type { AdaptiveLevel } from "../perf/frame-budget.js";
import type { DayNightState } from "../daynight/daynight.js";
import {
  computeAtmosphereState,
  renderPathForLevel,
  DEFAULT_FOG_DENSITY,
} from "./parameters.js";

/** Initial fog colour: the scene's starting sky until the first apply(). */
const INITIAL_FOG_COLOR = 0x87ceeb;

/** Ambient-occlusion sample radius in world units — local contact shading. */
const AO_RADIUS = 2.0;

/** Hemisphere samples per AO pixel; the denoise pass cleans up the rest. */
const AO_SAMPLES = 16;

/** How strongly AO multiplies into the frame; kept low so it shades form
 * without darkening or hiding the buildings. */
const AO_BLEND_INTENSITY = 0.4;

/** MSAA coverage on the composer buffers, preserving edge quality that the
 * renderer's own antialias flag cannot provide once off-screen targets are
 * used. */
const COMPOSER_MSAA_SAMPLES = 4;

/** Options for the AtmosphereSystem. */
export interface AtmosphereSystemOptions {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.Camera;
  /** Adaptive level at construction; defaults to "full" like FrameBudget. */
  readonly initialLevel?: AdaptiveLevel;
}

/**
 * The atmospheric effect set for the diorama look: distance fog whose colour
 * tracks the day/night sky every frame, plus ambient occlusion and one output
 * pass through a single EffectComposer chain built from three's bundled
 * examples/jsm passes (no extra dependencies).
 *
 * The post chain is expensive enough to matter only when frames are already
 * fast: it exists while the adaptive level is `full` and is disposed at any
 * lower level, where frames draw plain with fog only. If building the chain
 * fails (restricted GL context), the system degrades to plain rendering for
 * its whole lifetime instead of throwing mid-frame.
 */
export class AtmosphereSystem {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.Camera;
  private readonly fog = new THREE.FogExp2(
    INITIAL_FOG_COLOR,
    DEFAULT_FOG_DENSITY
  );
  private level: AdaptiveLevel;
  private composer: EffectComposer | null = null;
  private chainBroken = false;

  constructor(options: AtmosphereSystemOptions) {
    this.renderer = options.renderer;
    this.scene = options.scene;
    this.camera = options.camera;
    this.level = options.initialLevel ?? "full";
    this.scene.fog = this.fog;
    this.ensureChain();
  }

  /** Current adaptive level governing which render path frames take. */
  get adaptiveLevel(): AdaptiveLevel {
    return this.level;
  }

  /** Write the frame's fog parameters, derived from the sky state the
   * day/night system just applied to the scene background. */
  apply(state: DayNightState): void {
    const atmosphere = computeAtmosphereState(state.skyColor, state.night);
    this.fog.color.copy(atmosphere.fogColor);
    this.fog.density = atmosphere.fogDensity;
  }

  /** Move to a new adaptive level: rebuild the chain when detail returns,
   * dispose it (freeing its GPU buffers) when frames run long. */
  setAdaptiveLevel(level: AdaptiveLevel): void {
    if (level === this.level) {
      return;
    }
    this.level = level;
    if (renderPathForLevel(level) === "composer") {
      this.ensureChain();
    } else {
      this.disposeChain();
    }
  }

  /** Draw one frame: through the post chain when it holds full detail,
   * otherwise straight to the screen. */
  render(): void {
    if (this.composer !== null) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  /** Resync the composer's targets to the renderer's current size; call
   * after the renderer itself has been resized. */
  resize(): void {
    if (this.composer === null) {
      return;
    }
    const size = this.renderer.getSize(new THREE.Vector2());
    this.composer.setSize(size.x, size.y);
  }

  // Build the chain unless it was permanently broken or the current level
  // does not pay for post-processing. A build failure means the GL context
  // cannot host the passes; retrying every frame would be costlier than the
  // plain path, so the fallback sticks.
  private ensureChain(): void {
    if (this.composer !== null || this.chainBroken) {
      return;
    }
    if (renderPathForLevel(this.level) !== "composer") {
      return;
    }
    try {
      const bufferSize = this.renderer.getDrawingBufferSize(
        new THREE.Vector2()
      );
      const target = new THREE.WebGLRenderTarget(bufferSize.x, bufferSize.y, {
        type: THREE.HalfFloatType,
        samples: COMPOSER_MSAA_SAMPLES,
      });
      const composer = new EffectComposer(this.renderer, target);
      // With a supplied target the composer reads its logical size from the
      // target (already device-pixel sized); resync to CSS pixels so later
      // setSize calls match the renderer's bookkeeping.
      const viewSize = this.renderer.getSize(new THREE.Vector2());
      composer.setSize(viewSize.x, viewSize.y);

      const gtao = new GTAOPass(this.scene, this.camera);
      gtao.output = GTAOPass.OUTPUT.Default;
      gtao.blendIntensity = AO_BLEND_INTENSITY;
      gtao.updateGtaoMaterial({ radius: AO_RADIUS, samples: AO_SAMPLES });

      composer.addPass(new RenderPass(this.scene, this.camera));
      composer.addPass(gtao);
      // The chain must end in an output pass or the color-space conversion
      // the direct render path performs never happens and colours shift.
      composer.addPass(new OutputPass());

      this.composer = composer;
    } catch {
      this.chainBroken = true;
      this.composer = null;
    }
  }

  private disposeChain(): void {
    if (this.composer === null) {
      return;
    }
    for (const pass of this.composer.passes) {
      pass.dispose();
    }
    this.composer.dispose();
    this.composer = null;
  }
}
