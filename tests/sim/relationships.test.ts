import { describe, it, expect } from "vitest";
import {
  createRelationshipStore,
  FRIEND_PROMOTION_THRESHOLD,
} from "../../src/sim/relationships/index.js";

describe("relationships: formation", () => {
  it("stores a bond with canonical pair ordering regardless of call order", () => {
    const store = createRelationshipStore();

    const forward = store.formRelationship(
      "citizen-b",
      "citizen-a",
      "acquaintance"
    );
    const backward = store.formRelationship(
      "citizen-a",
      "citizen-b",
      "acquaintance"
    );

    expect(forward).not.toBeNull();
    expect(backward).not.toBeNull();
    // Both calls address the same canonical record.
    expect(store.snapshot()).toHaveLength(1);
    expect(store.snapshot()[0]).toMatchObject({
      citizenAId: "citizen-a",
      citizenBId: "citizen-b",
      type: "acquaintance",
    });
  });

  it("refuses self-relationships", () => {
    const store = createRelationshipStore();

    expect(
      store.formRelationship("citizen-a", "citizen-a", "acquaintance")
    ).toBeNull();
    expect(store.snapshot()).toHaveLength(0);
    expect(store.recordInteraction("citizen-a", "citizen-a")).toBe(false);
  });

  it("re-forming is idempotent and upgrades acquaintance to friend", () => {
    const store = createRelationshipStore();

    store.formRelationship("citizen-a", "citizen-b", "acquaintance");
    const repeated = store.formRelationship(
      "citizen-a",
      "citizen-b",
      "acquaintance"
    );
    expect(repeated).toMatchObject({ type: "acquaintance" });

    const upgraded = store.formRelationship("citizen-a", "citizen-b", "friend");
    expect(upgraded).toMatchObject({ type: "friend" });
    expect(store.snapshot()).toHaveLength(1);

    // Downgrading a friend back to acquaintance is refused: the bond stays a friend.
    store.formRelationship("citizen-a", "citizen-b", "acquaintance");
    expect(store.getRelationship("citizen-b", "citizen-a")).toMatchObject({
      type: "friend",
    });
  });

  it("forms a friend bond directly at friend strength", () => {
    const store = createRelationshipStore();

    const bond = store.formRelationship("citizen-a", "citizen-b", "friend");
    expect(bond?.type).toBe("friend");
    expect(bond?.strength).toBeGreaterThanOrEqual(FRIEND_PROMOTION_THRESHOLD);
  });
});

describe("relationships: interaction deepens bonds", () => {
  it("repeated interactions grow strength and cross the friend threshold", () => {
    const store = createRelationshipStore();
    store.formRelationship("citizen-a", "citizen-b", "acquaintance");

    const before = store.getRelationship("citizen-a", "citizen-b")!;
    expect(before.type).toBe("acquaintance");

    // Grow until the bond is a friend; interactions never create bonds.
    expect(store.recordInteraction("citizen-c", "citizen-d")).toBe(false);

    let bonds = store.getRelationship("citizen-a", "citizen-b")!;
    while (bonds.type !== "friend") {
      expect(store.recordInteraction("citizen-b", "citizen-a")).toBe(true);
      const grown = store.getRelationship("citizen-a", "citizen-b")!;
      expect(grown.strength).toBeGreaterThan(bonds.strength);
      expect(grown.strength).toBeLessThanOrEqual(1);
      bonds = grown;
    }
    expect(bonds.strength).toBeGreaterThanOrEqual(FRIEND_PROMOTION_THRESHOLD);
  });

  it("interactions never decay strength below what was formed", () => {
    const store = createRelationshipStore();
    store.formRelationship("citizen-a", "citizen-b", "friend");

    const before = store.getRelationship("citizen-a", "citizen-b")!;
    store.recordInteraction("citizen-a", "citizen-b");
    const after = store.getRelationship("citizen-a", "citizen-b")!;
    expect(after.strength).toBeGreaterThanOrEqual(before.strength);
  });
});

describe("relationships: inspection", () => {
  it("relationshipsOf and friendsOf return exactly what was formed", () => {
    const store = createRelationshipStore();
    store.formRelationship("citizen-a", "citizen-b", "acquaintance");
    store.formRelationship("citizen-a", "citizen-c", "friend");
    store.formRelationship("citizen-b", "citizen-c", "acquaintance");

    expect(store.relationshipsOf("citizen-a")).toHaveLength(2);
    expect(store.relationshipsOf("citizen-b")).toHaveLength(2);
    expect(store.relationshipsOf("citizen-c")).toHaveLength(2);
    expect(store.relationshipsOf("citizen-z")).toHaveLength(0);

    expect(store.friendsOf("citizen-a")).toEqual(["citizen-c"]);
    expect(store.friendsOf("citizen-c")).toEqual(["citizen-a"]);
    expect(store.friendsOf("citizen-b")).toEqual([]);
  });

  it("snapshot lists every bond in creation order", () => {
    const store = createRelationshipStore();
    store.formRelationship("citizen-b", "citizen-a", "acquaintance");
    store.formRelationship("citizen-c", "citizen-d", "friend");

    const snapshot = store.snapshot();
    expect(snapshot).toHaveLength(2);
    expect(snapshot[0]).toMatchObject({
      citizenAId: "citizen-a",
      citizenBId: "citizen-b",
    });
    expect(snapshot[1]).toMatchObject({
      citizenAId: "citizen-c",
      citizenBId: "citizen-d",
    });
  });

  it("getRelationship answers in either direction and null for strangers", () => {
    const store = createRelationshipStore();
    store.formRelationship("citizen-a", "citizen-b", "acquaintance");

    expect(store.getRelationship("citizen-a", "citizen-b")).not.toBeNull();
    expect(store.getRelationship("citizen-b", "citizen-a")).not.toBeNull();
    expect(store.getRelationship("citizen-a", "citizen-c")).toBeNull();
  });
});

describe("relationships: determinism", () => {
  it("identical input sequences produce identical snapshots", () => {
    function run(): unknown {
      const store = createRelationshipStore();
      store.formRelationship("citizen-a", "citizen-b", "acquaintance");
      store.formRelationship("citizen-b", "citizen-c", "acquaintance");
      store.formRelationship("citizen-a", "citizen-b", "friend");
      store.recordInteraction("citizen-a", "citizen-b");
      store.recordInteraction("citizen-b", "citizen-c");
      store.recordInteraction("citizen-c", "citizen-b");
      return store.snapshot();
    }

    expect(run()).toEqual(run());
  });
});
