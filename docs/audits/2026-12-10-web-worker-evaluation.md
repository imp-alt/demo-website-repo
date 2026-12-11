# M4.10 web worker evaluation (2026-12-10)

Card M4.10 asks for Web Workers on expensive sim tasks (pathfinding,
decision-making) _where they offer measurable advantages_, and excludes them
when they are not beneficial. This note records the measurement that decides
the question. Every number comes from a real run in the development sandbox on
2026-12-10 via `tests/sim/perf/task-cost.test.ts` (`[task-cost]` log lines);
nothing is estimated.

## Environment

- Sandbox: Linux, Node v22.23.4, 2 CPU cores, headless Vitest (node
  environment), idle machine. Same host class as the M4.6 note
  (2026-12-10-city-scale-measurement.md).
- Graph under test: the default assembled city (seed 20260101) — 95 nav nodes,
  110 edges.
- Determinism harness: `tests/helpers/determinism.ts` runs the simulation
  twice from the same seed and demands deep-equal results;
  `tests/sim/city-scale.test.ts` does the same for the full city.

## Measured numbers

| Quantity                                                                                                                                | Measurement                                            |
| --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Cold A* query, median over 95 unique node pairs (cache cleared per batch)                                                               | ~21–31 µs/query, 100% hit rate                         |
| Whole-city tick cost, pop 120, 600 simulated seconds                                                                                    | 0.29–0.31 ms/tick (257 decisions)                      |
| Whole-city tick cost, pop 1000, 600 simulated seconds                                                                                   | 3.9–4.0 ms/tick (2196 decisions)                       |
| Pessimistic ceiling: 1000 citizens × cold query **every tick**                                                                          | 26.0 ms idle / 66.5 ms loaded, vs a 100 ms tick budget |
| Worker RPC floor: structured-clone echo of the serialized graph (95 nodes + 110 edges), Node `worker_threads`, median of 20 round-trips | 0.33–0.37 ms                                           |

The pessimistic ceiling deliberately overstates reality — routes are cached
and reused while walking, so actual queries-per-tick are far below one per
citizen — and even that absurd worst case fits inside the 10 Hz tick budget.
It measured 26.0 ms on an idle machine and 66.5 ms in a loaded full-suite run;
both stay under 100 ms, though the ceiling estimate is load-sensitive. Real
usage is far calmer: the whole city at pop 1000 measured ~3.9–4.0 ms/tick,
~25× inside the budget.

The RPC floor is the decisive comparison: one postMessage round-trip of the
graph costs ~0.33–0.37 ms, which is more than 10× the ~0.02–0.03 ms of an
entire cold A* query.
A worker can only win when the compute it absorbs dwarfs the message cost;
here the message cost dwarfs the compute. Node `worker_threads` is used as the
RPC proxy because Vitest runs headless; browser Workers pay the same
structured-clone serialization per message, though exact figures differ, so
the floor is an order-of-magnitude proxy, not a browser measurement.

## The determinism constraint

Pathfinding and decisions sit inside the synchronous tick loop:
`update(dt)` → travel activity → `findPath` / `updateCitizenMovement`. The
repo's contract is that two same-seed runs produce deep-equal state. Offloading
a per-tick task to a worker makes results arrive by wall-clock scheduling:
whether a citizen has its path at tick N depends on message timing, so tick
outcomes become nondeterministic. The only ways to restore determinism —
blocking ticks until responses drain, or artificially pacing requests — give up
the concurrency that motivated the worker. Speculative precomputation avoids
the coupling but duplicates work the cache already avoids, for a workload with
no measured bottleneck.

## Adoption criterion and verdict

Adopt workers only if **both** hold:

1. Pathfinding/decision compute consumes a meaningful share of the tick budget
   at the target population (M4.8: 500–1000 inhabitants).
2. A deterministic integration exists that does not couple tick outcomes to
   message arrival timing.

Measured outcome: criterion 1 fails decisively — the whole city at pop 1000
uses ~4% of a 100 ms tick, and even the absurd worst case (a cold query per
citizen per tick) stayed under the budget at 26–67% depending on machine load —
and criterion 2 has no honest solution for in-loop tasks. The RPC
floor further shows per-request offloading would be slower than inline compute.

**Verdict: excluded under the card's "only if beneficial" gate. No source
changes; `src/sim/workers/` is intentionally not created.** Shipping worker
machinery with no measured advantage would add a runtime boundary, a clone
protocol, and a second place for nav-graph state to live, while buying nothing
measurable.

## Revisit triggers

Re-measure with `tests/sim/perf/task-cost.test.ts` when any of these land:

- M4.8 pushes populations well past 1000, or the nav graph grows past a few
  thousand nodes, such that whole-city ms/tick approaches the tick budget.
- A genuinely heavy one-shot workload appears **outside** the tick's causal
  chain (e.g., large-scale offline analytics), where async arrival cannot
  affect determinism.
- M7.3's honest benchmark report shows frame-time starvation caused by sim
  work specifically (rendering-side heavy work belongs to render perf, not
  sim workers).

## Method note

`tests/sim/perf/task-cost.test.ts` is measurement-only: it logs `[task-cost]`
figures and asserts generous sanity bounds (never tight timings), matching the
city-scale precedent, so slow CI hardware cannot flake it. It adds ~25 s to the
suite wall clock, dominated by the pop-1000 window.
