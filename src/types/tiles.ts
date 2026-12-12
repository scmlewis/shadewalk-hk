import type { BuildingTuple } from './buildings';
import type { CoverType, TraversalMode } from './graph';

export type TileNodeTuple =
  | [gid: number, lon: number, lat: number, level: number, snap: 0 | 1]
  | [
      gid: number,
      lon: number,
      lat: number,
      level: number,
      snap: 0 | 1,
      label: string,
    ];

export type TileEdgeTuple =
  | [
      uGid: number,
      vGid: number,
      len: number,
      typeIdx: 0 | 1 | 2,
      modeIdx: 0 | 1 | 2 | 3,
      open: string | null,
    ]
  | [
      uGid: number,
      vGid: number,
      len: number,
      typeIdx: 0 | 1 | 2,
      modeIdx: 0 | 1 | 2 | 3,
      open: string | null,
      coords: [number, number][],
    ];

export interface TilePayload {
  tx: number;
  ty: number;
  nodes: TileNodeTuple[];
  edges: TileEdgeTuple[];
  buildings: BuildingTuple[];
}

export interface TileManifest {
  version: number;
  updated: string;
  bbox: [minLon: number, minLat: number, maxLon: number, maxLat: number];
  grid: {
    originLon: number;
    originLat: number;
    stepLon: number;
    stepLat: number;
  };
  types: [CoverType, CoverType, CoverType];
  modes: [TraversalMode, TraversalMode, TraversalMode, TraversalMode];
  stats: {
    tiles: number;
    nodes: number;
    edges: number;
    buildings: number;
    sccs: number;
  };
  tiles: string[];
}
