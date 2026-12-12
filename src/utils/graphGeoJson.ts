import type {
  CoverType,
  ParsedEdge,
  ParsedNode,
  RoutingGraph,
} from '../types/graph';

export interface ParsedGraphData {
  meta: RoutingGraph['meta'];
  nodes: ParsedNode[];
  edges: ParsedEdge[];
  levels: number[];
  stats: {
    nodeCount: number;
    edgeCount: number;
    groundSnapCount: number;
    byCover: Record<CoverType, number>;
  };
}

export function parseRoutingGraph(raw: RoutingGraph): ParsedGraphData {
  const nodes: ParsedNode[] = raw.nodes.map((tuple, id) => ({
    id,
    lon: tuple[0],
    lat: tuple[1],
    level: tuple[2],
    snap: tuple[3] === 1,
    label: tuple[4],
  }));

  const byCover: Record<CoverType, number> = {
    indoor: 0,
    covered: 0,
    exposed: 0,
  };

  const edges: ParsedEdge[] = raw.edges.map((tuple, id) => {
    const [u, v, len, typeIdx, modeIdx, open, midCoords] = tuple;
    const type = raw.meta.types[typeIdx];
    const mode = raw.meta.modes[modeIdx];
    byCover[type] += 1;

    const uNode = nodes[u];
    const vNode = nodes[v];
    const coordinates: [number, number][] = [
      [uNode.lon, uNode.lat],
      ...(midCoords ?? []),
      [vNode.lon, vNode.lat],
    ];

    return {
      id,
      u,
      v,
      len,
      type,
      mode,
      open,
      coordinates,
    };
  });

  const levels = Array.from(new Set(nodes.map((n) => n.level))).sort(
    (a, b) => b - a,
  );

  return {
    meta: raw.meta,
    nodes,
    edges,
    levels,
    stats: {
      nodeCount: nodes.length,
      edgeCount: edges.length,
      groundSnapCount: nodes.filter((n) => n.snap).length,
      byCover,
    },
  };
}

export function buildNodesGeoJson(
  nodes: ParsedNode[],
  levelFilter: number | 'all',
): GeoJSON.FeatureCollection<GeoJSON.Point> {
  return {
    type: 'FeatureCollection',
    features: nodes
      .filter((n) => levelFilter === 'all' || n.level === levelFilter)
      .map((n) => ({
        type: 'Feature',
        id: n.id,
        geometry: {
          type: 'Point',
          coordinates: [n.lon, n.lat],
        },
        properties: {
          id: n.id,
          level: n.level,
          snap: n.snap,
          label: n.label ?? `Node #${n.id}`,
        },
      })),
  };
}

export function buildEdgesGeoJson(
  edges: ParsedEdge[],
  nodes: ParsedNode[],
  levelFilter: number | 'all',
  visibleCovers: Record<CoverType, boolean>,
): GeoJSON.FeatureCollection<GeoJSON.LineString> {
  return {
    type: 'FeatureCollection',
    features: edges
      .filter((e) => {
        if (!visibleCovers[e.type]) return false;
        if (levelFilter === 'all') return true;
        return (
          nodes[e.u].level === levelFilter || nodes[e.v].level === levelFilter
        );
      })
      .map((e) => ({
        type: 'Feature',
        id: e.id,
        geometry: {
          type: 'LineString',
          coordinates: e.coordinates,
        },
        properties: {
          id: e.id,
          u: e.u,
          v: e.v,
          uLabel: nodes[e.u].label ?? `Node #${e.u}`,
          vLabel: nodes[e.v].label ?? `Node #${e.v}`,
          uLevel: nodes[e.u].level,
          vLevel: nodes[e.v].level,
          len: e.len,
          type: e.type,
          mode: e.mode,
          isVertical: e.mode !== 'walk',
          open: e.open ?? '24/7',
        },
      })),
  };
}

export function formatLevel(level: number): string {
  if (level === 0) return 'G';
  if (level > 0) return `L${level}`;
  return `B${Math.abs(level)}`;
}
