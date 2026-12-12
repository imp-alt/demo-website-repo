# Navigation Graph Format

This document describes the navigation graph data format used for pedestrian
and vehicle movement in the simulation.

## Overview

The navigation graph is a directed graph of **nodes** (positions) and **edges**
(connections). It supports both road-based and sidewalk-based movement, and
provides a convention for addressing building entry and exit points so citizens
can path into and out of structures.

## Node Kinds

| Kind             | Description                                     |
| ---------------- | ----------------------------------------------- |
| `road`           | A point on a road segment (intersection or end) |
| `sidewalk`       | A point on a sidewalk or pedestrian path        |
| `building-entry` | The front door / main entrance of a building    |
| `building-exit`  | A rear or service exit of a building (optional) |

## Edge Kinds

| Kind       | Description                                                 |
| ---------- | ----------------------------------------------------------- |
| `road`     | Connects two road nodes (vehicles travel this)              |
| `highway`  | Fastest generated class: dense central corridors            |
| `arterial` | Medium-speed class bridging highway and street bands        |
| `street`   | Slow local class that buildings' doors hang off             |
| `dirt`     | Rural, slow class at the map periphery                      |
| `bridge`   | Spans water between bank nodes; the only dry-edge exemption |
| `sidewalk` | Connects two sidewalk nodes (pedestrians travel this)       |
| `crossing` | Connects a sidewalk node across a road (crosswalk)          |
| `door`     | Connects a road/sidewalk node to a building entry/exit      |

Generated worlds emit the five vehicle classes (`road` plus
`highway` / `arterial` / `street` / `dirt` / `bridge`) with hierarchy
determined by distance from the map centre; hand-built graphs may keep using
plain `road`. Consumers that mean "anything vehicles can drive" must test
edges with `isRoadEdgeKind(kind)` rather than comparing against `"road"`, so
the whole hierarchy stays drivable as generation evolves.

## Serialization

The graph is serialized to a plain JSON object with `nodes` and `edges` arrays:

```json
{
  "nodes": [
    { "id": "r1", "position": { "x": 0, "y": 0, "z": 0 }, "kind": "road" },
    { "id": "r2", "position": { "x": 10, "y": 0, "z": 0 }, "kind": "road" },
    { "id": "s1", "position": { "x": 0, "y": 0, "z": 2 }, "kind": "sidewalk" },
    {
      "id": "b1-entry",
      "position": { "x": 5, "y": 0, "z": 4 },
      "kind": "building-entry"
    }
  ],
  "edges": [
    { "id": "e1", "from": "r1", "to": "r2", "kind": "road" },
    { "id": "e2", "from": "r1", "to": "s1", "kind": "crossing" },
    { "id": "e3", "from": "s1", "to": "b1-entry", "kind": "door" }
  ]
}
```

Use `serializeGraph(graph)` to produce this object and `deserializeGraph(json)`
to reconstruct a `NavGraph` from it.

## Building Entry/Exit Convention

Every building has **at least one entry point** and may have **one exit point**.

- Each entry/exit point is a `NavNode` of kind `building-entry` or
  `building-exit`.
- It is connected to the nearest road or sidewalk node by a `door` edge.
- A `BuildingEntryPoint` descriptor records the `buildingId`, the `position`,
  and the `nodeId` so that entry/exit points are addressable by both building
  identity and graph node identity.

The helper `createBuildingEntryPoint` in `src/nav/builder.ts` creates the node,
the door edge, and the descriptor in one call.

## Graph Builder

`buildGraph(nodes, edges)` validates that every edge references existing nodes
and returns a `NavGraph`. It throws if any edge references a non-existent node.

## Pedestrian Routing

Citizen walking (`src/nav/pedestrian.ts`, `findPedestrianPath`) routes over
the same graph with per-edge-kind costs: `sidewalk`, `crossing`, and `door`
edges cost their plain length, while vehicle road classes cost their length
multiplied by `PEDESTRIAN_ROAD_COST_MULTIPLIER`. Citizens therefore stay on
sidewalks wherever a sidewalk route reaches, and touch the roadway only where
no sidewalk route exists — bridges, unwalked cores, and the short anchors
between a door and the nearest crossing. Roadway crossings happen only at
crossing edges, which generated worlds place at designated intersections and
crosswalks.

Vehicle routing is unaffected: vehicles keep their own road-restricted router,
and the shared path cache namespaces pedestrian results under a separate
scope so the two modes never serve each other's cached routes.

## Exclusions

This module defines the data format and a reference builder only. Pathfinding
(A*, Dijkstra, etc.) is not implemented here; it belongs to a later card.
