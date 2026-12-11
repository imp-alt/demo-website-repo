import { describe, expect, it } from "vitest";
import {
  createScaleCityWorld,
  PopulationSim,
} from "../../src/sim/population.js";
import { createObservation } from "../../src/views/citizen-observatory/observation.js";

// A small seeded city stepped far enough that residents commit journeys, so
// the observation layer reads real simulation facts rather than empty state.
const world = createScaleCityWorld({ seed: 7, population: 4 });
const sim = new PopulationSim(world);
for (let tick = 1; tick <= 2000; tick += 1) {
  sim.step(0.1, tick);
}
const observation = createObservation(world, sim);

/** The first citizen whose decision journal holds at least one journey. */
function citizenWithJourneys() {
  return world.citizens.find(
    (citizen) => sim.journeysOf(citizen.id).length > 0
  );
}

describe("citizen observatory observation layer", () => {
  it("lists every resident of the shared world in the roster", () => {
    const roster = observation.roster();
    expect(roster).toHaveLength(world.citizens.length);
    expect(roster.map((entry) => entry.name)).toEqual(
      world.citizens.map((citizen) => citizen.name)
    );
  });

  it("builds a dossier with the resident's live identity and place", () => {
    const citizen = citizenWithJourneys();
    expect(citizen).toBeDefined();
    if (citizen === undefined) return;

    const observed = observation.observeCitizen(citizen.id);
    expect(observed).not.toBeNull();
    if (observed === null) return;

    expect(observed.dossier.id).toBe(citizen.id);
    expect(observed.dossier.name).toBe(citizen.name);
    // Every scale-city resident is homed, and the home label names the
    // building kind plus its district in words a person can place.
    expect(observed.dossier.homeLabel).toMatch(/^House · /);
    expect(observed.dossier.position.x).toBeCloseTo(citizen.position.x);
    expect(observed.dossier.position.z).toBeCloseTo(citizen.position.z);
    expect(observed.dossier.intentLabel).not.toBe("");
  });

  it("feeds back the latest decision with a readable reason and destination", () => {
    const citizen = citizenWithJourneys();
    expect(citizen).toBeDefined();
    if (citizen === undefined) return;

    const observed = observation.observeCitizen(citizen.id);
    expect(observed).not.toBeNull();
    if (observed === null) return;

    const latest = observed.decisions[0];
    expect(latest).toBeDefined();
    if (latest === undefined) return;
    expect(["Went home", "Off to work", "Running an errand"]).toContain(
      latest.reason
    );
    // Newest first: the feed opens with the most recent journal entry.
    expect(latest.tick).toBe(
      Math.max(...sim.journeysOf(citizen.id).map((j) => j.tick))
    );
    expect(latest.destinationLabel).not.toBe("—");
  });

  it("merges departures and arrivals into a newest-first timeline", () => {
    const citizen = citizenWithJourneys();
    expect(citizen).toBeDefined();
    if (citizen === undefined) return;

    const observed = observation.observeCitizen(citizen.id);
    expect(observed).not.toBeNull();
    if (observed === null) return;

    expect(observed.timeline.length).toBeGreaterThan(0);
    expect(
      observed.timeline.some((entry) => entry.label.startsWith("Set out for "))
    ).toBe(true);
    for (let i = 1; i < observed.timeline.length; i += 1) {
      const previous = observed.timeline[i - 1];
      const current = observed.timeline[i];
      if (previous !== undefined && current !== undefined) {
        expect(previous.time).toBeGreaterThanOrEqual(current.time);
      }
    }
  });

  it("forms and deepens bonds between residents sharing a destination", () => {
    const [a, b] = world.citizens;
    expect(a).toBeDefined();
    expect(b).toBeDefined();
    if (a === undefined || b === undefined) return;

    observation.noteSharedDestination(a.id, b.id);
    let observed = observation.observeCitizen(a.id);
    expect(observed?.bonds).toHaveLength(1);
    expect(observed?.bonds[0]?.otherId).toBe(b.id);
    expect(observed?.bonds[0]?.otherName).toBe(b.name);
    expect(observed?.bonds[0]?.type).toBe("acquaintance");

    // Further shared destinations deepen the bond until it promotes.
    observation.noteSharedDestination(a.id, b.id);
    observation.noteSharedDestination(a.id, b.id);
    observation.noteSharedDestination(a.id, b.id);
    observed = observation.observeCitizen(a.id);
    expect(observed?.bonds[0]?.strength).toBeGreaterThan(0.1);
    expect(observed?.bonds[0]?.type).toBe("friend");
  });

  it("never invents entries for an unknown resident", () => {
    expect(observation.observeCitizen("no-such-citizen")).toBeNull();
    // Unknown ids are refused as bond partners without throwing.
    observation.noteSharedDestination("no-such-citizen", "also-unknown");
    observation.scanCoDestinations();
    expect(observation.observeCitizen("no-such-citizen")).toBeNull();
  });

  it("scans co-destinations safely over the live journals", () => {
    // The policy pass runs against whatever the sim has journaled; on this
    // seeded world it must not throw or corrupt existing observations.
    observation.scanCoDestinations();
    const observed = observation.observeCitizen(world.citizens[0].id);
    expect(observed).not.toBeNull();
  });
});
