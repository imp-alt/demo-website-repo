import type { LiveWorld } from "../../sim/live-world.js";

// --- Experiments -------------------------------------------------------------
// An experiment pins the shared scenario to an hour of day and samples the
// city once per tick until a bounded tick budget is spent. The session owns
// no simulation state itself; it records what the driver observed while the
// shared world ran underneath it.

/** One configured experiment run against the shared world. */
export interface ExperimentConfig {
  /** Human-readable experiment name; must be non-empty. */
  readonly name: string;
  /** Hour of day in [0, 24) the scenario clock jumps to when the run starts. */
  readonly startHour: number;
  /** Ticks to sample before the run completes; a positive integer budget. */
  readonly tickBudget: number;
}

/** Hard ceiling on one experiment's sample count, keeping result memory bounded. */
export const MAX_EXPERIMENT_TICK_BUDGET = 10_000;

/** Throws RangeError unless the config is usable; callers surface the reason. */
export function validateExperimentConfig(config: ExperimentConfig): void {
  if (typeof config.name !== "string" || config.name.trim() === "") {
    throw new RangeError("experiment name must be a non-empty string");
  }
  if (
    !Number.isFinite(config.startHour) ||
    config.startHour < 0 ||
    config.startHour >= 24
  ) {
    throw new RangeError("experiment start hour must be within [0, 24)");
  }
  if (
    !Number.isInteger(config.tickBudget) ||
    config.tickBudget < 1 ||
    config.tickBudget > MAX_EXPERIMENT_TICK_BUDGET
  ) {
    throw new RangeError(
      `experiment tick budget must be an integer between 1 and ${String(MAX_EXPERIMENT_TICK_BUDGET)}`
    );
  }
}

/** One tick's observation recorded while an experiment runs. */
export interface ExperimentSample {
  /** The shared clock's tick identifier that produced this sample. */
  readonly tickId: number;
  /** Hour of day fed to the simulation at the sample moment. */
  readonly hourOfDay: number;
  /** Wall-clock milliseconds the shared tick step took on this host. */
  readonly costMs: number;
  /** Citywide mean traffic congestion in [0, 1). */
  readonly congestion: number;
  /** City cleanliness reading in [0, 100]. */
  readonly cleanliness: number;
  /** Weakest utility availability in [0, 1]; 1 when no utility is registered. */
  readonly utilityAvailability: number;
}

/** Lifecycle of the active experiment run. */
export type ExperimentStatus = "idle" | "running" | "completed" | "stopped";

/**
 * One experiment's lifecycle over the shared world: configure, start, record
 * one sample per tick until the budget completes the run, or stop early.
 * Recording after completion or stopping is ignored, so late ticks from an
 * already-ended run can never extend its samples.
 */
export class ExperimentSession {
  private runStatus: ExperimentStatus = "idle";
  private runConfig: ExperimentConfig | null = null;
  private recordedSamples: ExperimentSample[] = [];

  get status(): ExperimentStatus {
    return this.runStatus;
  }

  /** The config of the current or last run; null before the first start. */
  get config(): ExperimentConfig | null {
    return this.runConfig;
  }

  /** Recorded samples of the current or last run, oldest first. */
  get samples(): readonly ExperimentSample[] {
    return this.recordedSamples;
  }

  /** Fraction of the tick budget consumed, in [0, 1]; 0 before any run. */
  get progress(): number {
    if (this.runConfig === null || this.runConfig.tickBudget <= 0) {
      return 0;
    }
    return Math.min(1, this.recordedSamples.length / this.runConfig.tickBudget);
  }

  /**
   * Begin a run with the given config, discarding any previous samples.
   * Degenerate configs are refused here, before anything is reset.
   */
  start(config: ExperimentConfig): void {
    validateExperimentConfig(config);
    this.runConfig = config;
    this.recordedSamples = [];
    this.runStatus = "running";
  }

  /** Record one tick's sample while running; the budget completes the run. */
  record(sample: ExperimentSample): void {
    if (this.runStatus !== "running" || this.runConfig === null) {
      return;
    }
    this.recordedSamples.push(sample);
    if (this.recordedSamples.length >= this.runConfig.tickBudget) {
      this.runStatus = "completed";
    }
  }

  /** End a running experiment early; completed and idle runs stay as they are. */
  stop(): void {
    if (this.runStatus === "running") {
      this.runStatus = "stopped";
    }
  }
}

// --- Performance measurement ---------------------------------------------------
// The sampler keeps a bounded rolling window of per-tick wall costs. Values
// measure host wall time around the shared tick step — not isolated sim cost
// — which the readout wording states.

/** Maximum per-tick cost samples retained in the rolling window. */
export const MAX_PERF_SAMPLES = 600;

/** Aggregate readings over the retained perf-sample window. */
export interface PerfStats {
  /** Samples currently retained in the rolling window. */
  readonly sampleCount: number;
  /** Total ticks recorded since the last reset, beyond the window. */
  readonly totalTicks: number;
  /** Mean per-tick wall cost over the window, in ms. */
  readonly avgMs: number;
  /** Slowest single tick in the window, in ms. */
  readonly maxMs: number;
  /** 95th-percentile per-tick wall cost over the window, in ms. */
  readonly p95Ms: number;
  /** Observed ticks per second over the window; null with fewer than two samples. */
  readonly achievedTicksPerSecond: number | null;
}

const EMPTY_PERF_STATS: PerfStats = {
  sampleCount: 0,
  totalTicks: 0,
  avgMs: 0,
  maxMs: 0,
  p95Ms: 0,
  achievedTicksPerSecond: null,
};

/**
 * Bounded rolling recorder of per-tick wall cost. Older samples fall out of
 * the window once it is full, so long sessions keep constant memory while
 * stats always describe recent behaviour. An empty sampler reports a valid
 * zero-state rather than throwing.
 */
export class PerfSampler {
  private costs: number[] = [];
  private stamps: number[] = [];
  private totalTicks = 0;

  /** Record one tick's wall cost at the given timestamp (default: now). */
  record(costMs: number, atMs: number = performance.now()): void {
    if (!Number.isFinite(costMs) || costMs < 0) {
      throw new RangeError("tick cost must be a finite non-negative number");
    }
    if (!Number.isFinite(atMs)) {
      throw new RangeError("tick timestamp must be finite");
    }
    this.costs.push(costMs);
    this.stamps.push(atMs);
    this.totalTicks += 1;
    while (this.costs.length > MAX_PERF_SAMPLES) {
      this.costs.shift();
      this.stamps.shift();
    }
  }

  /** Aggregate stats over the retained window; zero-state when nothing recorded. */
  stats(): PerfStats {
    if (this.costs.length === 0) {
      return EMPTY_PERF_STATS;
    }
    let sum = 0;
    let max = 0;
    for (const cost of this.costs) {
      sum += cost;
      if (cost > max) {
        max = cost;
      }
    }
    const sorted = [...this.costs].sort((a, b) => a - b);
    const p95Index = Math.min(
      sorted.length - 1,
      Math.max(0, Math.ceil(0.95 * sorted.length) - 1)
    );
    const first = this.stamps[0] ?? 0;
    const last = this.stamps[this.stamps.length - 1] ?? 0;
    const spanSeconds = (last - first) / 1000;
    return {
      sampleCount: this.costs.length,
      totalTicks: this.totalTicks,
      avgMs: sum / this.costs.length,
      maxMs: max,
      p95Ms: sorted[p95Index] ?? 0,
      achievedTicksPerSecond:
        spanSeconds > 0 && this.costs.length >= 2
          ? (this.costs.length - 1) / spanSeconds
          : null,
    };
  }

  /** Drop every recorded sample; totals restart from zero. */
  reset(): void {
    this.costs = [];
    this.stamps = [];
    this.totalTicks = 0;
  }
}

// --- Debug overlay reads ---------------------------------------------------------
// Per-system diagnostic readings computed only from existing live-world
// reads — the same seams the render overlays consume — shaped for the lab's
// DOM toggles. severity runs calm 0 to alert 1 so layers stay comparable.

/** The simulation systems the lab's debug overlays can visualize. */
export type DebugOverlayId = "traffic" | "utilities" | "cleanliness";

/** Every debug overlay id, in display order. */
export const DEBUG_OVERLAY_IDS: readonly DebugOverlayId[] = [
  "traffic",
  "utilities",
  "cleanliness",
];

/** One labelled diagnostic line inside an overlay layer. */
export interface DebugOverlayRow {
  readonly label: string;
  readonly value: string;
}

/** One toggleable system's diagnostic readings. */
export interface DebugOverlayLayer {
  readonly id: DebugOverlayId;
  readonly label: string;
  /** System stress in [0, 1]: 0 calm, 1 fully saturated. */
  readonly severity: number;
  readonly rows: readonly DebugOverlayRow[];
}

/** All three debug layers' current readings in one snapshot. */
export interface DebugOverlaySnapshot {
  readonly layers: readonly DebugOverlayLayer[];
}

/** Segments at or above this congestion count as stressed for the readout. */
const STRESSED_SEGMENT_CONGESTION = 0.5;

/** Worst segments listed under the traffic overlay. */
const WORST_SEGMENT_COUNT = 3;

/** Districts listed under the cleanliness overlay, worst first. */
const DIRTY_DISTRICT_COUNT = 3;

function formatPercent(fraction: number): string {
  return `${String(Math.round(Math.max(0, Math.min(1, fraction)) * 100))}%`;
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
}

function readTrafficLayer(world: LiveWorld): DebugOverlayLayer {
  const city = world.trafficSystem.getCityTraffic();
  const stressed: { segmentId: string; congestion: number }[] = [];
  for (const segmentId of world.trafficSystem.listSegmentIds()) {
    const state = world.trafficSystem.segmentState(segmentId);
    if (state === null) {
      continue;
    }
    if (state.congestion >= STRESSED_SEGMENT_CONGESTION) {
      stressed.push({
        segmentId: state.segmentId,
        congestion: state.congestion,
      });
    }
  }
  stressed.sort(
    (a, b) =>
      b.congestion - a.congestion || a.segmentId.localeCompare(b.segmentId)
  );
  const rows: DebugOverlayRow[] = [
    {
      label: "Network",
      value:
        city.segmentCount === 0
          ? "no road segments observed"
          : `${String(city.segmentCount)} segments · ${String(city.occupiedSegmentCount)} occupied · mean congestion ${formatPercent(city.averageCongestion)} · max ${formatPercent(city.maxCongestion)}`,
    },
    {
      label: "Stress",
      value:
        city.segmentCount === 0
          ? "nothing to stress"
          : `${String(stressed.length)} segment${stressed.length === 1 ? "" : "s"} at or above ${String(Math.round(STRESSED_SEGMENT_CONGESTION * 100))}% congestion`,
    },
  ];
  for (const segment of stressed.slice(0, WORST_SEGMENT_COUNT)) {
    rows.push({
      label: `Worst · ${segment.segmentId}`,
      value: formatPercent(segment.congestion),
    });
  }
  return {
    id: "traffic",
    label: "Traffic stress",
    severity: clamp01(city.maxCongestion),
    rows,
  };
}

function readUtilitiesLayer(world: LiveWorld): DebugOverlayLayer {
  const rows: DebugOverlayRow[] = [];
  let weakestAvailability = 1;
  let supplyCount = 0;
  for (const utilityId of ["electricity", "water"] as const) {
    const supply = world.utilityNetwork.supplyOf(utilityId);
    if (supply === null) {
      continue;
    }
    supplyCount += 1;
    weakestAvailability = Math.min(weakestAvailability, supply.availability);
    rows.push({
      label: utilityId === "electricity" ? "Electricity" : "Water",
      value: `availability ${formatPercent(supply.availability)} · unmet demand ${String(supply.unmetDemand)}`,
    });
  }
  const buildings = world.utilityNetwork.allBuildings();
  const nonOperational = buildings.filter((b) => !b.operational).length;
  const openOutages = world.utilityNetwork
    .outageHistory()
    .filter((o) => o.endedAt === null);
  if (buildings.length > 0) {
    rows.push({
      label: "Buildings online",
      value: `${String(buildings.length - nonOperational)} of ${String(buildings.length)}`,
    });
  }
  rows.push({
    label: "Outages",
    value:
      openOutages.length === 0
        ? "none active"
        : openOutages.map((o) => o.utilityId).join(", "),
  });
  if (supplyCount === 0) {
    return {
      id: "utilities",
      label: "Utility availability",
      severity: 0,
      rows: [
        { label: "Grid", value: "no utility registered — nothing to starve" },
      ],
    };
  }
  return {
    id: "utilities",
    label: "Utility availability",
    severity: clamp01(1 - weakestAvailability),
    rows,
  };
}

function readCleanlinessLayer(world: LiveWorld): DebugOverlayLayer {
  const districts: { districtId: string; cleanliness: number }[] = [];
  for (const districtId of world.cleanlinessSystem.listDistrictIds()) {
    const district = world.cleanlinessSystem.districtOf(districtId);
    if (district === null) {
      continue;
    }
    districts.push({
      districtId: district.districtId,
      cleanliness: district.cleanliness,
    });
  }
  const cityCleanliness = world.cleanlinessSystem.cityCleanliness();
  const dirtiest = [...districts]
    .sort(
      (a, b) =>
        a.cleanliness - b.cleanliness ||
        a.districtId.localeCompare(b.districtId)
    )
    .slice(0, DIRTY_DISTRICT_COUNT);
  const rows: DebugOverlayRow[] = [
    {
      label: "City",
      value:
        districts.length === 0
          ? "no district registered — the metric stays fully clean"
          : `cleanliness ${String(Math.round(cityCleanliness))}/100 across ${String(districts.length)} districts`,
    },
  ];
  for (const district of dirtiest) {
    rows.push({
      label: `Dirtiest · ${district.districtId}`,
      value: `${String(Math.round(district.cleanliness))}/100`,
    });
  }
  return {
    id: "cleanliness",
    label: "Cleanliness",
    severity: clamp01(1 - cityCleanliness / 100),
    rows,
  };
}

/**
 * Reads the lab's three debug layers out of the shared world without stepping
 * anything: per-segment traffic stress, utility availability, and
 * cleanliness. Empty and degenerate systems yield valid zero-state layers —
 * "nothing registered" rows rather than errors.
 */
export function readDebugOverlays(world: LiveWorld): DebugOverlaySnapshot {
  return {
    layers: [
      readTrafficLayer(world),
      readUtilitiesLayer(world),
      readCleanlinessLayer(world),
    ],
  };
}
