/**
 * The kinds of bond between two citizens.
 *
 * Every relationship starts as an "acquaintance"; repeated social
 * interaction deepens it into a "friend". The type is stored on the
 * relationship itself so callers can filter on it without knowing the
 * strength values that produced it.
 */
export type RelationshipType = "acquaintance" | "friend";

/**
 * One bond between two citizens.
 *
 * Pairs are canonical: `citizenAId` sorts before `citizenBId`, so forming
 * the bond in either direction addresses the same record. `strength` is
 * in [0, 1] and only ever grows; the type is derived from it (see
 * FRIEND_PROMOTION_THRESHOLD).
 */
export interface Relationship {
  /** Canonical first citizen id (lexicographically smaller). */
  readonly citizenAId: string;
  /** Canonical second citizen id (lexicographically greater). */
  readonly citizenBId: string;
  /** Current bond type, derived from strength. */
  readonly type: RelationshipType;
  /** Bond strength in [0, 1]; grows with social interaction. */
  readonly strength: number;
}

/**
 * The relationship store: forms bonds, deepens them through interaction,
 * and answers inspectable queries.
 *
 * The store owns all relationship state. It never mutates Citizen
 * entities, and every operation is deterministic: the same sequence of
 * calls always yields the same records, so runs are reproducible.
 */
export interface RelationshipStore {
  /**
   * Forms a bond of the given type between two citizens. The pair is
   * canonicalized and self-relationships are refused. Forming a bond that
   * already exists upgrades "acquaintance" to "friend" and otherwise
   * leaves the record untouched. Returns the resulting relationship, or
   * null when the request was refused (self-relationship or unknown pair).
   */
  formRelationship(
    citizenAId: string,
    citizenBId: string,
    type: RelationshipType
  ): Relationship | null;

  /**
   * Records one social interaction between two citizens: if a bond exists,
   * its strength grows by a fixed increment and the type promotes to
   * "friend" once the promotion threshold is reached. Returns false when
   * no bond exists yet (or the pair is a self-relationship); interactions
   * do not create bonds on their own.
   */
  recordInteraction(citizenAId: string, citizenBId: string): boolean;

  /** The bond between two citizens in either order, or null. */
  getRelationship(citizenAId: string, citizenBId: string): Relationship | null;

  /** Every bond the citizen is part of, in creation order. */
  relationshipsOf(citizenId: string): readonly Relationship[];

  /** Ids of the citizens the given citizen is friends with. */
  friendsOf(citizenId: string): readonly string[];

  /** Every bond ever formed, in creation order, for inspection. */
  snapshot(): readonly Relationship[];
}
