import type * as THREE from "three";
import type { Citizen } from "../../core/types/index.js";
import { isClickGesture, pickTarget } from "./picker.js";
import { sameSelection, type Selection } from "./types.js";

/** Everything the selection controller needs to resolve clicks. */
export interface SelectionControllerOptions {
  /** The canvas receiving pointer events; OrbitControls lives on it too. */
  readonly domElement: HTMLElement;
  readonly camera: THREE.Camera;
  /** Live citizen entities whose positions the proximity picker projects. */
  readonly citizens: readonly Citizen[];
  /** Scene group holding every generated building mesh. */
  readonly buildingsGroup: THREE.Group;
  /** Name→id table from `buildingIdByMeshName` for the buildings group. */
  readonly buildingIdByName: ReadonlyMap<string, string>;
  /** Fires whenever the selection changes, including clearing to null. */
  readonly onSelectionChange?: (selection: Selection | null) => void;
}

/** A listener notified on every selection change. */
export type SelectionListener = (selection: Selection | null) => void;

/**
 * Turns sub-threshold pointer clicks on the canvas into entity selections.
 *
 * Coexists with OrbitControls on the same element: drags beyond the click
 * movement threshold belong to the camera and never select, only
 * press-release pairs that barely moved resolve a click. Clicking empty
 * space yields a null selection so callers can clear their highlight and
 * panel. Listeners attach in the constructor; the page never tears down.
 */
export class SelectionController {
  private readonly options: SelectionControllerOptions;
  private readonly listeners = new Set<SelectionListener>();
  private current: Selection | null = null;
  private activePointerId: number | null = null;
  private downX = 0;
  private downY = 0;

  constructor(options: SelectionControllerOptions) {
    this.options = options;
    options.domElement.addEventListener("pointerdown", this.handlePointerDown);
    options.domElement.addEventListener("pointerup", this.handlePointerUp);
  }

  /** The current selection, or null after an empty click or {@link clear}. */
  get selection(): Selection | null {
    return this.current;
  }

  /** Subscribes to selection changes; returns an unsubscribe function. */
  onSelectionChange(listener: SelectionListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Sets the selection programmatically; notifies when it changed. */
  select(selection: Selection | null): void {
    if (sameSelection(this.current, selection)) {
      return;
    }
    this.current = selection;
    this.options.onSelectionChange?.(selection);
    for (const listener of this.listeners) {
      listener(selection);
    }
  }

  /** Clears the selection (an empty click does this automatically). */
  clear(): void {
    this.select(null);
  }

  private handlePointerDown = (event: PointerEvent): void => {
    if (event.button !== 0) {
      // Right/middle buttons belong to pan and zoom, never to selection.
      this.activePointerId = null;
      return;
    }
    this.activePointerId = event.pointerId;
    this.downX = event.clientX;
    this.downY = event.clientY;
  };

  private handlePointerUp = (event: PointerEvent): void => {
    if (event.pointerId !== this.activePointerId) {
      return;
    }
    this.activePointerId = null;
    if (!isClickGesture(this.downX, this.downY, event.clientX, event.clientY)) {
      // A drag: OrbitControls owned this gesture, so nothing is selected.
      return;
    }
    const rect = this.options.domElement.getBoundingClientRect();
    this.select(
      pickTarget(
        {
          camera: this.options.camera,
          citizens: this.options.citizens,
          buildingsGroup: this.options.buildingsGroup,
          buildingIdByName: this.options.buildingIdByName,
          width: rect.width,
          height: rect.height,
        },
        event.clientX - rect.left,
        event.clientY - rect.top
      )
    );
  };
}
