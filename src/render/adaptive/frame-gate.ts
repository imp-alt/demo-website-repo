/** Cumulative observations a caller can read out of the gate. */
export interface RenderGateStats {
  /** Total simulation ticks observed since construction. */
  readonly ticksObserved: number;
  /** Render passes taken (each collapses any pending states into one). */
  readonly renderPasses: number;
  /** Intermediate simulation states coalesced away, never rendered. */
  readonly skippedStates: number;
}

/**
 * Coalesces bursts of simulation ticks into a single render decision.
 *
 * A high-speed or catching-up clock fires many ticks between frames; each
 * intermediate tick state is unobservable once a newer one exists, so the
 * gate lets every batch of ticks collapse into exactly one sync/render
 * pass showing the final state. `recordTicks` feeds the number of ticks a
 * frame observed; `shouldSync` answers whether a fresh pass is needed —
 * true when at least one tick has landed since the last pass, false on
 * idle frames where nothing moved and meshes already show current truth.
 *
 * The gate counts what it collapsed (`skippedStates`) so the saving is
 * measurable rather than asserted from the inside. Pausing produces zero
 * ticks, hence no syncs; resuming from catch-up produces one.
 */
export class RenderStateGate {
  private pending = 0;
  private readonly stats: {
    ticksObserved: number;
    renderPasses: number;
    skippedStates: number;
  } = { ticksObserved: 0, renderPasses: 0, skippedStates: 0 };

  /** Current cumulative stats snapshot. */
  getStats(): RenderGateStats {
    return { ...this.stats };
  }

  /**
   * Records `ticksFired` simulation ticks observed since the last call.
   * Returns true when those ticks make a fresh sync/render pass worth
   * running this frame.
   */
  recordTicks(ticksFired: number): boolean {
    if (!Number.isInteger(ticksFired) || ticksFired < 0) {
      throw new RangeError(
        `ticksFired must be a non-negative integer, got ${ticksFired}`
      );
    }
    if (ticksFired === 0) {
      return this.pending > 0;
    }
    this.pending += ticksFired;
    this.stats.ticksObserved += ticksFired;
    return true;
  }

  /** True when at least one simulated tick awaits a render pass. */
  shouldSync(): boolean {
    return this.pending > 0;
  }

  /**
   * Completes a render pass: everything currently pending collapses into
   * this single pass, and all but one pending state count as skipped.
   * Idempotent within a frame with no new ticks.
   */
  markRendered(): void {
    if (this.pending > 1) {
      this.stats.skippedStates += this.pending - 1;
    }
    this.stats.renderPasses += this.pending > 0 ? 1 : 0;
    this.pending = 0;
  }
}
