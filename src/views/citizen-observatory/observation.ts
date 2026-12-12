import type { Building, Citizen } from "../../core/types/index.js";
import type { RelationshipType } from "../../sim/relationships/index.js";
import { createRelationshipStore } from "../../sim/relationships/index.js";
import type { NeedKey } from "../../sim/needs/types.js";
import type {
  CitizenIntentState,
  PopulationSim,
  ScaleCityWorld,
} from "../../sim/population.js";

/** Largest group of citizens sharing one destination that still bonds. */
const MAX_SOCIAL_GROUP = 4;

/** Timeline entries shown per citizen; journals feed more than this. */
const TIMELINE_LIMIT = 15;

/** One resident line of the observatory roster. */
export interface RosterEntry {
  readonly id: string;
  readonly name: string;
  /** Most unmet need at a glance ("Thirst 43%"), or "Needs met". */
  readonly topNeedLabel: string;
  /** Short current-activity line ("Walking to House", "Idle", …). */
  readonly activityLabel: string;
}

/** One need line of the dossier: key, display label, and 0–1 value. */
export interface NeedView {
  readonly key: string;
  readonly label: string;
  /** Urgency in [0, 1]: 0 fully satisfied, 1 maximum. */
  readonly value: number;
}

/** The full dossier shown for one selected citizen. */
export interface CitizenDossier {
  readonly id: string;
  readonly name: string;
  /** Money held, formatted with its currency code. */
  readonly moneyLabel: string;
  /** Human label of the home building ("House · old-town"), or null. */
  readonly homeLabel: string | null;
  /** Human label of the workplace, or null when unemployed. */
  readonly workLabel: string | null;
  /** Live position read fresh from the sim entity. */
  readonly position: { readonly x: number; readonly z: number };
  /** What the citizen is doing right now, in words. */
  readonly intentLabel: string;
  /** All seven tracked needs in canonical order, fresh from the entity. */
  readonly needs: readonly NeedView[];
  /**
   * Plain-language explanation of the current behavior — most pressing
   * unmet need plus what the citizen is doing or heading toward — derived
   * only from reported entity fields, never invented.
   */
  readonly reason: string;
}

/** One entry of the citizen's decision feed, newest first. */
export interface DecisionFeedEntry {
  /** Tick the journey was committed on. */
  readonly tick: number;
  /** Simulated seconds elapsed since the sim started. */
  readonly time: number;
  /** Human-readable reason phrase for the choice. */
  readonly reason: string;
  /** Label of the destination building, e.g. "Restaurant · market-district". */
  readonly destinationLabel: string;
}

/** One bond the selected citizen shares with another resident. */
export interface BondView {
  readonly otherId: string;
  readonly otherName: string;
  readonly type: RelationshipType;
  /** Bond strength in [0, 1]. */
  readonly strength: number;
}

/** One observed event on the citizen's activity timeline, newest first. */
export interface TimelineEntry {
  readonly tick: number;
  readonly time: number;
  readonly label: string;
}

/** Everything the view shows about one citizen, derived from live state. */
export interface CitizenObservation {
  readonly dossier: CitizenDossier;
  /** Committed journeys, newest first. */
  readonly decisions: readonly DecisionFeedEntry[];
  /** Bonds involving this citizen, strongest first. */
  readonly bonds: readonly BondView[];
  /** Departures and arrivals merged into one timeline, newest first. */
  readonly timeline: readonly TimelineEntry[];
}

export interface ObservatoryObservation {
  /** Every resident in spawn order. */
  roster(): readonly RosterEntry[];
  /** The full observation for one citizen, or null for an unknown id. */
  observeCitizen(id: string): CitizenObservation | null;
  /**
   * Records one social encounter between two citizens observed sharing a
   * destination: forms an acquaintance when none exists, otherwise deepens
   * the existing bond. Deterministic given the same call sequence.
   */
  noteSharedDestination(citizenAId: string, citizenBId: string): void;
  /**
   * Bond policy pass: walks every citizen's decision journal for entries
   * newer than the last scan and notes the pairs whose latest non-home
   * journeys share a destination. Groups larger than the social cap are
   * skipped — crowds do not form bonds — and every journey is processed
   * exactly once, so repeated scans never inflate existing bonds.
   */
  scanCoDestinations(): void;
}

const KIND_REASONS: Readonly<Record<string, string>> = {
  home: "Went home",
  work: "Off to work",
  errand: "Running an errand",
};

/** The seven tracked needs, in the canonical order the sim reports them. */
const NEED_KEYS: readonly NeedKey[] = [
  "hunger",
  "thirst",
  "energy",
  "hygiene",
  "comfort",
  "social",
  "leisure",
];

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The most unmet need as "Thirst 43%", or "Needs met" when all are zero. */
function topNeedLabel(citizen: Citizen): string {
  let topKey: string | null = null;
  let topValue = 0;
  for (const [key, value] of Object.entries(citizen.needs)) {
    if (value > topValue) {
      topKey = key;
      topValue = value;
    }
  }
  return topKey === null
    ? "Needs met"
    : `${capitalize(topKey)} ${String(Math.round(topValue * 100))}%`;
}

/** The seven needs as label/value lines in canonical order. */
function needViews(citizen: Citizen): NeedView[] {
  return NEED_KEYS.map((key) => ({
    key,
    label: capitalize(key),
    value: citizen.needs[key] ?? 0,
  }));
}

/**
 * Builds the observatory's pure observation layer over the shared world.
 *
 * Everything shown here is derived from live simulation facts — citizen
 * entities, the population sim's decision and arrival journals, and bonds
 * formed through the M2.10 relationship store from observed co-destinations.
 * Unknown ids yield null and empty lists; nothing is ever invented.
 */
export function createObservation(
  scaleWorld: ScaleCityWorld,
  sim: PopulationSim
): ObservatoryObservation {
  const citizensById = new Map<string, Citizen>(
    scaleWorld.citizens.map((citizen) => [citizen.id, citizen])
  );
  const labelsById = buildLabels(scaleWorld.buildings, scaleWorld.city);
  const relationships = createRelationshipStore();
  /** Per-citizen simulated-time watermark of journaled decisions already scanned. */
  const scannedUntil = new Map<string, number>();

  function labelOf(buildingId: string | null): string | null {
    if (buildingId === null) {
      return null;
    }
    return labelsById.get(buildingId) ?? buildingId;
  }

  function activityLabel(
    citizen: Citizen,
    intent: CitizenIntentState | null
  ): string {
    if (intent !== null && intent.state === "walking") {
      const destination = labelOf(intent.destinationBuildingId);
      return destination === null ? "Walking" : `Walking to ${destination}`;
    }
    const activity = citizen.currentActivity;
    return activity === null || activity === "idle"
      ? "Idle"
      : capitalize(activity);
  }

  function observeCitizen(id: string): CitizenObservation | null {
    const citizen = citizensById.get(id);
    if (citizen === undefined) {
      return null;
    }

    const intent = sim.intentOf(id);
    let intentLabel = "Idle — deciding what to do next";
    if (intent !== null && intent.state === "walking") {
      const destination = labelOf(intent.destinationBuildingId);
      intentLabel =
        intent.kind !== null && destination !== null
          ? `${KIND_REASONS[intent.kind]} — walking to ${destination}`
          : "Walking";
    }

    const decisions: DecisionFeedEntry[] = sim
      .journeysOf(id)
      .slice()
      .reverse()
      .map((journey) => ({
        tick: journey.tick,
        time: journey.time,
        reason: KIND_REASONS[journey.kind],
        destinationLabel: labelOf(journey.destinationBuildingId) ?? "—",
      }));

    const bonds: BondView[] = relationships
      .relationshipsOf(id)
      .map((bond) => {
        const otherId =
          bond.citizenAId === id ? bond.citizenBId : bond.citizenAId;
        return {
          otherId,
          otherName: citizensById.get(otherId)?.name ?? otherId,
          type: bond.type,
          strength: bond.strength,
        };
      })
      .sort((a, b) => b.strength - a.strength);

    const events: TimelineEntry[] = [
      ...sim.journeysOf(id).map((journey) => ({
        tick: journey.tick,
        time: journey.time,
        label: `Set out for ${labelOf(journey.destinationBuildingId) ?? "somewhere"}`,
      })),
      ...sim.arrivalsOf(id).map((arrival) => ({
        tick: arrival.tick,
        time: arrival.time,
        label: `Arrived at ${labelOf(arrival.buildingId) ?? "a building"}`,
      })),
    ]
      .sort((a, b) => b.time - a.time || b.tick - a.tick)
      .slice(0, TIMELINE_LIMIT);

    // Why the citizen reads as they do right now: the most pressing unmet
    // need plus the journey or activity underway. Every clause comes from
    // reported entity fields; nothing here narrates hidden decision state.
    const reasonClauses: string[] = [];
    let topNeedKey: string | null = null;
    let topNeedValue = 0;
    for (const [key, value] of Object.entries(citizen.needs)) {
      if (value > topNeedValue) {
        topNeedKey = key;
        topNeedValue = value;
      }
    }
    if (topNeedKey !== null) {
      reasonClauses.push(
        `"${topNeedKey}" is the most pressing need (${String(Math.round(topNeedValue * 100))}%)`
      );
    }
    if (intent !== null && intent.state === "walking") {
      const destination = labelOf(intent.destinationBuildingId);
      reasonClauses.push(
        destination === null ? "Walking" : `Walking to ${destination}`
      );
    } else if (
      citizen.currentActivity !== null &&
      citizen.currentActivity !== "idle"
    ) {
      reasonClauses.push(`Doing "${citizen.currentActivity}"`);
    }

    return {
      dossier: {
        id: citizen.id,
        name: citizen.name,
        moneyLabel: `${citizen.money.currency} ${citizen.money.amount.toFixed(0)}`,
        homeLabel: labelOf(citizen.homeBuildingId),
        workLabel: labelOf(citizen.workBuildingId),
        position: { x: citizen.position.x, z: citizen.position.z },
        intentLabel,
        needs: needViews(citizen),
        reason:
          reasonClauses.length === 0
            ? "All needs satisfied"
            : reasonClauses.join("; "),
      },
      decisions,
      bonds,
      timeline: events,
    };
  }

  function noteSharedDestination(citizenAId: string, citizenBId: string): void {
    if (
      citizenAId === citizenBId ||
      !citizensById.has(citizenAId) ||
      !citizensById.has(citizenBId)
    ) {
      return;
    }
    if (relationships.getRelationship(citizenAId, citizenBId) === null) {
      relationships.formRelationship(citizenAId, citizenBId, "acquaintance");
    } else {
      relationships.recordInteraction(citizenAId, citizenBId);
    }
  }

  function scanCoDestinations(): void {
    // Group each citizen's not-yet-scanned errand journeys by destination;
    // home journeys are excluded because housemates share them by the
    // hundreds, which would bond the whole city at once.
    const groups = new Map<string, Array<{ readonly citizenId: string }>>();
    for (const citizen of scaleWorld.citizens) {
      const journeys = sim.journeysOf(citizen.id);
      if (journeys.length === 0) {
        continue;
      }
      const watermark = scannedUntil.get(citizen.id) ?? -1;
      let latest = watermark;
      let sawNew = false;
      const fresh: string[] = [];
      for (const journey of journeys) {
        if (journey.time <= watermark) {
          continue;
        }
        sawNew = true;
        latest = Math.max(latest, journey.time);
        if (journey.kind === "errand") {
          fresh.push(journey.destinationBuildingId);
        }
      }
      if (!sawNew) {
        continue;
      }
      scannedUntil.set(citizen.id, latest);
      for (const destinationBuildingId of fresh) {
        const group =
          groups.get(destinationBuildingId) ??
          ([] as Array<{ citizenId: string }>);
        group.push({ citizenId: citizen.id });
        groups.set(destinationBuildingId, group);
      }
    }

    for (const group of groups.values()) {
      if (group.length < 2 || group.length > MAX_SOCIAL_GROUP) {
        continue;
      }
      // Canonical, deterministic pair order: sort ids, then pair each
      // citizen with every later one in the sorted list.
      const sorted = group.map((entry) => entry.citizenId).sort();
      for (let i = 0; i < sorted.length; i += 1) {
        for (let j = i + 1; j < sorted.length; j += 1) {
          noteSharedDestination(sorted[i], sorted[j]);
        }
      }
    }
  }

  return {
    roster: () =>
      scaleWorld.citizens.map((citizen) => ({
        id: citizen.id,
        name: citizen.name,
        topNeedLabel: topNeedLabel(citizen),
        activityLabel: activityLabel(citizen, sim.intentOf(citizen.id)),
      })),
    observeCitizen,
    noteSharedDestination,
    scanCoDestinations,
  };
}

/**
 * Display labels for every building: capitalized type plus the district it
 * sits in ("Restaurant · market-district"). Districts come from the generated
 * placements; buildings without a placement fall back to their bare type.
 */
function buildLabels(
  buildings: readonly Building[],
  city: ScaleCityWorld["city"]
): Map<string, string> {
  const districtById = new Map(
    city.buildings.map((placement) => [placement.id, placement.districtId])
  );
  const labels = new Map<string, string>();
  for (const building of buildings) {
    const type = building.type.charAt(0).toUpperCase() + building.type.slice(1);
    const district = districtById.get(building.id);
    labels.set(
      building.id,
      district === undefined
        ? type
        : `${type} · ${district.replaceAll("-", " ")}`
    );
  }
  return labels;
}
