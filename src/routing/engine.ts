import type { BuildingDataset } from '../types/buildings';
import type {
  CoverType,
  ParsedEdge,
  ParsedNode,
  RoutingGraph,
  TraversalMode,
} from '../types/graph';
import { formatLevel, parseRoutingGraph } from '../utils/graphGeoJson';
import { MinHeap } from './minHeap';
import { ShadowEngine } from './shadowEngine';
import type {
  DepartureForecastSlot,
  DualRouteResponse,
  RouteQuery,
  RouteRequestPoint,
  RouteResult,
  RouteSegment,
  RouteTransitionHint,
} from './types';

const EARTH_RADIUS_M = 6_371_000;
const WALK_SPEED_MPS = 1.25;

/**
 * Non-negative vertical transition penalties (in equivalent meters)
 * to prevent unnatural zig-zagging up/down footbridges for tiny shade gains.
 * Strictly >= 0 to preserve A* heuristic admissibility.
 */
export const VERTICAL_PENALTY_M: Record<TraversalMode, number> = {
  walk: 0,
  escalator: 12,
  stairs: 25,
  lift: 35,
};

/** Extra transition time (seconds) for realistic walking ETA. */
const VERTICAL_TIME_S: Record<TraversalMode, number> = {
  walk: 0,
  escalator: 10,
  stairs: 20,
  lift: 30,
};

export function haversineMeters(
  lon1: number,
  lat1: number,
  lon2: number,
  lat2: number,
): number {
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const rLat1 = lat1 * toRad;
  const rLat2 = lat2 * toRad;
  const sinLat = Math.sin(dLat / 2);
  const sinLon = Math.sin(dLon / 2);
  const a =
    sinLat * sinLat + Math.cos(rLat1) * Math.cos(rLat2) * sinLon * sinLon;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
}

/**
 * Returns current Hong Kong Time (UTC+8) in minutes since midnight [0, 1439].
 */
export function getCurrentHktMinutes(date: Date = new Date()): number {
  const hktHours = (date.getUTCHours() + 8) % 24;
  return hktHours * 60 + date.getUTCMinutes();
}

export function formatMinutesAsTime(minutes: number): string {
  const normalized = ((Math.floor(minutes) % 1440) + 1440) % 1440;
  const hh = String(Math.floor(normalized / 60)).padStart(2, '0');
  const mm = String(normalized % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

/**
 * Checks whether an edge with opening window "HHMM-HHMM" is open at `minutesHKT`.
 * Supports midnight wraparound (e.g., "0600-0100").
 */
export function isEdgeOpen(
  openWindow: string | null,
  minutesHKT: number,
): boolean {
  if (!openWindow) return true;
  const parts = openWindow.split('-');
  if (parts.length !== 2) return true;

  const parseHHMM = (s: string): number | null => {
    if (s.length !== 4) return null;
    const h = Number(s.slice(0, 2));
    const m = Number(s.slice(2, 4));
    if (Number.isNaN(h) || Number.isNaN(m)) return null;
    return h * 60 + m;
  };

  const start = parseHHMM(parts[0]);
  const end = parseHHMM(parts[1]);
  if (start === null || end === null || start === end) return true;

  const now = ((minutesHKT % 1440) + 1440) % 1440;
  if (start < end) {
    return now >= start && now < end;
  }
  // Midnight wraparound (e.g. 0600-0100)
  return now >= start || now < end;
}

export function computeEdgeWeight(
  edge: ParsedEdge,
  mode: 'baseline' | 'shaded',
  shadePriority: number,
  envMultiplier = 1.0,
  shadowFraction = 0,
  softAvoidStairs = false,
  rainMode = false,
): number {
  const safeEnv = Math.max(1.0, envMultiplier);
  const verticalPenalty =
    VERTICAL_PENALTY_M[edge.mode] +
    (softAvoidStairs && edge.mode === 'stairs' ? 400 : 0);

  if (mode === 'baseline') {
    return edge.len + verticalPenalty;
  }

  const pUser = Math.max(0, Math.min(3.0, shadePriority));
  const clampedShadow = Math.max(0, Math.min(1, shadowFraction));
  let alphaCover: number;
  let envScale = 1.0;
  switch (edge.type) {
    case 'indoor':
      alphaCover = 1.0;
      break;
    case 'covered':
      alphaCover = rainMode ? 1.05 : 1.15;
      break;
    case 'exposed':
      if (rainMode) {
        // Building shadows do not block rain: ignore shadowFraction and strongly penalize exposed segments
        alphaCover = 1.0 + Math.max(2.5, pUser) * 1.4;
        envScale = Math.max(1.25, safeEnv);
      } else {
        // Building shadow reduces the direct-sun penalty while strictly keeping alphaCover >= 1.0
        alphaCover = 1.0 + pUser * (1 - 0.72 * clampedShadow);
        envScale = 1.0 + (safeEnv - 1.0) * (1 - clampedShadow);
      }
      break;
  }

  return edge.len * alphaCover * envScale + verticalPenalty;
}

export class RoutingEngine {
  readonly nodes: ParsedNode[];
  readonly edges: ParsedEdge[];
  private readonly adjacency: ParsedEdge[][];
  private readonly shadowEngine: ShadowEngine | null;
  private cachedShadowKey = '';
  private cachedShadows: Float32Array | null = null;
  private cachedSolar: { altitudeDeg: number; azimuthDeg: number } | null = null;

  constructor(rawGraph: RoutingGraph, buildings?: BuildingDataset | null) {
    const parsed = parseRoutingGraph(rawGraph);
    this.nodes = parsed.nodes;
    this.edges = parsed.edges;
    this.adjacency = Array.from({ length: this.nodes.length }, () => []);
    for (const edge of this.edges) {
      this.adjacency[edge.u].push(edge);
    }
    this.shadowEngine = buildings ? new ShadowEngine(buildings) : null;
  }

  private prepareShadowCache(solar?: {
    altitudeDeg: number;
    azimuthDeg: number;
  }): void {
    if (!this.shadowEngine || !solar) {
      this.cachedSolar = null;
      return;
    }
    const key = `${Math.round(solar.altitudeDeg)}:${Math.round(solar.azimuthDeg)}`;
    if (key !== this.cachedShadowKey || !this.cachedShadows) {
      this.cachedShadowKey = key;
      this.cachedShadows = new Float32Array(this.edges.length).fill(-1);
    }
    this.cachedSolar = solar;
  }

  private getLazyEdgeShadow(edge: ParsedEdge): number {
    if (edge.type !== 'exposed') return 1;
    if (!this.shadowEngine || !this.cachedSolar || !this.cachedShadows) return 0;
    const cached = this.cachedShadows[edge.id];
    if (cached >= 0) return cached;
    const val = this.shadowEngine.computeSingleEdgeShadow(
      edge,
      this.cachedSolar.altitudeDeg,
      this.cachedSolar.azimuthDeg,
    );
    this.cachedShadows[edge.id] = val;
    return val;
  }

  /**
   * 3D-aware snapping: prefers ground-level / street-accessible nodes (`snap === true`)
   * within `groundSnapRadiusM` so 2D map taps/GPS don't snap onto elevated footbridges.
   */
  snapPoint(
    point: RouteRequestPoint,
    groundSnapRadiusM = 150,
    avoidStairs = false,
  ): ParsedNode {
    if (
      point.nodeId !== undefined &&
      point.nodeId >= 0 &&
      point.nodeId < this.nodes.length
    ) {
      return this.nodes[point.nodeId];
    }

    let bestGround: ParsedNode | null = null;
    let bestGroundDist = Infinity;
    let bestAny: ParsedNode | null = null;
    let bestAnyDist = Infinity;

    for (const node of this.nodes) {
      if (avoidStairs) {
        const hasNonStairEdge = this.adjacency[node.id].some(
          (e) => e.mode !== 'stairs',
        );
        if (!hasNonStairEdge) continue;
      }

      const dist = haversineMeters(point.lon, point.lat, node.lon, node.lat);
      if (dist < bestAnyDist) {
        bestAnyDist = dist;
        bestAny = node;
      }
      if (node.snap && dist < bestGroundDist) {
        bestGroundDist = dist;
        bestGround = node;
      }
    }

    if (bestGround && bestGroundDist <= groundSnapRadiusM) {
      return bestGround;
    }
    if (!bestAny) {
      throw new Error('Routing graph contains no nodes');
    }
    return bestAny;
  }

  /**
   * Executes A* pathfinding from `startId` to `goalId`.
   * Set `useHeuristic = false` for Dijkstra exact-optimality verification in tests.
   */
  findRoute(
    startId: number,
    goalId: number,
    options: {
      mode: 'baseline' | 'shaded';
      shadePriority: number;
      timeMinutesHKT: number;
      envMultiplier?: number;
      avoidStairs?: boolean;
      softAvoidStairs?: boolean;
      rainMode?: boolean;
      useHeuristic?: boolean;
      useShadows?: boolean;
    },
  ): RouteResult | null {
    const n = this.nodes.length;
    if (startId < 0 || startId >= n || goalId < 0 || goalId >= n) return null;

    if (startId === goalId) {
      const node = this.nodes[startId];
      return {
        nodeIds: [startId],
        segments: [],
        distanceM: 0,
        durationMin: 0,
        weightedCost: 0,
        cover: {
          indoorM: 0,
          coveredM: 0,
          buildingShadedM: 0,
          exposedM: 0,
          shelteredPct: 100,
          totalShadePct: 100,
          indoorPct: 0,
        },
        transitions: [
          {
            nodeId: node.id,
            level: node.level,
            mode: 'walk',
            text: `Already at ${node.label ?? `Node #${node.id}`} (${formatLevel(node.level)})`,
          },
        ],
      };
    }

    const goal = this.nodes[goalId];
    const useHeuristic = options.useHeuristic ?? true;
    const envMultiplier = options.envMultiplier ?? 1.0;
    const useShadows = options.useShadows ?? false;

    const gScore = new Float64Array(n).fill(Infinity);
    const cameFromEdge = new Int32Array(n).fill(-1);
    const closed = new Uint8Array(n);
    const openHeap = new MinHeap();

    gScore[startId] = 0;
    const hStart = useHeuristic
      ? haversineMeters(
          this.nodes[startId].lon,
          this.nodes[startId].lat,
          goal.lon,
          goal.lat,
        )
      : 0;
    openHeap.push(startId, hStart);

    while (openHeap.size > 0) {
      const current = openHeap.pop()!;
      const u = current.node;
      if (closed[u]) continue;
      if (u === goalId) break;
      closed[u] = 1;

      const outgoing = this.adjacency[u];
      for (let i = 0; i < outgoing.length; i++) {
        const edge = outgoing[i];
        if (closed[edge.v]) continue;
        if (options.avoidStairs && edge.mode === 'stairs') continue;
        if (!isEdgeOpen(edge.open, options.timeMinutesHKT)) continue;

        const shadowFrac =
          useShadows && options.mode === 'shaded' && !options.rainMode
            ? this.getLazyEdgeShadow(edge)
            : 0;
        const w = computeEdgeWeight(
          edge,
          options.mode,
          options.shadePriority,
          envMultiplier,
          shadowFrac,
          options.softAvoidStairs,
          options.rainMode,
        );
        const tentativeG = gScore[u] + w;

        if (tentativeG < gScore[edge.v]) {
          gScore[edge.v] = tentativeG;
          cameFromEdge[edge.v] = edge.id;
          const vNode = this.nodes[edge.v];
          const h = useHeuristic
            ? haversineMeters(vNode.lon, vNode.lat, goal.lon, goal.lat)
            : 0;
          openHeap.push(edge.v, tentativeG + h);
        }
      }
    }

    if (cameFromEdge[goalId] === -1) {
      return null;
    }

    // Reconstruct path
    const reversedEdges: ParsedEdge[] = [];
    let curr = goalId;
    while (curr !== startId) {
      const edgeId = cameFromEdge[curr];
      if (edgeId === -1) return null;
      const edge = this.edges[edgeId];
      reversedEdges.push(edge);
      curr = edge.u;
    }
    reversedEdges.reverse();

    return this.buildRouteResult(
      startId,
      reversedEdges,
      gScore[goalId],
      useShadows,
    );
  }

  computeDualRoutes(query: RouteQuery): DualRouteResponse {
    const t0 = performance.now();
    const avoidStairs = Boolean(query.avoidStairs);
    const rainMode = Boolean(query.rainMode);
    const originNode = this.snapPoint(query.origin, 150, avoidStairs);
    const destNode = this.snapPoint(query.destination, 150, avoidStairs);
    this.prepareShadowCache(query.solar);
    const useShadows = Boolean(this.shadowEngine && query.solar);

    const runWithStepFree = (
      mode: 'baseline' | 'shaded',
      shadePriority: number,
      envMultiplier: number,
    ): RouteResult | null => {
      const strict = this.findRoute(originNode.id, destNode.id, {
        mode,
        shadePriority,
        timeMinutesHKT: query.timeMinutesHKT,
        envMultiplier,
        avoidStairs,
        rainMode,
        useShadows,
      });
      if (strict || !avoidStairs) return strict;
      return this.findRoute(originNode.id, destNode.id, {
        mode,
        shadePriority,
        timeMinutesHKT: query.timeMinutesHKT,
        envMultiplier,
        avoidStairs: false,
        softAvoidStairs: true,
        rainMode,
        useShadows,
      });
    };

    const baseline = runWithStepFree('baseline', 0, 1.0);
    const shaded = runWithStepFree(
      'shaded',
      query.shadePriority,
      query.envMultiplier ?? 1.0,
    );

    const computeTimeMs = Math.round((performance.now() - t0) * 100) / 100;

    return {
      originNode,
      destNode,
      baseline,
      shaded,
      computeTimeMs,
    };
  }

  computeDepartureForecast(
    query: RouteQuery,
    slots: Array<{
      offsetMin: number;
      timeMinutesHKT: number;
      solar: { altitudeDeg: number; azimuthDeg: number };
      envMultiplier: number;
    }>,
  ): DepartureForecastSlot[] {
    const avoidStairs = Boolean(query.avoidStairs);
    const rainMode = Boolean(query.rainMode);
    const originNode = this.snapPoint(query.origin, 150, avoidStairs);
    const destNode = this.snapPoint(query.destination, 150, avoidStairs);

    const results: DepartureForecastSlot[] = [];
    let bestScore = -1;

    for (const slot of slots) {
      this.prepareShadowCache(slot.solar);
      const useShadows = Boolean(this.shadowEngine && slot.solar);

      let route = this.findRoute(originNode.id, destNode.id, {
        mode: 'shaded',
        shadePriority: query.shadePriority,
        timeMinutesHKT: slot.timeMinutesHKT,
        envMultiplier: slot.envMultiplier,
        avoidStairs,
        rainMode,
        useShadows,
      });
      if (!route && avoidStairs) {
        route = this.findRoute(originNode.id, destNode.id, {
          mode: 'shaded',
          shadePriority: query.shadePriority,
          timeMinutesHKT: slot.timeMinutesHKT,
          envMultiplier: slot.envMultiplier,
          avoidStairs: false,
          softAvoidStairs: true,
          rainMode,
          useShadows,
        });
      }
      if (!route) continue;

      const metric = rainMode
        ? route.cover.shelteredPct
        : route.cover.totalShadePct;
      if (metric > bestScore) bestScore = metric;

      results.push({
        offsetMin: slot.offsetMin,
        timeMinutesHKT: slot.timeMinutesHKT,
        shadePct: route.cover.totalShadePct,
        shelteredPct: route.cover.shelteredPct,
        durationMin: route.durationMin,
        isBest: false,
      });
    }

    if (results.length > 0 && bestScore >= 0) {
      for (const r of results) {
        const metric = rainMode ? r.shelteredPct : r.shadePct;
        if (metric === bestScore) {
          r.isBest = true;
          break;
        }
      }
    }

    return results;
  }

  private buildRouteResult(
    startId: number,
    pathEdges: ParsedEdge[],
    weightedCost: number,
    useShadows: boolean,
  ): RouteResult {
    const nodeIds: number[] = [startId];
    const segments: RouteSegment[] = [];
    const byCover: Record<CoverType, number> = {
      indoor: 0,
      covered: 0,
      exposed: 0,
    };
    let buildingShadedM = 0;

    let distanceM = 0;
    let totalSeconds = 0;

    for (const edge of pathEdges) {
      nodeIds.push(edge.v);
      distanceM += edge.len;
      const shadowFraction =
        edge.type === 'exposed'
          ? useShadows
            ? this.getLazyEdgeShadow(edge)
            : 0
          : 1;

      if (edge.type === 'exposed') {
        buildingShadedM += edge.len * shadowFraction;
        byCover.exposed += edge.len * (1 - shadowFraction);
      } else {
        byCover[edge.type] += edge.len;
      }

      totalSeconds += edge.len / WALK_SPEED_MPS + VERTICAL_TIME_S[edge.mode];

      segments.push({
        edgeId: edge.id,
        u: edge.u,
        v: edge.v,
        len: edge.len,
        type: edge.type,
        mode: edge.mode,
        uLevel: this.nodes[edge.u].level,
        vLevel: this.nodes[edge.v].level,
        shadowFraction,
        coordinates: edge.coordinates,
      });
    }

    const shelteredM = byCover.indoor + byCover.covered;
    const shelteredPct =
      distanceM > 0 ? Math.round((shelteredM / distanceM) * 100) : 100;
    const totalShadePct =
      distanceM > 0
        ? Math.round(((shelteredM + buildingShadedM) / distanceM) * 100)
        : 100;
    const indoorPct =
      distanceM > 0 ? Math.round((byCover.indoor / distanceM) * 100) : 0;

    const transitions = this.extractTransitions(startId, pathEdges);

    return {
      nodeIds,
      segments,
      distanceM: Math.round(distanceM),
      durationMin: Math.max(1, Math.round(totalSeconds / 60)),
      weightedCost: Math.round(weightedCost * 100) / 100,
      cover: {
        indoorM: Math.round(byCover.indoor),
        coveredM: Math.round(byCover.covered),
        buildingShadedM: Math.round(buildingShadedM),
        exposedM: Math.round(byCover.exposed),
        shelteredPct,
        totalShadePct,
        indoorPct,
      },
      transitions,
    };
  }

  private formatNodeTitle(node: ParsedNode, fallback: string): string {
    const lvl = formatLevel(node.level);
    const base = node.label?.trim();
    if (!base) return fallback;
    if (base.endsWith(`(${lvl})`)) return base;
    return `${base} (${lvl})`;
  }

  private extractTransitions(
    startId: number,
    pathEdges: ParsedEdge[],
  ): RouteTransitionHint[] {
    const startNode = this.nodes[startId];
    const hints: RouteTransitionHint[] = [
      {
        nodeId: startNode.id,
        level: startNode.level,
        mode: 'walk',
        text: this.formatNodeTitle(startNode, `Start (${formatLevel(startNode.level)})`),
      },
    ];

    let prevCover = pathEdges[0]?.type;

    for (const edge of pathEdges) {
      const uNode = this.nodes[edge.u];
      const vNode = this.nodes[edge.v];
      const levelChanged = edge.mode !== 'walk' || uNode.level !== vNode.level;
      const enteredIndoor = edge.type === 'indoor' && prevCover !== 'indoor';

      if (levelChanged) {
        const targetLvl =
          vNode.level === 0 ? 'Ground' : formatLevel(vNode.level);
        const targetLabel = vNode.label
          ? this.formatNodeTitle(vNode, targetLvl)
          : targetLvl;

        let prefix: string;
        if (edge.mode === 'escalator') prefix = 'Escalator →';
        else if (edge.mode === 'lift') prefix = 'Lift →';
        else if (edge.mode === 'stairs') prefix = 'Stairs →';
        else if (vNode.level > uNode.level) prefix = 'Up to';
        else if (vNode.level < uNode.level) prefix = 'Down to';
        else prefix = 'To';

        const text = `${prefix} ${targetLabel}`;
        if (hints[hints.length - 1]?.text !== text) {
          hints.push({
            nodeId: vNode.id,
            level: vNode.level,
            mode: edge.mode,
            text,
          });
        }
      } else if (enteredIndoor) {
        const text = vNode.label
          ? `AC · ${this.formatNodeTitle(vNode, 'Indoor')}`
          : `Enter AC (${formatLevel(vNode.level)})`;
        if (hints[hints.length - 1]?.text !== text) {
          hints.push({
            nodeId: vNode.id,
            level: vNode.level,
            mode: 'walk',
            text,
          });
        }
      }
      prevCover = edge.type;
    }

    const lastNode = this.nodes[pathEdges[pathEdges.length - 1].v];
    if (hints[hints.length - 1].nodeId !== lastNode.id) {
      hints.push({
        nodeId: lastNode.id,
        level: lastNode.level,
        mode: 'walk',
        text: this.formatNodeTitle(
          lastNode,
          `Arrive (${formatLevel(lastNode.level)})`,
        ),
      });
    }

    return hints.length > 6
      ? [hints[0], ...hints.slice(1, 5), hints[hints.length - 1]]
      : hints;
  }
}
