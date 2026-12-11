/** What a pointer click selected in the 3D world. */
export interface Selection {
  /** The kind of entity that was picked. */
  readonly kind: "citizen" | "building";
  /** Entity id of the selected citizen or building. */
  readonly id: string;
}

/** Two selections refer to the same entity when kind and id both match. */
export function sameSelection(
  a: Selection | null,
  b: Selection | null
): boolean {
  if (a === null || b === null) {
    return a === b;
  }
  return a.kind === b.kind && a.id === b.id;
}
