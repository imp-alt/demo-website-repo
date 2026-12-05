# Renderer Contract

This document describes the data flow between the simulation and the Three.js renderer, the update frequency contract, and the consistency guarantees that keep the renderer in sync with simulation truth.

## Overview

The renderer is a **consumer** of simulation state, not the source of truth. It receives immutable `WorldSnapshot` objects and maps them to `RenderEntity` instances for the 3D scene. The simulation owns all state mutations; the renderer only reads.

```
Simulation (source of truth)
    │
    ▼  WorldSnapshot (immutable, per-tick)
Renderer Contract
    │
    ▼  RenderEntity[] (transform + visibility)
Three.js Scene
```

## Data Flow

### 1. Simulation produces a WorldSnapshot

Each simulation tick, the sim layer produces a `WorldSnapshot` containing:

- `tick` — the `Tick` object (number, timestamp, deltaSeconds)
- `citizens` — all `Citizen` entities currently in the world
- `buildings` — all `Building` entities currently placed
- `resources` — all tracked `Resource` stocks
- `clockState` — whether the clock is running or paused
- `tickId` — the branded tick identifier from the simulation clock

### 2. Renderer receives the snapshot

The renderer subscribes via `RendererContract.onSnapshotUpdate(callback)`. The callback fires once per simulation tick, not once per render frame. The renderer stores the latest snapshot and uses it during `requestAnimationFrame` to update the scene.

### 3. Renderer maps entities to render entities

For each sim entity, the renderer calls `RendererContract.mapEntityToRender(entity, snapshot)` to produce a `RenderEntity` with:

- `id` — matching the sim entity's id
- `type` — entity kind (citizen, building, vehicle)
- `position` — world-space coordinates
- `rotation` — Euler angles in radians
- `scale` — per-axis scale factors
- `visible` — whether to draw this frame

The renderer maintains a `RenderEntityMap` (Map<string, RenderEntity>) and reconciles it each frame: entities in the sim but not in the map are added; entities in the map but not in the sim are removed.

## Update Frequency Contract

| Layer           | Rate                         | Notes                               |
| --------------- | ---------------------------- | ----------------------------------- |
| Simulation tick | Configurable (e.g. 20 Hz)    | FixedTickClock fires discrete ticks |
| Render frame    | Display refresh (e.g. 60 Hz) | requestAnimationFrame               |

The simulation and renderer run at **independent rates**. The renderer may receive the same snapshot across multiple frames. Between ticks, the renderer should:

- **Hold** the last known state (no interpolation required for contract compliance).
- **Interpolate** positions if desired for visual smoothness (optional enhancement).

A new `WorldSnapshot` is delivered only when the simulation advances a tick. If the simulation is paused, no new snapshots are produced and the renderer holds the last state.

## Consistency Guarantees

1. **Immutability**: A `WorldSnapshot` is immutable once delivered. The renderer must not mutate it or its contents.
2. **Tick consistency**: All entities in a snapshot represent the same tick. There is no partial state.
3. **Read-only**: The renderer must not call simulation methods that mutate state. It may only read.
4. **Ordering**: Snapshot callbacks fire in registration order. Multiple renderers (if any) see snapshots in the same order.
5. **Completeness**: Each snapshot contains all entities, not just changed ones. The renderer can do a full reconciliation each frame.

## Inspection API

The `InspectionAPI` (defined in `src/inspect/types.ts`) provides a typed interface for UI views to query simulation state:

- `getCitizenState(id)` — needs, activity, location, home/work refs
- `getBuildingState(id)` — occupancy, inventory, schedule
- `getWorldState()` — tick, time-of-day, population, clock state
- `selectCitizen(id)` / `selectBuilding(id)` — raw sim entity references
- `listCitizenIds()` / `listBuildingIds()` — enumeration

All inspection methods are read-only and return typed data from the core type contracts.

## Integration Notes

- **M1.2** (Three.js scene): Implements `RendererContract`, consumes `WorldSnapshot`, produces `RenderEntity` for the scene graph.
- **M4.7** (Vehicle rendering): Extends `RenderEntity.type` with vehicle variants; maps vehicle sim entities to render entities.
- **M5.1** (Observatory camera): Uses `InspectionAPI.getWorldState()` for HUD overlays.
- **M5.2** (Selection panels): Uses `InspectionAPI.getCitizenState()` and `getBuildingState()` for detail panels.
