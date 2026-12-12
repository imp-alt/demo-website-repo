import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { clearPathCache } from "../../src/nav/pathfinding.js";
import {
  createLiveWorld,
  SIM_DAY_SECONDS,
  type LiveWorld,
} from "../../src/sim/live-world.js";
import type { CitizenPersonality } from "../../src/sim/citizen-types.js";
import { getActivity } from "../../src/sim/decision/index.js";
import {
  chooseErrandActivity,
  dayPhaseAt,
  noveltySeekingProbability,
  workAdherenceProbability,
} from "../../src/sim/decision/schedule.js";
import {
  NEED_CRITICAL_URGENCY,
  UNMET_NEED_CONSEQUENCE_SECONDS,
} from "../../src/sim/needs/index.js";
import type { NeedKey } from "../../src/sim/needs/types.js";

/**
 * W12 · Deep citizen behavior: the live world stepped across a full
 * sim-day must show a believable daily rhythm with defined peaks, a routine
 * shaped by each citizen's personality, a measurable consequence when a need
 * stays critical for a day, a bounded idle fraction during active hours, and
 * preserved determinism with the schedules included.
 */

const SEED = 424242;
const POPULATION = 240;
const CAMERA = { x: 0, y: 0, z: 0 };

/** The sampled day starts at dawn; the first minutes absorb the spawn transient. */
const START_HOUR = 6;
const WARMUP_TICKS = 60;
function ticksPerDay(world: LiveWorld): number {
  return Math.round(SIM_DAY_SECONDS / world.tickSeconds);
}

/** Labels taken from the catalog so the checks survive wording tweaks. */
const WORK_LABEL = getActivity("work").label;
const EAT_LABEL = getActivity("eat").label;
const SLEEP_LABEL = getActivity("sleep").label;
const REST_LABEL = getActivity("rest").label;
const SOCIALIZE_LABEL = getActivity("socialize").label;
const LEISURE_LABEL = getActivity("leisure").label;

/**
 * Building kinds whose coarse host category is "civic" under the mapping in
 * src/sim/population.ts (hostCategory): the novel venues adventurous
 * citizens tilt toward.
 */
const NOVEL_TYPES = new Set([
  "recreation",
  "school",
  "medical",
  "municipal",
  "transit",
]);

const HOME_LABELS = new Set([SLEEP_LABEL, REST_LABEL]);
const EVENING_LABELS = new Set([SOCIALIZE_LABEL, LEISURE_LABEL]);

/** One citizen's observable state at one sampled tick. */
interface ActivityRow {
  readonly hour: number;
  /** No route underway and no activity label: the no-activity idle state. */
  readonly idle: boolean;
  /** Walking to work or carrying the work label through a shift. */
  readonly workEngaged: boolean;
  /** Carrying the eat label, walking or mid-meal. */
  readonly eatEngaged: boolean;
  /** Walking home or resting/sleeping at home. */
  readonly homeEngaged: boolean;
  /** Out on a leisure-flavoured errand: socializing, leisure, or an errand walk. */
  readonly leisureErrand: boolean;
}

/** Aggregates the shared sim-day run exposes to the acceptance checks. */
interface DayRun {
  readonly world: LiveWorld;
  /** Sampled rows bucketed by integer hour of day. */
  readonly buckets: readonly (readonly ActivityRow[])[];
  /** Per-citizen work-phase engagement samples, keyed by citizen id. */
  readonly workSamples: ReadonlyMap<string, { total: number; work: number }>;
  readonly personalities: ReadonlyMap<string, CitizenPersonality>;
}

function personalityOf(citizen: {
  personality?: CitizenPersonality | null;
}): CitizenPersonality | null {
  return citizen.personality ?? null;
}

function hourAt(tick: number, tickSeconds: number): number {
  return (START_HOUR + (tick * tickSeconds * 24) / SIM_DAY_SECONDS) % 24;
}

/** Builds the live world and steps it through the warmup plus one full day. */
function runDay(): DayRun {
  const world = createLiveWorld({ seed: SEED, population: POPULATION });
  const buckets: ActivityRow[][] = Array.from({ length: 24 }, () => []);
  const workSamples = new Map<string, { total: number; work: number }>();
  const personalities = new Map<string, CitizenPersonality>();
  for (const citizen of world.populationSim.citizens) {
    const personality = personalityOf(citizen);
    if (personality !== null) {
      personalities.set(citizen.id, personality);
    }
  }

  const totalTicks = WARMUP_TICKS + ticksPerDay(world);
  for (let tick = 1; tick <= totalTicks; tick++) {
    const hour = hourAt(tick, world.tickSeconds);
    world.stepTick(tick, hour, CAMERA);
    if (tick <= WARMUP_TICKS) {
      continue;
    }
    const bucketHour = Math.floor(hour);
    for (const citizen of world.populationSim.citizens) {
      const intent = world.populationSim.intentOf(citizen.id);
      const label = citizen.currentActivity;
      const walking = intent?.state === "walking";
      const row: ActivityRow = {
        hour: bucketHour,
        idle: !walking && (label === null || label === "idle"),
        workEngaged: walking ? intent?.kind === "work" : label === WORK_LABEL,
        eatEngaged: label === EAT_LABEL,
        homeEngaged: walking
          ? intent?.kind === "home"
          : label !== null && HOME_LABELS.has(label),
        leisureErrand:
          (walking && intent?.kind === "errand") ||
          (label !== null && EVENING_LABELS.has(label)),
      };
      buckets[bucketHour].push(row);
      if (bucketHour >= 6 && bucketHour < 17) {
        let entry = workSamples.get(citizen.id);
        if (entry === undefined) {
          entry = { total: 0, work: 0 };
          workSamples.set(citizen.id, entry);
        }
        entry.total += 1;
        if (row.workEngaged) {
          entry.work += 1;
        }
      }
    }
  }
  return { world, buckets, workSamples, personalities };
}

/** Share of a set of hour buckets exhibiting one behavior. */
function share(
  buckets: readonly (readonly ActivityRow[])[],
  hours: readonly number[],
  field: (row: ActivityRow) => boolean
): number {
  let total = 0;
  let hit = 0;
  for (const hour of hours) {
    for (const row of buckets[hour]) {
      total += 1;
      if (field(row)) {
        hit += 1;
      }
    }
  }
  return hit / Math.max(1, total);
}

const range = (from: number, to: number): number[] => {
  const hours: number[] = [];
  for (let h = from; h <= to; h += 1) {
    hours.push(((h % 24) + 24) % 24);
  }
  return hours;
};

/** Citizen ids in the given trait extremity group (bottom/top quartile). */
function traitQuartile(
  personalities: ReadonlyMap<string, CitizenPersonality>,
  trait: keyof CitizenPersonality,
  high: boolean
): Set<string> {
  const sorted = [...personalities.entries()].sort(
    (a, b) => a[1][trait] - b[1][trait]
  );
  const quarter = Math.floor(sorted.length / 4);
  const slice = high ? sorted.slice(-quarter) : sorted.slice(0, quarter);
  return new Set(slice.map(([id]) => id));
}

let dayRun: DayRun;

beforeEach(() => {
  // The path cache is process-global; a fresh graph must never inherit
  // routes computed against a previous test's node ids.
  clearPathCache();
});

beforeAll(() => {
  dayRun = runDay();
}, 300_000);

describe("W12 daily rhythm: the activity mix varies by hour with defined peaks", () => {
  it("peaks the work-bound population in the morning bands and drains it overnight", () => {
    const morning = share(dayRun.buckets, range(9, 11), (r) => r.workEngaged);
    const overnight = share(dayRun.buckets, range(0, 5), (r) => r.workEngaged);
    // The morning commute band dominates; the small hours barely register.
    expect(morning).toBeGreaterThan(0.6);
    expect(morning).toBeGreaterThan(overnight + 0.5);
    // Across the day the work share spans most of its range: the mix is
    // genuinely hour-dependent, not uniform.
    const perHour = range(0, 23).map((h) =>
      share(dayRun.buckets, [h], (r) => r.workEngaged)
    );
    expect(Math.max(...perHour) - Math.min(...perHour)).toBeGreaterThan(0.5);
  });

  it("peaks meals at midday and errand-leisure in the evening", () => {
    const middayEat = share(dayRun.buckets, range(13, 14), (r) => r.eatEngaged);
    const nightEat = share(dayRun.buckets, range(1, 5), (r) => r.eatEngaged);
    const commuteEat = share(dayRun.buckets, range(7, 8), (r) => r.eatEngaged);
    expect(middayEat).toBeGreaterThan(nightEat);
    expect(middayEat).toBeGreaterThan(commuteEat);
    expect(middayEat).toBeGreaterThan(0.15);

    const eveningLeisure = share(
      dayRun.buckets,
      range(19, 21),
      (r) => r.leisureErrand
    );
    const midmorningLeisure = share(
      dayRun.buckets,
      range(9, 11),
      (r) => r.leisureErrand
    );
    expect(eveningLeisure).toBeGreaterThan(midmorningLeisure);
    expect(eveningLeisure).toBeGreaterThan(0.5);
  });

  it("turns the population homeward through the late evening into the night", () => {
    const earlyEvening = share(dayRun.buckets, [20], (r) => r.homeEngaged);
    const lateEvening = share(dayRun.buckets, [22, 23], (r) => r.homeEngaged);
    const deepNight = share(dayRun.buckets, range(3, 5), (r) => r.homeEngaged);
    const workday = share(dayRun.buckets, range(9, 11), (r) => r.homeEngaged);
    expect(lateEvening).toBeGreaterThan(earlyEvening);
    expect(deepNight).toBeGreaterThan(lateEvening);
    expect(deepNight).toBeGreaterThan(workday + 0.5);
  });
});

describe("W12 personality: spawned traits shape the routine", () => {
  it("spawns every resident with bounded personality traits", () => {
    expect(dayRun.personalities.size).toBe(POPULATION);
    for (const personality of dayRun.personalities.values()) {
      for (const trait of [
        personality.sociability,
        personality.industriousness,
        personality.adventurousness,
      ]) {
        expect(trait).toBeGreaterThanOrEqual(0);
        expect(trait).toBeLessThanOrEqual(1);
      }
    }
  });

  it("has high-industriousness citizens commuting more reliably than low ones", () => {
    const high = traitQuartile(dayRun.personalities, "industriousness", true);
    const low = traitQuartile(dayRun.personalities, "industriousness", false);
    const workShare = (group: ReadonlySet<string>): number => {
      let total = 0;
      let work = 0;
      for (const [id, entry] of dayRun.workSamples) {
        if (!group.has(id)) {
          continue;
        }
        total += entry.total;
        work += entry.work;
      }
      return work / Math.max(1, total);
    };
    expect(workShare(high)).toBeGreaterThan(workShare(low));
  });

  it("has adventurous citizens visiting novel civic venues more than others", () => {
    const buildingTypes = new Map(
      dayRun.world.scaleWorld.buildings.map((b) => [b.id, b.type])
    );
    const high = traitQuartile(dayRun.personalities, "adventurousness", true);
    const low = traitQuartile(dayRun.personalities, "adventurousness", false);
    const novelShare = (group: ReadonlySet<string>): number => {
      let novel = 0;
      let total = 0;
      for (const id of group) {
        for (const journey of dayRun.world.populationSim.journeysOf(id)) {
          if (journey.kind !== "errand") {
            continue;
          }
          total += 1;
          const type = buildingTypes.get(journey.destinationBuildingId);
          if (type !== undefined && NOVEL_TYPES.has(type)) {
            novel += 1;
          }
        }
      }
      return novel / Math.max(1, total);
    };
    expect(novelShare(high)).toBeGreaterThan(novelShare(low));
  });

  it("maps personality onto the schedule layer's rates monotonically", () => {
    expect(workAdherenceProbability(null)).toBe(0.5);
    const zero = workAdherenceProbability({
      sociability: 0,
      industriousness: 0,
      adventurousness: 0,
    });
    const one = workAdherenceProbability({
      sociability: 0,
      industriousness: 1,
      adventurousness: 0,
    });
    expect(zero).toBeLessThan(one);
    expect(one).toBeCloseTo(1);
    expect(
      noveltySeekingProbability({
        sociability: 0,
        industriousness: 0,
        adventurousness: 0.7,
      })
    ).toBe(0.7);
    // Evening errands lean social as sociability rises: sweeping the seeded
    // draw, the sociable personality picks socialize at least as often.
    const sweeps = (sociability: number): string[] => {
      const picked: string[] = [];
      for (let i = 0; i < 20; i += 1) {
        picked.push(
          chooseErrandActivity(
            "leisure",
            {
              sociability,
              industriousness: 0,
              adventurousness: 0,
            },
            i / 20
          )
        );
      }
      return picked;
    };
    const count = (list: readonly string[], id: string): number =>
      list.filter((x) => x === id).length;
    expect(count(sweeps(1), "socialize")).toBeGreaterThanOrEqual(
      count(sweeps(0), "socialize")
    );
    expect(count(sweeps(0), "leisure")).toBeGreaterThanOrEqual(
      count(sweeps(1), "leisure")
    );
  });

  it("tiles the twenty-four hours with the documented phases", () => {
    expect(dayPhaseAt(3)).toBe("sleep");
    expect(dayPhaseAt(7)).toBe("commute");
    expect(dayPhaseAt(10)).toBe("work");
    expect(dayPhaseAt(12.5)).toBe("midday");
    expect(dayPhaseAt(15)).toBe("work");
    expect(dayPhaseAt(18)).toBe("leisure");
    expect(dayPhaseAt(21)).toBe("homebound");
    expect(dayPhaseAt(23)).toBe("sleep");
    // Hours fold into [0, 24) rather than falling off the table.
    expect(dayPhaseAt(25)).toBe(dayPhaseAt(1));
    expect(dayPhaseAt(-1)).toBe(dayPhaseAt(23));
  });
});

describe("W12 need consequences: a day of critical hunger fires", () => {
  it("journals the consequence and forces relief after a full neglected day", () => {
    clearPathCache();
    const world = createLiveWorld({ seed: SEED, population: 4 });
    const pinned = world.populationSim.citizens[0];
    // Comfortably past the critical level: the pinned citizen keeps hunger
    // critical every tick, exactly the neglect the consequence exists for.
    const PINNED_URGENCY = 0.95;
    expect(PINNED_URGENCY).toBeGreaterThanOrEqual(NEED_CRITICAL_URGENCY);

    const pinHunger = (): void => {
      const mutable = pinned as unknown as {
        needs: Record<NeedKey, number>;
        typedNeeds: Record<NeedKey, number>;
      };
      mutable.needs.hunger = PINNED_URGENCY;
      mutable.typedNeeds.hunger = PINNED_URGENCY;
    };

    // Step until the consequence fires, pinning neglect before each step;
    // well past one full critical-day of simulated time is available.
    const budget = Math.ceil(
      (UNMET_NEED_CONSEQUENCE_SECONDS * 3) / world.tickSeconds
    );
    let firedAt: number | null = null;
    for (let tick = 1; tick <= budget; tick++) {
      pinHunger();
      const hour = hourAt(tick, world.tickSeconds);
      world.stepTick(tick, hour, CAMERA);
      if (world.populationSim.consequencesOf(pinned.id).length > 0) {
        firedAt = tick;
        break;
      }
    }
    expect(firedAt).not.toBeNull();
    const consequences = world.populationSim.consequencesOf(pinned.id);
    expect(consequences[consequences.length - 1].need).toBe("hunger");

    // With the pin lifted, the fired consequence drives a forced relief
    // trip: completing it must bring hunger back off the critical level.
    const reliefBudget = firedAt + Math.ceil(600 / world.tickSeconds);
    let relieved = false;
    for (let tick = firedAt + 1; tick <= reliefBudget; tick++) {
      const hour = hourAt(tick, world.tickSeconds);
      world.stepTick(tick, hour, CAMERA);
      if (Number(pinned.needs.hunger) < NEED_CRITICAL_URGENCY) {
        relieved = true;
        break;
      }
    }
    expect(relieved).toBe(true);

    for (const citizen of world.populationSim.citizens) {
      if (citizen.id === pinned.id) {
        continue;
      }
      // Nobody else was neglected: no consequence journal entries.
      expect(world.populationSim.consequencesOf(citizen.id)).toHaveLength(0);
    }
  }, 120_000);
});

describe("W12 idle bound: active hours stay busy", () => {
  it("keeps the no-activity idle fraction under 20% between 07:00 and 22:00", () => {
    const activeHours = range(7, 21);
    const idle = share(dayRun.buckets, activeHours, (r) => r.idle);
    expect(idle).toBeLessThan(0.2);
    // Sanity: the window really was sampled densely.
    let samples = 0;
    for (const hour of activeHours) {
      samples += dayRun.buckets[hour].length;
    }
    expect(samples).toBeGreaterThan(POPULATION * 100);
  });
});

describe("W12 daily rhythm report", () => {
  it("prints the activity-distribution table by hour and the idle measurement", () => {
    const header = "hour |   n  |  idle |  work |   eat |  home | leisure";
    console.log(`[W12] ${header}`);
    for (let h = 0; h < 24; h++) {
      const rows = dayRun.buckets[h];
      if (rows.length === 0) {
        continue;
      }
      const cell = (field: (row: ActivityRow) => boolean): string =>
        share(dayRun.buckets, [h], field).toFixed(3).padStart(5);
      console.log(
        `[W12] ${String(h).padStart(4)} |${String(rows.length).padStart(5)} |` +
          `${cell((r) => r.idle)} |${cell((r) => r.workEngaged)} |` +
          `${cell((r) => r.eatEngaged)} |${cell((r) => r.homeEngaged)} |` +
          `${cell((r) => r.leisureErrand)}`
      );
    }
    const activeHours = range(7, 21);
    let samples = 0;
    let idle = 0;
    for (const hour of activeHours) {
      for (const row of dayRun.buckets[hour]) {
        samples += 1;
        if (row.idle) {
          idle += 1;
        }
      }
    }
    console.log(
      `[W12] active-hours (07:00-22:00) idle fraction: ${(idle / samples).toFixed(4)} (${idle}/${samples})`
    );
    expect(idle / samples).toBeLessThan(0.2);
  });
});

describe("W12 determinism: same seed, same day, schedules included", () => {
  it("deep-equals two runs across a full sim-day", () => {
    const first = createLiveWorld({ seed: SEED, population: 120 });
    const second = createLiveWorld({ seed: SEED, population: 120 });
    const TICKS = WARMUP_TICKS + ticksPerDay(first);

    const snapshotOf = (world: LiveWorld): unknown => ({
      citizens: world.populationSim.citizens.map((citizen) => ({
        id: citizen.id,
        position: { ...citizen.position },
        needs: { ...citizen.needs },
        typedNeeds: { ...citizen.typedNeeds },
        money: { ...citizen.money },
        currentActivity: citizen.currentActivity,
        personality: personalityOf(citizen),
        journeys: world.populationSim.journeysOf(citizen.id),
        arrivals: world.populationSim.arrivalsOf(citizen.id),
        consequences: world.populationSim.consequencesOf(citizen.id),
      })),
    });

    for (let tick = 1; tick <= TICKS; tick++) {
      const hour = hourAt(tick, first.tickSeconds);
      first.stepTick(tick, hour, CAMERA);
      second.stepTick(tick, hour, CAMERA);
    }

    expect(snapshotOf(first)).toEqual(snapshotOf(second));
    // The compared state genuinely moved off the pristine spawn: journeys
    // were committed along the day's schedule.
    const journaled = first.populationSim.citizens.some((citizen) => {
      return first.populationSim.journeysOf(citizen.id).length > 0;
    });
    expect(journaled).toBe(true);
  }, 300_000);
});
