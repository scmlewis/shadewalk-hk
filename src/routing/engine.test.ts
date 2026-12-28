import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { BuildingDataset } from '../types/buildings';
import type { RoutingGraph } from '../types/graph';
import type { TileManifest, TilePayload } from '../types/tiles';
import {
  computeEdgeWeight,
  haversineMeters,
  isEdgeOpen,
  RoutingEngine,
} from './engine';
import { ShadowEngine } from './shadowEngine';
import { getSolarContext } from '../utils/sunContext';

const taikooGraph: RoutingGraph = JSON.parse(
  readFileSync(resolve(process.cwd(), 'public/data/graph.json'), 'utf-8'),
);

const taikooBuildings: BuildingDataset = JSON.parse(
  readFileSync(resolve(process.cwd(), 'public/data/buildings.json'), 'utf-8'),
);

const centralGraph: RoutingGraph = JSON.parse(
  readFileSync(
    resolve(process.cwd(), 'public/data/central_admiralty/graph.json'),
    'utf-8',
  ),
);

const centralBuildings: BuildingDataset = JSON.parse(
  readFileSync(
    resolve(process.cwd(), 'public/data/central_admiralty/buildings.json'),
    'utf-8',
  ),
);

const cwbGraph: RoutingGraph = JSON.parse(
  readFileSync(
    resolve(process.cwd(), 'public/data/causeway_bay_wanchai/graph.json'),
    'utf-8',
  ),
);

const cwbBuildings: BuildingDataset = JSON.parse(
  readFileSync(
    resolve(process.cwd(), 'public/data/causeway_bay_wanchai/buildings.json'),
    'utf-8',
  ),
);

const tstGraph: RoutingGraph = JSON.parse(
  readFileSync(
    resolve(process.cwd(), 'public/data/tsim_sha_tsui/graph.json'),
    'utf-8',
  ),
);

const tstBuildings: BuildingDataset = JSON.parse(
  readFileSync(
    resolve(process.cwd(), 'public/data/tsim_sha_tsui/buildings.json'),
    'utf-8',
  ),
);

describe('isEdgeOpen (HKT time windows)', () => {
  it('handles 24/7 null windows', () => {
    expect(isEdgeOpen(null, 0)).toBe(true);
    expect(isEdgeOpen(null, 3 * 60)).toBe(true);
  });

  it('handles standard daytime mall windows (0700-2300)', () => {
    expect(isEdgeOpen('0700-2300', 7 * 60)).toBe(true);
    expect(isEdgeOpen('0700-2300', 14 * 60)).toBe(true);
    expect(isEdgeOpen('0700-2300', 22 * 60 + 59)).toBe(true);
    expect(isEdgeOpen('0700-2300', 23 * 60)).toBe(false);
    expect(isEdgeOpen('0700-2300', 6 * 60 + 59)).toBe(false);
  });

  it('handles midnight wraparound windows (0600-0100)', () => {
    expect(isEdgeOpen('0600-0100', 23 * 60 + 30)).toBe(true);
    expect(isEdgeOpen('0600-0100', 0 * 60 + 30)).toBe(true);
    expect(isEdgeOpen('0600-0100', 1 * 60)).toBe(false);
    expect(isEdgeOpen('0600-0100', 3 * 60)).toBe(false);
    expect(isEdgeOpen('0600-0100', 6 * 60)).toBe(true);
  });
});

describe('3D level separation & time-aware rerouting', () => {
  it('prevents false intersections between elevated bridges and ground roads without vertical links', () => {
    const crossingGraph: RoutingGraph = {
      meta: {
        region: 'test_3d',
        name: '3D Separation Test',
        bbox: [114.21, 22.28, 114.22, 22.29],
        updated: '2026-12-12',
        types: ['indoor', 'covered', 'exposed'],
        modes: ['walk', 'stairs', 'escalator', 'lift'],
      },
      nodes: [
        [114.214, 22.286, 0, 1, 'Ground West'],
        [114.216, 22.286, 0, 1, 'Ground East'],
        [114.215, 22.285, 2, 0, 'Bridge South (L2)'],
        [114.215, 22.287, 2, 0, 'Bridge North (L2)'],
      ],
      edges: [
        [0, 1, 210, 2, 0, null],
        [1, 0, 210, 2, 0, null],
        [2, 3, 225, 0, 0, null],
        [3, 2, 225, 0, 0, null],
      ],
    };

    const engine = new RoutingEngine(crossingGraph);
    expect(
      engine.findRoute(0, 3, {
        mode: 'baseline',
        shadePriority: 0,
        timeMinutesHKT: 12 * 60,
      }),
    ).toBeNull();
  });

  it('reroutes around closed indoor malls late at night (23:30 HKT)', () => {
    const mallGraph: RoutingGraph = {
      meta: {
        region: 'test_hours',
        name: 'Hours Test',
        bbox: [114.21, 22.28, 114.22, 22.29],
        updated: '2026-12-12',
        types: ['indoor', 'covered', 'exposed'],
        modes: ['walk', 'stairs', 'escalator', 'lift'],
      },
      nodes: [
        [114.21, 22.286, 0, 1, 'Start'],
        [114.212, 22.286, 0, 1, 'End'],
      ],
      edges: [
        [0, 1, 220, 0, 0, '0700-2300'], // indoor mall
        [0, 1, 240, 2, 0, null], // 24/7 exposed street
      ],
    };
    const engine = new RoutingEngine(mallGraph);
    const day = engine.findRoute(0, 1, {
      mode: 'shaded',
      shadePriority: 2.0,
      timeMinutesHKT: 14 * 60,
    });
    const night = engine.findRoute(0, 1, {
      mode: 'shaded',
      shadePriority: 2.0,
      timeMinutesHKT: 23 * 60 + 30,
    });

    expect(day?.cover.indoorM).toBe(220);
    expect(night?.cover.indoorM).toBe(0);
    expect(night?.cover.exposedM).toBe(240);
  });
});

describe('RoutingEngine on real Taikoo / Quarry Bay OSM graph', () => {
  const engine = new RoutingEngine(taikooGraph);

  it('satisfies A* heuristic admissibility across all real edges', () => {
    expect(engine.nodes.length).toBeGreaterThan(500);
    expect(engine.edges.length).toBeGreaterThan(1000);
    for (const edge of engine.edges) {
      const u = engine.nodes[edge.u];
      const v = engine.nodes[edge.v];
      const straightLine = haversineMeters(u.lon, u.lat, v.lon, v.lat);
      const minWeight = computeEdgeWeight(edge, 'shaded', 0, 1.0);
      expect(minWeight).toBeGreaterThanOrEqual(straightLine - 1e-6);
    }
  });

  it('matches exact Dijkstra optimal cost across all shadePriority settings (Quarry Bay MTR -> Cityplaza)', () => {
    const start = engine.snapPoint({ lon: 114.2098, lat: 22.2879 });
    const goal = engine.snapPoint({ lon: 114.2173, lat: 22.2867 });

    for (const shadePriority of [0, 0.8, 2.0, 3.0]) {
      const aStar = engine.findRoute(start.id, goal.id, {
        mode: 'shaded',
        shadePriority,
        timeMinutesHKT: 14 * 60,
        useHeuristic: true,
      });
      const dijkstra = engine.findRoute(start.id, goal.id, {
        mode: 'shaded',
        shadePriority,
        timeMinutesHKT: 14 * 60,
        useHeuristic: false,
      });

      expect(aStar).not.toBeNull();
      expect(dijkstra).not.toBeNull();
      expect(aStar!.weightedCost).toBeCloseTo(dijkstra!.weightedCost, 4);
    }
  });

  it('snaps coordinates to ground-level accessible entry nodes by default', () => {
    const snapped = engine.snapPoint({ lon: 114.2173, lat: 22.2867 });
    expect(snapped.level).toBe(0);
    expect(snapped.snap).toBe(true);
  });

  it('computes dual routes on the real 1,197-node graph in under 300ms with improved shelter', () => {
    const res = engine.computeDualRoutes({
      origin: { lon: 114.2098, lat: 22.2879 }, // Quarry Bay MTR
      destination: { lon: 114.2173, lat: 22.2867 }, // Cityplaza
      shadePriority: 2.0,
      timeMinutesHKT: 14 * 60,
    });

    expect(res.baseline).not.toBeNull();
    expect(res.shaded).not.toBeNull();
    expect(res.shaded!.cover.shelteredPct).toBeGreaterThanOrEqual(
      res.baseline!.cover.shelteredPct,
    );
    expect(res.computeTimeMs).toBeLessThan(300);
  });

  it('computes valid Hong Kong solar elevation angles for daytime and night', () => {
    const noon = getSolarContext(14 * 60);
    expect(noon.isDaylight).toBe(true);
    expect(noon.altitudeDeg).toBeGreaterThan(15);
    expect(noon.altitudeDeg).toBeLessThan(90);

    const night = getSolarContext(23 * 60 + 30);
    expect(night.isDaylight).toBe(false);
    expect(night.label).toBe('Night');
  });

  it('casts accurate 3D skyscraper shadows depending on sun azimuth and altitude', () => {
    // 100m tall tower centered south of point (114.215, 22.2865)
    const tower: BuildingDataset = {
      meta: { region: 'test', count: 1 },
      buildings: [
        [
          100,
          [
            [114.2148, 22.2859],
            [114.2152, 22.2859],
            [114.2152, 22.2862],
            [114.2148, 22.2862],
            [114.2148, 22.2859],
          ],
        ],
      ],
    };
    const se = new ShadowEngine(tower);
    // Sun due South (180°) at 45° -> 100m tower casts 100m shadow North across (114.215, 22.2865) (~33m north)
    expect(se.isPointInShadow(114.215, 22.2865, 45, 180)).toBe(true);
    // Sun due North (0°) at 45° -> shadow falls South, so north point is in direct sun
    expect(se.isPointInShadow(114.215, 22.2865, 45, 0)).toBe(false);
  });

  it('runs real 419-building shadow-aware dual A* routing in under 300ms', () => {
    const shadowRouter = new RoutingEngine(taikooGraph, taikooBuildings);
    const solar = getSolarContext(14 * 60);
    const res = shadowRouter.computeDualRoutes({
      origin: { lon: 114.2098, lat: 22.2879 },
      destination: { lon: 114.2173, lat: 22.2867 },
      shadePriority: 2.0,
      timeMinutesHKT: 14 * 60,
      solar: { altitudeDeg: solar.altitudeDeg, azimuthDeg: solar.azimuthDeg },
    });

    expect(res.shaded).not.toBeNull();
    expect(res.baseline).not.toBeNull();
    expect(res.shaded!.cover.totalShadePct).toBeGreaterThanOrEqual(
      res.shaded!.cover.shelteredPct,
    );
    expect(res.computeTimeMs).toBeLessThan(300);
  });

  it('reflects seasonal sun elevation difference in HK (Jun 21 summer vs Dec 21 winter)', () => {
    const summerNoon = getSolarContext(12 * 60 + 30, '2026-06-21');
    const winterNoon = getSolarContext(12 * 60 + 30, '2026-12-21');
    expect(summerNoon.altitudeDeg).toBeGreaterThan(80);
    expect(winterNoon.altitudeDeg).toBeLessThan(50);
    expect(summerNoon.altitudeDeg - winterNoon.altitudeDeg).toBeGreaterThan(35);
  });

  it('computes shadow-aware dual routes on real Central / Admiralty (2,566 nodes / 684 buildings) in < 300ms', () => {
    const centralRouter = new RoutingEngine(centralGraph, centralBuildings);
    const solar = getSolarContext(14 * 60, '2026-06-21');
    const res = centralRouter.computeDualRoutes({
      origin: { lon: 114.1581, lat: 22.2852 }, // IFC Mall
      destination: { lon: 114.1653, lat: 22.2775 }, // Pacific Place
      shadePriority: 2.0,
      timeMinutesHKT: 14 * 60,
      solar: { altitudeDeg: solar.altitudeDeg, azimuthDeg: solar.azimuthDeg },
    });

    expect(res.baseline).not.toBeNull();
    expect(res.shaded).not.toBeNull();
    expect(res.shaded!.cover.totalShadePct).toBeGreaterThanOrEqual(
      res.baseline!.cover.totalShadePct,
    );
    expect(res.computeTimeMs).toBeLessThan(300);
  });

  it('computes shadow-aware dual routes on real Causeway Bay / Wan Chai (2,225 nodes / 1,186 buildings) in < 300ms', () => {
    const cwbRouter = new RoutingEngine(cwbGraph, cwbBuildings);
    const solar = getSolarContext(14 * 60, '2026-12-12');
    const res = cwbRouter.computeDualRoutes({
      origin: { lon: 114.1732, lat: 22.2776 }, // Wan Chai MTR
      destination: { lon: 114.1838, lat: 22.2798 }, // Hysan Place
      shadePriority: 2.0,
      timeMinutesHKT: 14 * 60,
      solar: { altitudeDeg: solar.altitudeDeg, azimuthDeg: solar.azimuthDeg },
    });

    expect(res.baseline).not.toBeNull();
    expect(res.shaded).not.toBeNull();
    expect(res.shaded!.cover.totalShadePct).toBeGreaterThanOrEqual(
      res.baseline!.cover.totalShadePct,
    );
    expect(res.computeTimeMs).toBeLessThan(300);
  });

  it('computes shadow-aware dual routes on real Tsim Sha Tsui (1,492 nodes / 784 buildings) and honors Step-Free mode', () => {
    const tstRouter = new RoutingEngine(tstGraph, tstBuildings);
    const solar = getSolarContext(14 * 60, '2026-12-12');
    // Harbour City -> Kowloon Park has a strictly stair-free path
    const stepFreeRes = tstRouter.computeDualRoutes({
      origin: { lon: 114.1685, lat: 22.2962 }, // Harbour City
      destination: { lon: 114.1704, lat: 22.3002 }, // Kowloon Park
      shadePriority: 2.0,
      timeMinutesHKT: 14 * 60,
      avoidStairs: true,
      solar: { altitudeDeg: solar.altitudeDeg, azimuthDeg: solar.azimuthDeg },
    });

    expect(stepFreeRes.baseline).not.toBeNull();
    expect(stepFreeRes.shaded).not.toBeNull();
    expect(stepFreeRes.shaded!.segments.every((s) => s.mode !== 'stairs')).toBe(
      true,
    );
    expect(stepFreeRes.computeTimeMs).toBeLessThan(300);

    // Star Ferry -> K11 Art Mall gracefully falls back when an OSM subway lift is unmapped
    const fallbackRes = tstRouter.computeDualRoutes({
      origin: { lon: 114.1688, lat: 22.2938 },
      destination: { lon: 114.1737, lat: 22.2977 },
      shadePriority: 2.0,
      timeMinutesHKT: 14 * 60,
      avoidStairs: true,
      solar: { altitudeDeg: solar.altitudeDeg, azimuthDeg: solar.azimuthDeg },
    });
    expect(fallbackRes.shaded).not.toBeNull();
  });

  it('stitches territory-wide HK tiles seamlessly for New Territories (Sha Tin) routing', () => {
    const manifest: TileManifest = JSON.parse(
      readFileSync(
        resolve(process.cwd(), 'public/data/tiles/manifest.json'),
        'utf-8',
      ),
    );
    expect(manifest.stats.tiles).toBeGreaterThan(500);
    expect(manifest.stats.nodes).toBeGreaterThan(100_000);
    expect(manifest.stats.buildings).toBeGreaterThan(80_000);

    // Load tiles around Sha Tin (New Town Plaza -> Sha Tin Park)
    const tx = Math.floor(
      (114.188 - manifest.grid.originLon) / manifest.grid.stepLon,
    );
    const ty = Math.floor(
      (22.3818 - manifest.grid.originLat) / manifest.grid.stepLat,
    );
    const avail = new Set(manifest.tiles);
    const tiles: TilePayload[] = [];
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const key = `${tx + dx}_${ty + dy}`;
        if (!avail.has(key)) continue;
        tiles.push(
          JSON.parse(
            readFileSync(
              resolve(process.cwd(), `public/data/tiles/${key}.json`),
              'utf-8',
            ),
          ),
        );
      }
    }

    const gidMap = new Map<number, number>();
    const nodes: RoutingGraph['nodes'] = [];
    const edges: RoutingGraph['edges'] = [];
    const buildings: BuildingDataset['buildings'] = [];
    for (const t of tiles) {
      for (const n of t.nodes) {
        if (gidMap.has(n[0])) continue;
        gidMap.set(n[0], nodes.length);
        nodes.push(
          n.length === 6 ? [n[1], n[2], n[3], n[4], n[5]] : [n[1], n[2], n[3], n[4]],
        );
      }
    }
    for (const t of tiles) {
      for (const e of t.edges) {
        const u = gidMap.get(e[0]);
        const v = gidMap.get(e[1]);
        if (u === undefined || v === undefined) continue;
        edges.push(
          e.length === 7 && e[6]
            ? [u, v, e[2], e[3], e[4], e[5], e[6]]
            : [u, v, e[2], e[3], e[4], e[5]],
        );
      }
      buildings.push(...t.buildings);
    }

    const stRouter = new RoutingEngine(
      {
        meta: {
          region: 'shatin_test',
          name: 'Sha Tin Tiled',
          bbox: manifest.bbox,
          updated: manifest.updated,
          types: manifest.types,
          modes: manifest.modes,
        },
        nodes,
        edges,
      },
      { meta: { region: 'shatin_test', count: buildings.length }, buildings },
    );

    const solar = getSolarContext(14 * 60, '2026-06-21', 22.38, 114.19);
    const res = stRouter.computeDualRoutes({
      origin: { lon: 114.188, lat: 22.3818 }, // New Town Plaza
      destination: { lon: 114.1912, lat: 22.3788 }, // Sha Tin Park
      shadePriority: 2.0,
      timeMinutesHKT: 14 * 60,
      solar: { altitudeDeg: solar.altitudeDeg, azimuthDeg: solar.azimuthDeg },
    });

    expect(res.baseline).not.toBeNull();
    expect(res.shaded).not.toBeNull();
    expect(res.shaded!.cover.totalShadePct).toBeGreaterThanOrEqual(
      res.baseline!.cover.totalShadePct,
    );
    expect(res.computeTimeMs).toBeLessThan(300);
  });

  it('routes a long cross-district walk (TST Star Ferry -> Mong Kok Langham Place, ~3.5 km) via corridor tiles', () => {
    const manifest: TileManifest = JSON.parse(
      readFileSync(
        resolve(process.cwd(), 'public/data/tiles/manifest.json'),
        'utf-8',
      ),
    );
    const origin = { lon: 114.1688, lat: 22.2938 }; // TST Star Ferry
    const dest = { lon: 114.1684, lat: 22.3181 }; // Mong Kok Langham Place
    const avail = new Set(manifest.tiles);
    const keySet = new Set<string>();
    const steps = 8;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const lon = origin.lon + (dest.lon - origin.lon) * t;
      const lat = origin.lat + (dest.lat - origin.lat) * t;
      const tx = Math.floor(
        (lon - manifest.grid.originLon) / manifest.grid.stepLon,
      );
      const ty = Math.floor(
        (lat - manifest.grid.originLat) / manifest.grid.stepLat,
      );
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const k = `${tx + dx}_${ty + dy}`;
          if (avail.has(k)) keySet.add(k);
        }
      }
    }

    const gidMap = new Map<number, number>();
    const nodes: RoutingGraph['nodes'] = [];
    const edges: RoutingGraph['edges'] = [];
    const buildings: BuildingDataset['buildings'] = [];
    const tiles: TilePayload[] = Array.from(keySet).map((k) =>
      JSON.parse(
        readFileSync(
          resolve(process.cwd(), `public/data/tiles/${k}.json`),
          'utf-8',
        ),
      ),
    );
    for (const t of tiles) {
      for (const n of t.nodes) {
        if (gidMap.has(n[0])) continue;
        gidMap.set(n[0], nodes.length);
        nodes.push(
          n.length === 6 ? [n[1], n[2], n[3], n[4], n[5]] : [n[1], n[2], n[3], n[4]],
        );
      }
    }
    for (const t of tiles) {
      for (const e of t.edges) {
        const u = gidMap.get(e[0]);
        const v = gidMap.get(e[1]);
        if (u === undefined || v === undefined) continue;
        edges.push(
          e.length === 7 && e[6]
            ? [u, v, e[2], e[3], e[4], e[5], e[6]]
            : [u, v, e[2], e[3], e[4], e[5]],
        );
      }
      buildings.push(...t.buildings);
    }

    const router = new RoutingEngine(
      {
        meta: {
          region: 'kowloon_corridor',
          name: 'Kowloon Corridor',
          bbox: manifest.bbox,
          updated: manifest.updated,
          types: manifest.types,
          modes: manifest.modes,
        },
        nodes,
        edges,
      },
      { meta: { region: 'kowloon_corridor', count: buildings.length }, buildings },
    );

    const solar = getSolarContext(14 * 60, '2026-06-21', 22.305, 114.168);
    const res = router.computeDualRoutes({
      origin,
      destination: dest,
      shadePriority: 2.0,
      timeMinutesHKT: 14 * 60,
      solar: { altitudeDeg: solar.altitudeDeg, azimuthDeg: solar.azimuthDeg },
    });

    expect(res.baseline).not.toBeNull();
    expect(res.shaded).not.toBeNull();
    expect(res.shaded!.distanceM).toBeGreaterThan(2500);
    expect(res.shaded!.cover.totalShadePct).toBeGreaterThanOrEqual(
      res.baseline!.cover.totalShadePct,
    );
    expect(res.computeTimeMs).toBeLessThan(300);
  });

  it('ignores building shadows and prefers covered walkways in rainMode (Stay Dry)', () => {
    const rainGraph: RoutingGraph = {
      meta: {
        region: 'test_rain',
        name: 'Rain Mode Test',
        bbox: [114.21, 22.28, 114.22, 22.29],
        updated: '2026-12-28',
        types: ['indoor', 'covered', 'exposed'],
        modes: ['walk', 'stairs', 'escalator', 'lift'],
      },
      nodes: [
        [114.21, 22.286, 0, 1, 'Start'],
        [114.212, 22.286, 0, 1, 'End'],
      ],
      edges: [
        [0, 1, 100, 2, 0, null], // exposed street (even if fully shadowed)
        [0, 1, 260, 1, 0, null], // covered walkway (2.6x longer)
      ],
    };
    const rainEngine = new RoutingEngine(rainGraph);
    const exposedEdge = rainEngine.edges[0];
    const coveredEdge = rainEngine.edges[1];

    // In normal sun mode with full shadow (1.0), exposed is cheaper than a 2.6x covered detour
    const normalExposed = computeEdgeWeight(exposedEdge, 'shaded', 2.0, 1.0, 1.0, false, false);
    const normalCovered = computeEdgeWeight(coveredEdge, 'shaded', 2.0, 1.0, 0, false, false);
    expect(normalExposed).toBeLessThan(normalCovered);

    // In rainMode, building shadow is ignored and exposed is strictly penalized above the covered detour
    const rainExposed = computeEdgeWeight(exposedEdge, 'shaded', 2.0, 1.0, 1.0, false, true);
    const rainCovered = computeEdgeWeight(coveredEdge, 'shaded', 2.0, 1.0, 0, false, true);
    expect(rainExposed).toBeGreaterThan(rainCovered);
    // Still admissible (>= length)
    expect(rainExposed).toBeGreaterThanOrEqual(exposedEdge.len);
  });

  it('computes Best Time to Leave forecast slots with a single best option', () => {
    const engine = new RoutingEngine(centralGraph, centralBuildings);
    const slots = [0, 30, 60, 90].map((offsetMin) => {
      const tMin = 12 * 60 + offsetMin;
      const s = getSolarContext(tMin, '2026-06-21', 22.28, 114.16);
      return {
        offsetMin,
        timeMinutesHKT: tMin,
        solar: { altitudeDeg: s.altitudeDeg, azimuthDeg: s.azimuthDeg },
        envMultiplier: 1.0,
      };
    });
    const forecast = engine.computeDepartureForecast(
      {
        origin: { lon: 114.1581, lat: 22.2852 },
        destination: { lon: 114.1653, lat: 22.2775 },
        shadePriority: 2.0,
        timeMinutesHKT: 12 * 60,
      },
      slots,
    );
    expect(forecast).toHaveLength(4);
    expect(forecast.filter((s) => s.isBest)).toHaveLength(1);
    for (const slot of forecast) {
      expect(slot.shadePct).toBeGreaterThanOrEqual(0);
      expect(slot.shadePct).toBeLessThanOrEqual(100);
    }
  });
});
