import type { LiveWorld } from "../../sim/live-world.js";

/**
 * One observed moment of city state: the slice of the shared simulation a
 * chronicle sample tracks. Every field comes straight from an existing sim
 * read; nothing here introduces a new simulation quantity.
 */
export interface ChronicleSample {
  /** The clock tick the sample was taken at. */
  readonly tick: number;
  /** Residents in the seeded city. */
  readonly population: number;
  /** Citywide cleanliness in [0, 100]. */
  readonly cleanliness: number;
  /** Electricity availability in [0, 1]; 1 when unregistered. */
  readonly electricityAvailability: number;
  /** Water availability in [0, 1]; 1 when unregistered. */
  readonly waterAvailability: number;
  /** Mean road-segment congestion in [0, 1); 0 without segments. */
  readonly congestion: number;
  /** Buses currently carrying at least one rider. */
  readonly busesWithRiders: number;
  /** Utility ids with an outage still open at this sample. */
  readonly activeOutages: readonly string[];
}

/** A metric the sampler keeps a time series for. */
export type ChronicleMetricId =
  | "population"
  | "cleanliness"
  | "electricityAvailability"
  | "waterAvailability"
  | "congestion"
  | "busesWithRiders";

/** One point on a metric's recorded history. */
export interface ChronicleSeriesPoint {
  /** Index of the sample that produced the point, oldest kept first. */
  readonly sample: number;
  /** The metric's value at that sample. */
  readonly value: number;
}

/**
 * A notable change between two consecutive samples: an outage opening or
 * restoring, a sharp cleanliness drop, or a congestion spike. Incidents are
 * derived in-view from observed sim state — the world keeps no global event
 * log for them — so each one names the reading it came from.
 */
export interface ChronicleIncident {
  /** Index of the sample at which the change was detected. */
  readonly sample: number;
  /** Clock tick the incident was detected at. */
  readonly tick: number;
  /** Short human-readable description of what changed. */
  readonly description: string;
}

/** Default bound on kept samples, mirroring bounded sim-log style. */
export const DEFAULT_MAX_CHRONICLE_SAMPLES = 240;

/** One recent inter-settlement trade as a chronicle row source. */
export interface ChronicleTradeEntry {
  /** `Origin → Destination` with settlement names when the world knows them. */
  readonly label: string;
  /** What moved: units, good, sale price, and the dispatch's expected margin. */
  readonly value: string;
}

/** Trades the chronicle lists per refresh; the newest ones survive. */
export const RECENT_TRADE_LIMIT = 8;

/** Congestion level at or above which a spike counts as an incident. */
const CONGESTION_INCIDENT_THRESHOLD = 0.75;

/** Cleanliness-point drop at or beyond which a fall counts as an incident. */
const CLEANLINESS_INCIDENT_DROP = 5;

/**
 * Reads the current city state the chronicle observes out of the shared live
 * world without stepping anything: the clock tick, population size, utility
 * availability and open outages, city cleanliness, mean road congestion, and
 * ridership. Every figure comes from an existing seam the simulation owns;
 * unregistered systems read as their neutral values, never errors.
 */
export function readCityChronicle(world: LiveWorld): ChronicleSample {
  const electricity = world.utilityNetwork.supplyOf("electricity");
  const water = world.utilityNetwork.supplyOf("water");
  const traffic = world.trafficSystem.getCityTraffic();

  let busesWithRiders = 0;
  for (const busId of world.transitSystem.listBusIds()) {
    const bus = world.transitSystem.busOf(busId);
    if (bus && bus.passengerIds.length > 0) {
      busesWithRiders += 1;
    }
  }

  return {
    tick: Number(world.clock.currentTick),
    population: world.scaleWorld.citizens.length,
    cleanliness: world.cleanlinessSystem.cityCleanliness(),
    electricityAvailability: electricity?.availability ?? 1,
    waterAvailability: water?.availability ?? 1,
    congestion: traffic.averageCongestion,
    busesWithRiders,
    activeOutages: world.utilityNetwork
      .outageHistory()
      .filter((o) => o.endedAt === null)
      .map((o) => o.utilityId),
  };
}

/**
 * Reads the most recent inter-settlement trades out of the shared world's
 * trade system without stepping anything: newest first, at most
 * {@link RECENT_TRADE_LIMIT} of them, with settlement place names resolved
 * where the generated layout knows them. A world whose trade system holds no
 * trades reads as an empty list — the chronicle shows "no trades yet" rather
 * than an error.
 */
export function readRecentTradeEntries(
  world: LiveWorld,
  limit: number = RECENT_TRADE_LIMIT
): ChronicleTradeEntry[] {
  const names = new Map<string, string>(
    (world.scaleWorld.city.settlements ?? []).map((settlement) => [
      settlement.id,
      settlement.name,
    ])
  );
  const nameOf = (id: string): string => names.get(id) ?? id;
  return world.tradeSystem.recentTrades(limit).map((trade) => ({
    label: `${nameOf(trade.fromSettlementId)} \u2192 ${nameOf(trade.toSettlementId)}`,
    value: `${String(trade.units)} ${trade.good} @ ${String(trade.unitPriceCents)}\u00a2 each \u00b7 expected margin ${String(trade.expectedMarginCents)}\u00a2`,
  }));
}

/**
 * Accumulates successive {@link ChronicleSample}s into bounded time series,
 * derived incidents, and changes between consecutive observations. Purely an
 * observer over snapshots handed to {@link observe}: it never steps the
 * simulation, holds no sim state of its own, and evicts its oldest samples
 * past the cap so memory stays bounded however long the city runs.
 */
export class ChronicleSampler {
  private readonly samples: ChronicleSample[] = [];
  private incidentsLog: ChronicleIncident[] = [];
  private sampleCount = 0;
  private readonly maxSamples: number;

  constructor(maxSamples: number = DEFAULT_MAX_CHRONICLE_SAMPLES) {
    if (!Number.isInteger(maxSamples) || maxSamples < 1) {
      throw new RangeError(
        "maxSamples must be a positive integer to bound memory"
      );
    }
    this.maxSamples = maxSamples;
  }

  /**
   * Records one sample as the newest point of every series and compares it
   * with the previous sample to derive incidents. The first observation only
   * establishes the baseline and records no incidents.
   */
  observe(sample: ChronicleSample): void {
    const index = this.sampleCount;
    this.sampleCount += 1;
    this.samples.push(sample);
    while (this.samples.length > this.maxSamples) {
      this.samples.shift();
    }
    const previous =
      this.samples.length >= 2 ? this.samples[this.samples.length - 2] : null;
    if (previous !== null) {
      for (const incident of detectIncidents(previous, sample, index)) {
        this.incidentsLog.push(incident);
      }
      // Incidents stay bounded too: the newest ones survive eviction.
      while (this.incidentsLog.length > this.maxSamples) {
        this.incidentsLog.shift();
      }
    }
  }

  /** Samples kept so far, oldest first; empty before the first observe. */
  history(): readonly ChronicleSample[] {
    return this.samples;
  }

  /** How many samples were ever observed, including evicted ones. */
  observedCount(): number {
    return this.sampleCount;
  }

  /** Incidents derived between consecutive samples, oldest first. */
  incidents(): readonly ChronicleIncident[] {
    return this.incidentsLog;
  }

  /** The most recent sample, or null before the first observe. */
  latest(): ChronicleSample | null {
    return this.samples.length === 0 ? null : this.samples.at(-1)!;
  }

  /** The sample before the latest, or null when fewer than two are kept. */
  previous(): ChronicleSample | null {
    return this.samples.length >= 2 ? this.samples.at(-2)! : null;
  }

  /** Recorded points for one metric, oldest kept sample first. */
  series(metric: ChronicleMetricId): readonly ChronicleSeriesPoint[] {
    const points: ChronicleSeriesPoint[] = [];
    const base = this.sampleCount - this.samples.length;
    for (let i = 0; i < this.samples.length; i++) {
      points.push({ sample: base + i, value: this.samples[i][metric] });
    }
    return points;
  }
}

/** Diffs two consecutive samples into notable incidents, possibly none. */
function detectIncidents(
  previous: ChronicleSample,
  current: ChronicleSample,
  sampleIndex: number
): ChronicleIncident[] {
  const found: ChronicleIncident[] = [];

  for (const utilityId of current.activeOutages) {
    if (!previous.activeOutages.includes(utilityId)) {
      found.push({
        sample: sampleIndex,
        tick: current.tick,
        description: `${utilityId} supply went dark (${current.activeOutages.length} outage${current.activeOutages.length === 1 ? "" : "s"} open)`,
      });
    }
  }
  for (const utilityId of previous.activeOutages) {
    if (!current.activeOutages.includes(utilityId)) {
      found.push({
        sample: sampleIndex,
        tick: current.tick,
        description: `${utilityId} service restored after an outage`,
      });
    }
  }

  const cleanlinessDrop = previous.cleanliness - current.cleanliness;
  if (cleanlinessDrop >= CLEANLINESS_INCIDENT_DROP) {
    found.push({
      sample: sampleIndex,
      tick: current.tick,
      description: `city cleanliness fell ${Math.round(cleanlinessDrop)} points to ${String(Math.round(current.cleanliness))}/100`,
    });
  }

  if (
    current.congestion >= CONGESTION_INCIDENT_THRESHOLD &&
    previous.congestion < CONGESTION_INCIDENT_THRESHOLD
  ) {
    found.push({
      sample: sampleIndex,
      tick: current.tick,
      description: `road congestion spiked to ${Math.round(current.congestion * 100)}% across the network`,
    });
  }

  return found;
}
