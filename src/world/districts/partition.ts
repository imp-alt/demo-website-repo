import type { Rng } from "../generation/rng.js";

/**
 * Assigns every block of a `rows` × `cols` city grid to one of
 * `districtCount` districts so that each district is a single contiguous
 * region — blocks joined edge-to-edge (4-neighbour adjacency) — rather than
 * scattered across the map. The result is an index-per-block array in
 * row-major order; it holds district indices in [0, districtCount).
 *
 * Growth is deterministic: anchors are picked in a seeded-shuffled district
 * order, then districts expand round-robin one block per sweep into their own
 * frontier, so same seed + same grid always yields the same partition. Any
 * leftover pocket fully enclosed by other districts goes to its largest
 * neighbouring district, which keeps coverage total without breaking
 * contiguity.
 */
export function assignBlocksToDistricts(
  rows: number,
  cols: number,
  districtCount: number,
  rand: Rng
): number[] {
  if (
    !Number.isInteger(rows) ||
    rows < 1 ||
    !Number.isInteger(cols) ||
    cols < 1
  ) {
    throw new Error("Block grid requires integer rows and cols of at least 1");
  }
  if (
    !Number.isInteger(districtCount) ||
    districtCount < 1 ||
    districtCount > rows * cols
  ) {
    throw new Error(
      "District count must be between 1 and the number of blocks on the grid"
    );
  }

  const total = rows * cols;
  const owner = new Array<number>(total).fill(-1);
  const counts = new Array<number>(districtCount).fill(0);

  // Seeded district order drives both anchor picking and growth turns.
  const order = [...Array.from({ length: districtCount }, (_, i) => i)];
  for (let i = order.length - 1; i > 0; i--) {
    const j = rand.nextInt(0, i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }

  // Anchor: one unassigned block per district, so every district exists.
  for (const district of order) {
    const free: number[] = [];
    for (let index = 0; index < total; index++) {
      if (owner[index] === -1) free.push(index);
    }
    const anchor = rand.pick(free);
    owner[anchor] = district;
    counts[district] += 1;
  }

  // Round-robin BFS-style growth: each sweep hands every district at most
  // one frontier block, which balances sizes and keeps regions connected.
  let placed = districtCount;
  while (placed < total) {
    let grew = false;
    for (const district of order) {
      const frontier = frontierBlocks(district, owner, rows, cols);
      if (frontier.length === 0) continue;
      const block = rand.pick(frontier);
      owner[block] = district;
      counts[district] += 1;
      placed += 1;
      grew = true;
      if (placed === total) break;
    }
    if (!grew) break;
  }

  // A pocket ringed by other districts has no frontier of its own; give it
  // to the neighbour holding the most blocks (lowest index wins ties) so the
  // pocket still joins a region touching it.
  if (placed < total) {
    for (let index = 0; index < total; index++) {
      if (owner[index] !== -1) continue;
      owner[index] = bestNeighbour(index, owner, rows, cols, counts);
      counts[owner[index]] += 1;
      placed += 1;
    }
  }

  return owner;
}

/** Unassigned blocks 4-adjacent to any block owned by `district`. */
function frontierBlocks(
  district: number,
  owner: readonly number[],
  rows: number,
  cols: number
): number[] {
  const frontier = new Set<number>();
  for (let index = 0; index < owner.length; index++) {
    if (owner[index] !== district) continue;
    for (const neighbour of neighbours(index, rows, cols)) {
      if (owner[neighbour] === -1) frontier.add(neighbour);
    }
  }
  return [...frontier].sort((a, b) => a - b);
}

/** The district owning the most blocks among `index`'s neighbours. */
function bestNeighbour(
  index: number,
  owner: readonly number[],
  rows: number,
  cols: number,
  counts: readonly number[]
): number {
  let best = -1;
  for (const neighbour of neighbours(index, rows, cols)) {
    const candidate = owner[neighbour];
    if (candidate === -1) continue;
    if (best === -1 || counts[candidate] > counts[best]) best = candidate;
  }
  if (best === -1) {
    throw new Error(
      "Unreachable: a grid cell always has an assigned neighbour"
    );
  }
  return best;
}

/** 4-neighbour grid cells of a row-major index, within bounds. */
function neighbours(index: number, rows: number, cols: number): number[] {
  const row = Math.floor(index / cols);
  const col = index % cols;
  const result: number[] = [];
  if (row > 0) result.push(index - cols);
  if (row < rows - 1) result.push(index + cols);
  if (col > 0) result.push(index - 1);
  if (col < cols - 1) result.push(index + 1);
  return result;
}
