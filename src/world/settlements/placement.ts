import { createRng } from "../generation/rng.js";
import { SETTLEMENT_PROFILES } from "./profiles.js";
import {
  isSettlementType,
  MAX_SETTLEMENTS,
  MIN_SETTLEMENTS,
  type SettlementDefinition,
} from "./types.js";

/** One settlement's planted rectangle on the block grid, inclusive bounds. */
export interface PlacedRegion {
  /** The declaration this region realises. */
  readonly definition: SettlementDefinition;
  readonly rowStart: number;
  readonly rowEnd: number;
  readonly colStart: number;
  readonly colEnd: number;
}

/** What placement needs to know about the shared block grid. */
export interface PlacementContext {
  readonly blockRows: number;
  readonly blockCols: number;
  /**
   * Whether one block cell is buildable ground; absence means "everything
   * is buildable". Used as a soft preference so regions drift away from
   * water, never as a hard filter — a seed with no dry candidate still
   * places deterministically.
   */
  readonly buildableAt?: (row: number, col: number) => boolean;
}

/**
 * Plants every declared settlement on the block grid as a non-overlapping
 * rectangle of its tier's shape. The city lands centred, matching the road
 * network's dense core; the remaining tiers take seeded positions scored by
 * buildability, so a same-seed placement is bit-identical while different
 * seeds spread the region around. Throws on malformed declarations or on a
 * grid too small to hold them without overlap.
 */
export function placeSettlements(
  seed: number,
  definitions: readonly SettlementDefinition[],
  context: PlacementContext
): PlacedRegion[] {
  validateDefinitions(definitions);
  const { blockRows, blockCols } = context;
  if (
    !Number.isInteger(blockRows) ||
    blockRows < 1 ||
    !Number.isInteger(blockCols) ||
    blockCols < 1
  ) {
    throw new Error(
      "Settlement placement requires a block grid of at least 1×1"
    );
  }

  // One labelled stream for the whole placement: draws happen in settlement
  // declaration order and row-major candidate order, so reproducibility does
  // not depend on map geometry details.
  const rand = createRng(seed, "settlements");
  const placed: PlacedRegion[] = [];
  const centreRow = (blockRows - 1) / 2;
  const centreCol = (blockCols - 1) / 2;

  for (const definition of definitions) {
    const shape = SETTLEMENT_PROFILES[definition.type].region;
    if (shape.rows * shape.cols > blockRows * blockCols) {
      throw new Error(
        `Settlement "${definition.id}" needs ${String(shape.rows)}×${String(
          shape.cols
        )} blocks, more than the grid holds`
      );
    }
    let bestRegion: PlacedRegion | null = null;
    let bestScore = -Infinity;
    let bestDistance = Infinity;
    for (let row = 0; row + shape.rows <= blockRows; row++) {
      for (let col = 0; col + shape.cols <= blockCols; col++) {
        const region: PlacedRegion = {
          definition,
          rowStart: row,
          rowEnd: row + shape.rows - 1,
          colStart: col,
          colEnd: col + shape.cols - 1,
        };
        if (placed.some((other) => overlaps(other, region))) continue;
        const distance = Math.hypot(
          row + (shape.rows - 1) / 2 - centreRow,
          col + (shape.cols - 1) / 2 - centreCol
        );
        const score = buildableFraction(region, context) * 10 + rand.next();
        // The city claims the spot closest to the map centre — the dense
        // core of the road hierarchy, seeded score breaking exact ties;
        // everyone else maximises the seeded, buildability-weighted score.
        const take =
          bestRegion === null ||
          (definition.type === "city"
            ? distance < bestDistance - 1e-9 ||
              (Math.abs(distance - bestDistance) <= 1e-9 && score > bestScore)
            : score > bestScore);
        if (take) {
          bestRegion = region;
          bestScore = score;
          bestDistance = distance;
        }
      }
    }
    if (bestRegion === null) {
      throw new Error(
        `No room left to place settlement "${definition.id}" (${definition.type}) without overlapping another region`
      );
    }
    placed.push(bestRegion);
  }
  return placed;
}

/** True when two inclusive rectangles share at least one block cell. */
function overlaps(a: PlacedRegion, b: PlacedRegion): boolean {
  return !(
    a.rowEnd < b.rowStart ||
    a.rowStart > b.rowEnd ||
    a.colEnd < b.colStart ||
    a.colStart > b.colEnd
  );
}

/** Share of the region's cells reported buildable; 1 when unchecked. */
function buildableFraction(
  region: PlacedRegion,
  context: PlacementContext
): number {
  if (context.buildableAt === undefined) return 1;
  let buildable = 0;
  let total = 0;
  for (let row = region.rowStart; row <= region.rowEnd; row++) {
    for (let col = region.colStart; col <= region.colEnd; col++) {
      total++;
      if (context.buildableAt(row, col)) buildable++;
    }
  }
  return total === 0 ? 0 : buildable / total;
}

/** Refuses malformed settlement declarations before any placement is drawn. */
export function validateDefinitions(
  definitions: readonly SettlementDefinition[]
): void {
  if (
    definitions.length < MIN_SETTLEMENTS ||
    definitions.length > MAX_SETTLEMENTS
  ) {
    throw new Error(
      `A multi-settlement world declares between ${String(MIN_SETTLEMENTS)} and ${String(
        MAX_SETTLEMENTS
      )} settlements, got ${String(definitions.length)}`
    );
  }
  const seen = new Set<string>();
  for (const definition of definitions) {
    if (typeof definition?.id !== "string" || definition.id.length === 0) {
      throw new Error("Every settlement requires a non-empty id");
    }
    if (seen.has(definition.id)) {
      throw new Error(`Repeats settlement id "${definition.id}"`);
    }
    seen.add(definition.id);
    if (!isSettlementType(definition.type)) {
      throw new Error(
        `Settlement "${definition.id}" declares unknown type "${String(
          (definition as { type?: unknown }).type
        )}"`
      );
    }
    if (typeof definition.name !== "string" || definition.name.length === 0) {
      throw new Error(`Settlement "${definition.id}" requires a name`);
    }
    if (
      !Number.isInteger(definition.populationTarget) ||
      definition.populationTarget < 1
    ) {
      throw new Error(
        `Settlement "${definition.id}" requires a positive integer population target`
      );
    }
  }
}
