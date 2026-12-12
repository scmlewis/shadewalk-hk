import type { BuildingDataset } from '../types/buildings';
import type { ParsedEdge } from '../types/graph';

const REF_LON = 114.18;
const REF_LAT = 22.30;
const M_PER_DEG_LAT = 110_740;
const M_PER_DEG_LON = 111_320 * Math.cos((REF_LAT * Math.PI) / 180);
const CELL_SIZE_M = 150;

function toLocalMeters(lon: number, lat: number): [number, number] {
  return [(lon - REF_LON) * M_PER_DEG_LON, (lat - REF_LAT) * M_PER_DEG_LAT];
}

function cellKey(cx: number, cy: number): number {
  return (cx + 10000) * 20001 + (cy + 10000);
}

interface IndexedBuilding {
  id: number;
  heightM: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  /** Flat array of wall segments [x1, y1, x2, y2, ...] in local meters */
  segs: Float64Array;
}

function raySegmentHit(
  px: number,
  py: number,
  dx: number,
  dy: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  maxT: number,
): number {
  const sx = bx - ax;
  const sy = by - ay;
  const denom = dx * sy - dy * sx;
  if (Math.abs(denom) < 1e-9) return -1;

  const qpx = ax - px;
  const qpy = ay - py;
  const t = (qpx * sy - qpy * sx) / denom;
  if (t <= 0.1 || t > maxT) return -1;

  const u = (qpx * dy - qpy * dx) / denom;
  if (u < 0 || u > 1) return -1;
  return t;
}

/**
 * Spatial-grid-accelerated 3D building shadow raycaster for all of Hong Kong.
 * Supports lazy per-edge shadow queries so A* only raycasts edges it actually visits.
 */
export class ShadowEngine {
  private readonly grid = new Map<number, IndexedBuilding[]>();
  private readonly visitedStamp: Uint32Array;
  private stampCounter = 1;

  constructor(dataset: BuildingDataset) {
    let nextId = 0;
    for (const [heightM, ring] of dataset.buildings) {
      if (ring.length < 4 || heightM <= 2) continue;
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;

      const pts: [number, number][] = ring.map(([lon, lat]) => {
        const [x, y] = toLocalMeters(lon, lat);
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
        return [x, y];
      });

      const segCount = pts.length - 1;
      const segs = new Float64Array(segCount * 4);
      for (let i = 0; i < segCount; i++) {
        segs[i * 4] = pts[i][0];
        segs[i * 4 + 1] = pts[i][1];
        segs[i * 4 + 2] = pts[i + 1][0];
        segs[i * 4 + 3] = pts[i + 1][1];
      }

      const b: IndexedBuilding = {
        id: nextId++,
        heightM,
        minX,
        minY,
        maxX,
        maxY,
        segs,
      };

      const minCx = Math.floor(minX / CELL_SIZE_M);
      const maxCx = Math.floor(maxX / CELL_SIZE_M);
      const minCy = Math.floor(minY / CELL_SIZE_M);
      const maxCy = Math.floor(maxY / CELL_SIZE_M);
      for (let cx = minCx; cx <= maxCx; cx++) {
        for (let cy = minCy; cy <= maxCy; cy++) {
          const k = cellKey(cx, cy);
          let bucket = this.grid.get(k);
          if (!bucket) {
            bucket = [];
            this.grid.set(k, bucket);
          }
          bucket.push(b);
        }
      }
    }

    this.visitedStamp = new Uint32Array(nextId);
  }

  /**
   * Returns true if ground point (lon, lat) is shaded by any building for the given solar position.
   */
  isPointInShadow(
    lon: number,
    lat: number,
    altitudeDeg: number,
    azimuthDeg: number,
  ): boolean {
    if (altitudeDeg <= 1) return true;

    const altRad = (altitudeDeg * Math.PI) / 180;
    const azRad = (azimuthDeg * Math.PI) / 180;
    const tanAlt = Math.tan(altRad);
    const dx = Math.sin(azRad);
    const dy = Math.cos(azRad);

    const [px, py] = toLocalMeters(lon, lat);
    const maxRayM = Math.min(240, 260 / tanAlt);

    const rxEnd = px + dx * maxRayM;
    const ryEnd = py + dy * maxRayM;
    const rayMinX = px < rxEnd ? px : rxEnd;
    const rayMaxX = px > rxEnd ? px : rxEnd;
    const rayMinY = py < ryEnd ? py : ryEnd;
    const rayMaxY = py > ryEnd ? py : ryEnd;

    const minCx = Math.floor(rayMinX / CELL_SIZE_M);
    const maxCx = Math.floor(rayMaxX / CELL_SIZE_M);
    const minCy = Math.floor(rayMinY / CELL_SIZE_M);
    const maxCy = Math.floor(rayMaxY / CELL_SIZE_M);

    const stamp = ++this.stampCounter;

    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cy = minCy; cy <= maxCy; cy++) {
        const bucket = this.grid.get(cellKey(cx, cy));
        if (!bucket) continue;

        for (let i = 0; i < bucket.length; i++) {
          const b = bucket[i];
          if (this.visitedStamp[b.id] === stamp) continue;
          this.visitedStamp[b.id] = stamp;

          const maxReach = Math.min(240, b.heightM / tanAlt);
          const bEndX = px + dx * maxReach;
          const bEndY = py + dy * maxReach;
          const bMinX = px < bEndX ? px : bEndX;
          const bMaxX = px > bEndX ? px : bEndX;
          const bMinY = py < bEndY ? py : bEndY;
          const bMaxY = py > bEndY ? py : bEndY;

          if (
            bMaxX < b.minX ||
            bMinX > b.maxX ||
            bMaxY < b.minY ||
            bMinY > b.maxY
          ) {
            continue;
          }

          const segs = b.segs;
          for (let s = 0; s < segs.length; s += 4) {
            const hit = raySegmentHit(
              px,
              py,
              dx,
              dy,
              segs[s],
              segs[s + 1],
              segs[s + 2],
              segs[s + 3],
              maxReach,
            );
            if (hit > 0) return true;
          }
        }
      }
    }
    return false;
  }

  /**
   * Computes shadowFraction in [0, 1] for a single exposed edge (3 sample points).
   */
  computeSingleEdgeShadow(
    edge: ParsedEdge,
    altitudeDeg: number,
    azimuthDeg: number,
  ): number {
    if (edge.type !== 'exposed' || altitudeDeg <= 1) return 1;

    const coords = edge.coordinates;
    const pStart = coords[0];
    const pMid = coords[Math.floor(coords.length / 2)];
    const pEnd = coords[coords.length - 1];

    const q1Lon = (pStart[0] + pMid[0]) * 0.5;
    const q1Lat = (pStart[1] + pMid[1]) * 0.5;
    const q3Lon = (pMid[0] + pEnd[0]) * 0.5;
    const q3Lat = (pMid[1] + pEnd[1]) * 0.5;

    let hits = 0;
    if (this.isPointInShadow(q1Lon, q1Lat, altitudeDeg, azimuthDeg)) hits++;
    if (this.isPointInShadow(pMid[0], pMid[1], altitudeDeg, azimuthDeg)) hits++;
    if (this.isPointInShadow(q3Lon, q3Lat, altitudeDeg, azimuthDeg)) hits++;

    return hits / 3;
  }
}
