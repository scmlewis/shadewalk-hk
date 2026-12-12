export type CoverType = 'indoor' | 'covered' | 'exposed';
export type TraversalMode = 'walk' | 'stairs' | 'escalator' | 'lift';

/**
 * Compact node tuple: [lon, lat, level, snap, label?]
 * - level: 0 = ground, >0 = elevated/mall floor, <0 = underground subway
 * - snap: 1 = ground/street-accessible entry point, 0 = elevated/underground only
 */
export type GraphNodeTuple =
  | [lon: number, lat: number, level: number, snap: 0 | 1]
  | [lon: number, lat: number, level: number, snap: 0 | 1, label: string];

/**
 * Compact directed edge tuple: [u, v, len, typeIdx, modeIdx, open, coords?]
 * - open: "HHMM-HHMM" in HKT (supports midnight wraparound) or null for 24/7
 * - coords: optional intermediate [lon, lat] points for curved rendering
 */
export type GraphEdgeTuple =
  | [
      u: number,
      v: number,
      len: number,
      typeIdx: 0 | 1 | 2,
      modeIdx: 0 | 1 | 2 | 3,
      open: string | null,
    ]
  | [
      u: number,
      v: number,
      len: number,
      typeIdx: 0 | 1 | 2,
      modeIdx: 0 | 1 | 2 | 3,
      open: string | null,
      coords: [number, number][],
    ];

export interface GraphMeta {
  region: string;
  name: string;
  bbox: [minLon: number, minLat: number, maxLon: number, maxLat: number];
  updated: string;
  types: [CoverType, CoverType, CoverType];
  modes: [TraversalMode, TraversalMode, TraversalMode, TraversalMode];
}

export interface RoutingGraph {
  meta: GraphMeta;
  nodes: GraphNodeTuple[];
  edges: GraphEdgeTuple[];
}

export interface ParsedNode {
  id: number;
  lon: number;
  lat: number;
  level: number;
  snap: boolean;
  label?: string;
}

export interface ParsedEdge {
  id: number;
  u: number;
  v: number;
  len: number;
  type: CoverType;
  mode: TraversalMode;
  open: string | null;
  coordinates: [number, number][];
}
