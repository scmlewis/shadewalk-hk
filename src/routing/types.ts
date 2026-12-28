import type { CoverType, ParsedNode, TraversalMode } from '../types/graph';

export interface RouteRequestPoint {
  lon: number;
  lat: number;
  /** Optional explicit node ID (bypasses coordinate snapping, e.g. indoor POI). */
  nodeId?: number;
}

export interface RouteQuery {
  origin: RouteRequestPoint;
  destination: RouteRequestPoint;
  /** User shade priority P_user in [0, 3.0]. */
  shadePriority: number;
  /** Current HKT time in minutes since midnight [0, 1439]. */
  timeMinutesHKT: number;
  /** Phase 2 environmental multiplier (>= 1.0, defaults to 1.0). */
  envMultiplier?: number;
  /** Accessibility mode: skip `stairs` edges, routing via ramps/escalators/lifts. */
  avoidStairs?: boolean;
  /** Rain / Stay Dry mode: ignore building shadows and heavily favor indoor & covered paths. */
  rainMode?: boolean;
  /** Phase 2 solar position for 3D building shadow raycasting. */
  solar?: {
    altitudeDeg: number;
    azimuthDeg: number;
  };
}

export interface DepartureForecastSlot {
  offsetMin: number;
  timeMinutesHKT: number;
  shadePct: number;
  shelteredPct: number;
  durationMin: number;
  isBest: boolean;
}

export interface RouteSegment {
  edgeId: number;
  u: number;
  v: number;
  len: number;
  type: CoverType;
  mode: TraversalMode;
  uLevel: number;
  vLevel: number;
  /** Fraction of exposed segment shaded by 3D buildings [0, 1]. */
  shadowFraction: number;
  coordinates: [number, number][];
}

export interface CoverBreakdown {
  indoorM: number;
  coveredM: number;
  /** Exposed street meters shaded by 3D buildings. */
  buildingShadedM: number;
  /** Exposed street meters in direct sun. */
  exposedM: number;
  /** Percentage of total route distance that is indoor or physically covered (0-100). */
  shelteredPct: number;
  /** Percentage of total route distance that is AC, covered, or in building shadow (0-100). */
  totalShadePct: number;
  /** Percentage of total route distance that is indoor AC (0-100). */
  indoorPct: number;
}

export interface RouteTransitionHint {
  nodeId: number;
  level: number;
  mode: TraversalMode;
  text: string;
}

export interface RouteResult {
  nodeIds: number[];
  segments: RouteSegment[];
  distanceM: number;
  durationMin: number;
  weightedCost: number;
  cover: CoverBreakdown;
  transitions: RouteTransitionHint[];
}

export interface DualRouteResponse {
  originNode: ParsedNode;
  destNode: ParsedNode;
  baseline: RouteResult | null;
  shaded: RouteResult | null;
  computeTimeMs: number;
}
