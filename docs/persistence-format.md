# Persistence Format

This document describes the save/load serialization format, versioning
strategy, localStorage key convention, and URL parameter encoding.

## Snapshot Schema

A `WorldSnapshot` captures the complete world state at a point in time:

| Field       | Type                  | Description                             |
| ----------- | --------------------- | --------------------------------------- |
| `version`   | `number`              | Schema version for migration            |
| `seed`      | `number`              | World generation seed                   |
| `camera`    | `CameraState`         | Camera position and target              |
| `config`    | `SimConfig`           | Simulation config (seed, speed, paused) |
| `buildings` | `readonly Building[]` | All buildings in the world              |
| `citizens`  | `readonly Citizen[]`  | All citizens in the world               |
| `navGraph`  | `NavGraph`            | Navigation graph (nodes + edges)        |

## Version Field and Migration

Every snapshot carries a `version` field. The current version is defined by
`CURRENT_VERSION` in `src/persist/schema.ts`.

When loading a snapshot with an older version, the `migrate()` function is
called. Currently it is an identity function for v1. Future versions will add
migration steps to transform older snapshots to the current schema.

## localStorage Key Convention

Snapshots are stored under a namespaced key:

- `demo-website-repo:world-snapshot` — the serialized snapshot JSON
- `demo-website-repo:world-snapshot:meta` — metadata (savedAt timestamp)

The `save()`, `load()`, `loadWithMeta()`, and `clear()` functions in
`src/persist/localstorage.ts` handle all localStorage interaction, with
try/catch guards for private browsing or SSR contexts.

## URL Parameter Encoding

URL parameters encode seed, camera position/target, and config flags for
shareable configuration and navigation.

| Parameter    | Type      | Description                            |
| ------------ | --------- | -------------------------------------- |
| `seed`       | `number`  | World generation seed                  |
| `population` | `number`  | Resident count for the generated world |
| `speed`      | `number`  | Simulation speed multiplier            |
| `paused`     | `boolean` | Pause state (1/0 or true/false)        |
| `cx,cy,cz`   | `number`  | Camera position (x, y, z)              |
| `tx,ty,tz`   | `number`  | Camera target (x, y, z)                |

The `parseURL()` and `encodeURL()` functions in `src/persist/urlstate.ts`
handle encoding/decoding. `readURL()` and `writeURL()` provide browser
integration via `window.location.search` and `history.replaceState`.

Missing or malformed parameters are handled gracefully by returning `null`
for each field.

## Exclusions

This module defines the data format and persistence logic only. The save/load/reset UI, population configuration, and seed input live in `src/ui/persistence`, which composes these APIs.
