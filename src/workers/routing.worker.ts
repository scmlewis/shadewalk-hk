import { RoutingEngine } from '../routing/engine';
import type {
  DepartureForecastSlot,
  DualRouteResponse,
  RouteQuery,
} from '../routing/types';
import type { BuildingDataset, BuildingTuple } from '../types/buildings';
import type {
  GraphEdgeTuple,
  GraphNodeTuple,
  RoutingGraph,
} from '../types/graph';
import type { TileManifest, TilePayload } from '../types/tiles';

export interface ForecastSlotInput {
  offsetMin: number;
  timeMinutesHKT: number;
  solar: { altitudeDeg: number; azimuthDeg: number };
  envMultiplier: number;
}

export type WorkerRequest =
  | {
      id: number;
      type: 'INIT';
      graph: RoutingGraph;
      buildings?: BuildingDataset | null;
    }
  | { id: number; type: 'INIT_TILES'; manifest: TileManifest }
  | { id: number; type: 'ROUTE'; query: RouteQuery }
  | { id: number; type: 'ROUTE_TILED'; query: RouteQuery }
  | {
      id: number;
      type: 'FORECAST';
      query: RouteQuery;
      slots: ForecastSlotInput[];
    };

export interface TiledRouteMeta {
  tileKeys: string[];
  stitchedBbox: [number, number, number, number];
  nodeCount: number;
  edgeCount: number;
  /** Only populated when the active tile set changes (avoids re-cloning buildings on slider drags). */
  buildings?: BuildingDataset;
  graph?: RoutingGraph;
}

export type WorkerResponse =
  | { id: number; type: 'INIT_OK'; nodeCount: number; edgeCount: number }
  | { id: number; type: 'ROUTE_OK'; result: DualRouteResponse }
  | {
      id: number;
      type: 'ROUTE_TILED_OK';
      result: DualRouteResponse;
      meta: TiledRouteMeta;
    }
  | { id: number; type: 'FORECAST_OK'; slots: DepartureForecastSlot[] }
  | { id: number; type: 'ERROR'; error: string };

let engine: RoutingEngine | null = null;
let manifest: TileManifest | null = null;
let availableTiles = new Set<string>();
const MAX_CACHED_TILES = 80;
const MAX_CORRIDOR_STEPS = 120;
const TILE_FETCH_TIMEOUT_MS = 8000;
const TILE_FETCH_CONCURRENCY = 6;

const tileCache = new Map<string, TilePayload>();

function getCachedTile(key: string): TilePayload | undefined {
  const payload = tileCache.get(key);
  if (!payload) return undefined;
  // Refresh insertion order for simple LRU eviction
  tileCache.delete(key);
  tileCache.set(key, payload);
  return payload;
}

function setCachedTile(key: string, payload: TilePayload): void {
  if (tileCache.has(key)) {
    tileCache.delete(key);
  }
  tileCache.set(key, payload);
  while (tileCache.size > MAX_CACHED_TILES) {
    const oldestKey = tileCache.keys().next().value;
    if (oldestKey === undefined) break;
    tileCache.delete(oldestKey);
  }
}
let activeTileSetKey = '';
let activeStitchedBbox: [number, number, number, number] = [
  113.8, 22.12, 114.48, 22.59,
];
let activeNodeCount = 0;
let activeEdgeCount = 0;

function lonLatToTile(
  m: TileManifest,
  lon: number,
  lat: number,
): [number, number] {
  return [
    Math.floor((lon - m.grid.originLon) / m.grid.stepLon),
    Math.floor((lat - m.grid.originLat) / m.grid.stepLat),
  ];
}

function selectTilesForRoute(
  m: TileManifest,
  origin: { lon: number; lat: number },
  dest: { lon: number; lat: number },
): { keys: string[]; bbox: [number, number, number, number] } {
  // Corridor-buffered tile selection: samples along the origin->dest line so
  // even long cross-district Hong Kong walks (5-15 km) stitch seamlessly without
  // fetching huge empty rectangular corners.
  const dLon = dest.lon - origin.lon;
  const dLat = dest.lat - origin.lat;
  const approxDeg = Math.hypot(dLon, dLat);
  const steps = Math.max(
    1,
    Math.min(MAX_CORRIDOR_STEPS, Math.ceil(approxDeg / 0.005)),
  );

  const keySet = new Set<string>();
  const addWithNeighbors = (tx: number, ty: number, radius: number) => {
    for (let dx = -radius; dx <= radius; dx++) {
      for (let dy = -radius; dy <= radius; dy++) {
        const key = `${tx + dx}_${ty + dy}`;
        if (availableTiles.has(key)) keySet.add(key);
      }
    }
  };

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const lon = origin.lon + dLon * t;
    const lat = origin.lat + dLat * t;
    const [tx, ty] = lonLatToTile(m, lon, lat);
    addWithNeighbors(tx, ty, 1);
  }

  const keys = Array.from(keySet).sort();
  let bMinLon = Infinity;
  let bMinLat = Infinity;
  let bMaxLon = -Infinity;
  let bMaxLat = -Infinity;

  for (const key of keys) {
    const [tx, ty] = key.split('_').map(Number);
    const tMinLon = m.grid.originLon + tx * m.grid.stepLon;
    const tMinLat = m.grid.originLat + ty * m.grid.stepLat;
    if (tMinLon < bMinLon) bMinLon = tMinLon;
    if (tMinLat < bMinLat) bMinLat = tMinLat;
    if (tMinLon + m.grid.stepLon > bMaxLon) bMaxLon = tMinLon + m.grid.stepLon;
    if (tMinLat + m.grid.stepLat > bMaxLat) bMaxLat = tMinLat + m.grid.stepLat;
  }

  const bbox: [number, number, number, number] =
    keys.length > 0 ? [bMinLon, bMinLat, bMaxLon, bMaxLat] : m.bbox;
  return { keys, bbox };
}

async function fetchTiles(keys: string[]): Promise<TilePayload[]> {
  const missing = keys.filter((k) => !tileCache.has(k));
  if (missing.length > 0) {
    for (let i = 0; i < missing.length; i += TILE_FETCH_CONCURRENCY) {
      const batch = missing.slice(i, i + TILE_FETCH_CONCURRENCY);
      const fetched = await Promise.all(
        batch.map(async (k) => {
          const res = await fetch(`/data/tiles/${k}.json`, {
            signal: AbortSignal.timeout(TILE_FETCH_TIMEOUT_MS),
          });
          if (!res.ok) throw new Error(`Tile ${k} HTTP ${res.status}`);
          return [k, (await res.json()) as TilePayload] as const;
        }),
      );
      for (const [k, payload] of fetched) {
        setCachedTile(k, payload);
      }
    }
  }
  return keys.map((k) => getCachedTile(k)!);
}

function stitchTiles(
  m: TileManifest,
  tiles: TilePayload[],
  bbox: [number, number, number, number],
): { graph: RoutingGraph; buildings: BuildingDataset } {
  const gidToLocal = new Map<number, number>();
  const nodes: GraphNodeTuple[] = [];
  const edges: GraphEdgeTuple[] = [];
  const buildings: BuildingTuple[] = [];

  for (const tile of tiles) {
    for (const n of tile.nodes) {
      const gid = n[0];
      if (gidToLocal.has(gid)) continue;
      gidToLocal.set(gid, nodes.length);
      if (n.length === 6) {
        nodes.push([n[1], n[2], n[3], n[4], n[5]]);
      } else {
        nodes.push([n[1], n[2], n[3], n[4]]);
      }
    }
  }

  for (const tile of tiles) {
    for (const e of tile.edges) {
      const u = gidToLocal.get(e[0]);
      const v = gidToLocal.get(e[1]);
      if (u === undefined || v === undefined) continue;
      if (e.length === 7 && e[6]) {
        edges.push([u, v, e[2], e[3], e[4], e[5], e[6]]);
      } else {
        edges.push([u, v, e[2], e[3], e[4], e[5]]);
      }
    }
    for (const b of tile.buildings) {
      buildings.push(b);
    }
  }

  const graph: RoutingGraph = {
    meta: {
      region: 'hong_kong_tiled',
      name: 'Hong Kong (Tiled 3D)',
      bbox,
      updated: m.updated,
      types: m.types,
      modes: m.modes,
    },
    nodes,
    edges,
  };

  return {
    graph,
    buildings: {
      meta: { region: 'hong_kong_tiled', count: buildings.length },
      buildings,
    },
  };
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  try {
    if (msg.type === 'INIT') {
      engine = new RoutingEngine(msg.graph, msg.buildings);
      const response: WorkerResponse = {
        id: msg.id,
        type: 'INIT_OK',
        nodeCount: engine.nodes.length,
        edgeCount: engine.edges.length,
      };
      self.postMessage(response);
      return;
    }

    if (msg.type === 'INIT_TILES') {
      manifest = msg.manifest;
      availableTiles = new Set(msg.manifest.tiles);
      activeTileSetKey = '';
      engine = null;
      const response: WorkerResponse = {
        id: msg.id,
        type: 'INIT_OK',
        nodeCount: msg.manifest.stats.nodes,
        edgeCount: msg.manifest.stats.edges,
      };
      self.postMessage(response);
      return;
    }

    if (msg.type === 'ROUTE') {
      if (!engine) {
        throw new Error('Routing engine not initialized');
      }
      const result = engine.computeDualRoutes(msg.query);
      const response: WorkerResponse = {
        id: msg.id,
        type: 'ROUTE_OK',
        result,
      };
      self.postMessage(response);
      return;
    }

    if (msg.type === 'ROUTE_TILED') {
      if (!manifest) {
        throw new Error('Tile manifest not initialized');
      }
      const { keys, bbox } = selectTilesForRoute(
        manifest,
        msg.query.origin,
        msg.query.destination,
      );
      if (keys.length === 0) {
        throw new Error('No pedestrian tiles available at selected Hong Kong location');
      }

      const setKey = keys.join('|');
      let newBuildings: BuildingDataset | undefined;
      let newGraph: RoutingGraph | undefined;

      if (setKey !== activeTileSetKey || !engine) {
        const loaded = await fetchTiles(keys);
        const stitched = stitchTiles(manifest, loaded, bbox);
        engine = new RoutingEngine(stitched.graph, stitched.buildings);
        activeTileSetKey = setKey;
        activeStitchedBbox = bbox;
        activeNodeCount = stitched.graph.nodes.length;
        activeEdgeCount = stitched.graph.edges.length;
        newBuildings = stitched.buildings;
        newGraph = stitched.graph;
      }

      const result = engine.computeDualRoutes(msg.query);
      const response: WorkerResponse = {
        id: msg.id,
        type: 'ROUTE_TILED_OK',
        result,
        meta: {
          tileKeys: keys,
          stitchedBbox: activeStitchedBbox,
          nodeCount: activeNodeCount,
          edgeCount: activeEdgeCount,
          buildings: newBuildings,
          graph: newGraph,
        },
      };
      self.postMessage(response);
      return;
    }

    if (msg.type === 'FORECAST') {
      if (!engine) {
        const response: WorkerResponse = {
          id: msg.id,
          type: 'FORECAST_OK',
          slots: [],
        };
        self.postMessage(response);
        return;
      }
      const slots = engine.computeDepartureForecast(msg.query, msg.slots);
      const response: WorkerResponse = {
        id: msg.id,
        type: 'FORECAST_OK',
        slots,
      };
      self.postMessage(response);
      return;
    }
  } catch (err: unknown) {
    const response: WorkerResponse = {
      id: msg.id,
      type: 'ERROR',
      error: err instanceof Error ? err.message : 'Unknown routing worker error',
    };
    self.postMessage(response);
  }
};
