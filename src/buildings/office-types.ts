import type { Building } from "../core/types/index.js";

/**
 * A job position inside an office.
 *
 * Each office generates one position per capacity slot at creation time,
 * with a stable id derived from the office id. Future simulation cards
 * (M2.6 work, M3.7 vacancies) assign workers to positions.
 */
export interface JobPosition {
  readonly id: string;
  readonly title: string;
}

/**
 * A worker employed at an office.
 *
 * The roster starts empty; M2.6 assigns citizens to job positions.
 * `positionId` references the JobPosition the worker occupies.
 */
export interface Worker {
  readonly id: string;
  readonly positionId: string;
}

/**
 * A commercial office building entity extending the base Building interface.
 *
 * The office satisfies the frozen `Building` contract (type="commercial")
 * and adds a worker roster, job positions, a seed for procedural variation,
 * and physical dimensions used by the mesh generator.
 */
export interface Office extends Building {
  readonly workers: readonly Worker[];
  readonly jobPositions: readonly JobPosition[];
  readonly seed: number;
  readonly dimensions: {
    readonly width: number;
    readonly depth: number;
    readonly height: number;
  };
}
