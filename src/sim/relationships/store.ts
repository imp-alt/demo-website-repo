import type {
  Relationship,
  RelationshipStore,
  RelationshipType,
} from "./types.js";

/**
 * Strength a bond starts with when formed as an "acquaintance".
 * Kept above zero so the bond is visible immediately after formation.
 */
const INITIAL_STRENGTH = 0.1;

/** Strength added by one social interaction, clamped into [0, 1]. */
const STRENGTH_INCREMENT = 0.25;

/** Strength at which an "acquaintance" bond becomes a "friend". */
export const FRIEND_PROMOTION_THRESHOLD = 0.75;

/** Canonical pair key: the lexicographically smaller id first. */
function pairKey(aId: string, bId: string): string {
  return aId < bId ? `${aId}\u0000${bId}` : `${bId}\u0000${aId}`;
}

/** Mutable internal record; external callers only ever see copies. */
interface BondState {
  readonly citizenAId: string;
  readonly citizenBId: string;
  type: RelationshipType;
  strength: number;
}

function toRelationship(bond: BondState): Relationship {
  return {
    citizenAId: bond.citizenAId,
    citizenBId: bond.citizenBId,
    type: bond.type,
    strength: bond.strength,
  };
}

/** True when the bond has reached the strength that makes it a friend. */
function isFriendStrength(strength: number): boolean {
  return strength >= FRIEND_PROMOTION_THRESHOLD;
}

/**
 * Creates an in-memory relationship store.
 *
 * The store is the single owner of bond state: it never mutates citizen
 * entities, and every operation is deterministic (no Math.random, no
 * Date), so identical call sequences always produce identical records.
 * Bonds are keyed by their canonical pair, so forming or interacting in
 * either direction addresses the same record.
 */
export function createRelationshipStore(): RelationshipStore {
  const bonds = new Map<string, BondState>();

  function formRelationship(
    citizenAId: string,
    citizenBId: string,
    type: RelationshipType
  ): Relationship | null {
    if (citizenAId === citizenBId) {
      return null;
    }

    const key = pairKey(citizenAId, citizenBId);
    const existing = bonds.get(key);
    if (existing) {
      // Re-forming upgrades acquaintance to friend and never downgrades.
      if (type === "friend" && existing.type !== "friend") {
        existing.type = "friend";
        existing.strength = Math.max(
          existing.strength,
          FRIEND_PROMOTION_THRESHOLD
        );
      }
      return toRelationship(existing);
    }

    const bond: BondState = {
      citizenAId: citizenAId < citizenBId ? citizenAId : citizenBId,
      citizenBId: citizenAId < citizenBId ? citizenBId : citizenAId,
      type,
      strength:
        type === "friend"
          ? Math.max(INITIAL_STRENGTH, FRIEND_PROMOTION_THRESHOLD)
          : INITIAL_STRENGTH,
    };
    bonds.set(key, bond);
    return toRelationship(bond);
  }

  function recordInteraction(citizenAId: string, citizenBId: string): boolean {
    if (citizenAId === citizenBId) {
      return false;
    }

    const bond = bonds.get(pairKey(citizenAId, citizenBId));
    if (!bond) {
      return false;
    }

    bond.strength = Math.min(1, bond.strength + STRENGTH_INCREMENT);
    if (isFriendStrength(bond.strength)) {
      bond.type = "friend";
    }
    return true;
  }

  function getRelationship(
    citizenAId: string,
    citizenBId: string
  ): Relationship | null {
    if (citizenAId === citizenBId) {
      return null;
    }
    const bond = bonds.get(pairKey(citizenAId, citizenBId));
    return bond ? toRelationship(bond) : null;
  }

  function relationshipsOf(citizenId: string): readonly Relationship[] {
    const result: Relationship[] = [];
    for (const bond of bonds.values()) {
      if (bond.citizenAId === citizenId || bond.citizenBId === citizenId) {
        result.push(toRelationship(bond));
      }
    }
    return result;
  }

  function friendsOf(citizenId: string): readonly string[] {
    const friends: string[] = [];
    for (const bond of bonds.values()) {
      if (bond.type !== "friend") {
        continue;
      }
      if (bond.citizenAId === citizenId) {
        friends.push(bond.citizenBId);
      } else if (bond.citizenBId === citizenId) {
        friends.push(bond.citizenAId);
      }
    }
    return friends;
  }

  function snapshot(): readonly Relationship[] {
    const result: Relationship[] = [];
    for (const bond of bonds.values()) {
      result.push(toRelationship(bond));
    }
    return result;
  }

  return {
    formRelationship,
    recordInteraction,
    getRelationship,
    relationshipsOf,
    friendsOf,
    snapshot,
  };
}
