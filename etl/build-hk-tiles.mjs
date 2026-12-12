#!/usr/bin/env node
/**
 * Territory-Wide Hong Kong Tiled 3D ETL Pipeline
 *
 * Reads `etl/cache/hong-kong-latest.osm.pbf` (Geofabrik HK extract),
 * extracts all 3D walkable pedestrian ways + 3D building footprints across
 * 100% of Hong Kong (HK Island, Kowloon, New Territories, Lantau, islands),
 * prunes one-way dead-end sinks via Kosaraju SCC (keeping all components >= 15 nodes),
 * slices into ~1.55km x 1.33km spatial tiles with global node IDs for seamless
 * cross-tile stitching, and outputs `public/data/tiles/{tx}_{ty}.json` + `manifest.json`.
 */

import { createReadStream, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import parseOSM from 'osm-pbf-parser';
import through2 from 'through2';

const PBF_PATH = resolve(process.cwd(), 'etl/cache/hong-kong-latest.osm.pbf');
const OUT_DIR = resolve(process.cwd(), 'public/data/tiles');

// Hong Kong territory bounds & spatial tile grid (~1.55 km x 1.33 km per tile)
const HK_BBOX = [113.80, 22.12, 114.48, 22.59];
const GRID_ORIGIN_LON = 113.80;
const GRID_ORIGIN_LAT = 22.12;
const TILE_LON = 0.015;
const TILE_LAT = 0.012;

const EARTH_RADIUS_M = 6_371_000;

function haversineMeters(lon1, lat1, lon2, lat2) {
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

function roundCoord(val) {
  return Math.round(val * 1_000_000) / 1_000_000;
}

function tileCoords(lon, lat) {
  return [
    Math.floor((lon - GRID_ORIGIN_LON) / TILE_LON),
    Math.floor((lat - GRID_ORIGIN_LAT) / TILE_LAT),
  ];
}

function parseLevel(tags = {}) {
  const raw = tags.level ?? tags.layer;
  if (raw !== undefined) {
    const first = String(raw).split(';')[0].trim();
    const num = Number(first);
    if (!Number.isNaN(num)) return Math.round(num);
  }
  if (tags.tunnel === 'yes' || tags.location === 'underground') return -1;
  if (tags.bridge === 'yes') return 1;
  return 0;
}

function classifyCover(tags = {}) {
  if (
    tags.indoor === 'yes' ||
    tags.highway === 'corridor' ||
    tags.air_conditioning === 'yes' ||
    tags.tunnel === 'building_passage'
  ) {
    return 0; // indoor
  }
  if (
    tags.covered === 'yes' ||
    tags.covered === 'arcade' ||
    tags.covered === 'colonnade' ||
    tags.tunnel === 'yes' ||
    tags.tunnel === 'passage' ||
    tags.shelter === 'yes' ||
    tags.roof === 'yes'
  ) {
    return 1; // covered
  }
  return 2; // exposed
}

function classifyMode(tags = {}) {
  if (tags.conveying && tags.conveying !== 'no') return 2; // escalator
  if (tags.highway === 'elevator') return 3; // lift
  if (tags.highway === 'steps') return 1; // stairs
  return 0; // walk
}

function parseOpeningHours(raw) {
  if (!raw || raw === '24/7') return null;
  const match = String(raw).match(/(\d{2}):(\d{2})\s*-\s*(\d{2}):(\d{2})/);
  if (!match) return null;
  return `${match[1]}${match[2]}-${match[3]}${match[4]}`;
}

const PEDESTRIAN_HIGHWAYS = new Set([
  'footway',
  'pedestrian',
  'steps',
  'corridor',
  'path',
  'living_street',
  'elevator',
  'residential',
  'service',
]);

function isWalkableWay(tags = {}) {
  if (!tags.highway || !PEDESTRIAN_HIGHWAYS.has(tags.highway)) return false;
  if (tags.access === 'private' || tags.access === 'no') return false;
  if (tags.foot === 'no' || tags.foot === 'private') return false;
  if (tags.fee === 'yes') return false;
  if (tags.service === 'parking_aisle' || tags.service === 'driveway') {
    return false;
  }
  return true;
}

function streamPbf(onItems) {
  return new Promise((resolvePromise, reject) => {
    const parser = parseOSM();
    createReadStream(PBF_PATH)
      .pipe(parser)
      .pipe(
        through2.obj((items, _enc, next) => {
          onItems(items);
          next();
        }),
      )
      .on('finish', resolvePromise)
      .on('error', reject);
  });
}

async function main() {
  if (!existsSync(PBF_PATH)) {
    throw new Error(`Missing PBF file at ${PBF_PATH}`);
  }

  const t0 = Date.now();
  console.log('Pass 1: Scanning ways & subway entrances from HK PBF...');

  const walkableWays = [];
  const buildingWays = [];
  const neededNodeIds = new Set();
  const subwayLabels = new Map();

  await streamPbf((items) => {
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.type === 'node') {
        if (item.tags?.railway === 'subway_entrance') {
          const label =
            item.tags['name:en'] ||
            item.tags.name ||
            (item.tags.ref ? `MTR Exit ${item.tags.ref}` : 'MTR Exit');
          subwayLabels.set(item.id, label);
          neededNodeIds.add(item.id);
        }
      } else if (item.type === 'way' && item.refs && item.refs.length >= 2) {
        const tags = item.tags || {};
        if (isWalkableWay(tags)) {
          walkableWays.push({ refs: item.refs, tags });
          for (let k = 0; k < item.refs.length; k++) neededNodeIds.add(item.refs[k]);
        }
        if (tags.building && tags.building !== 'no' && item.refs.length >= 4) {
          buildingWays.push({ refs: item.refs, tags });
          for (let k = 0; k < item.refs.length; k++) neededNodeIds.add(item.refs[k]);
        }
      }
    }
  });

  console.log(
    `Pass 1 done in ${((Date.now() - t0) / 1000).toFixed(1)}s: ${walkableWays.length} walkable ways, ${buildingWays.length} buildings, ${neededNodeIds.size} referenced nodes.`,
  );

  console.log('Pass 2: Loading coordinates for referenced nodes...');
  const nodeLon = new Map();
  const nodeLat = new Map();

  await streamPbf((items) => {
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.type === 'node' && neededNodeIds.has(item.id)) {
        if (
          item.lon >= HK_BBOX[0] &&
          item.lon <= HK_BBOX[2] &&
          item.lat >= HK_BBOX[1] &&
          item.lat <= HK_BBOX[3]
        ) {
          nodeLon.set(item.id, item.lon);
          nodeLat.set(item.id, item.lat);
        }
      }
    }
  });
  neededNodeIds.clear();

  console.log(`Pass 2 done: ${nodeLon.size} nodes inside HK bounds.`);

  // Build junction counts, level votes, and ground-snap flags
  const nodeWayCount = new Map();
  const nodeLevel = new Map();
  const nodeExposedGround = new Set();
  const nodeLabels = new Map(subwayLabels);

  for (const way of walkableWays) {
    const { refs, tags } = way;
    const level = parseLevel(tags);
    const cover = classifyCover(tags);
    const wayName = tags['name:en'] || tags.name;

    for (let i = 0; i < refs.length; i++) {
      const nid = refs[i];
      if (!nodeLon.has(nid)) continue;
      const inc = i === 0 || i === refs.length - 1 ? 2 : 1;
      nodeWayCount.set(nid, (nodeWayCount.get(nid) || 0) + inc);

      // Prefer level 0 if any connected way is ground
      const prevLvl = nodeLevel.get(nid);
      if (prevLvl === undefined || level === 0) {
        nodeLevel.set(nid, level);
      }

      if (cover === 2 && level === 0) nodeExposedGround.add(nid);
      if (wayName && !nodeLabels.has(nid) && (i === 0 || i === refs.length - 1)) {
        nodeLabels.set(nid, wayName);
      }
    }
  }

  // Contract degree-2 shape nodes into curved edge geometries
  const rawEdges = [];
  for (const way of walkableWays) {
    const { tags } = way;
    const refs = way.refs.filter((id) => nodeLon.has(id));
    if (refs.length < 2) continue;

    const typeIdx = classifyCover(tags);
    const modeIdx = classifyMode(tags);
    const open = parseOpeningHours(tags.opening_hours);

    const forwardOnly =
      tags.conveying === 'forward' ||
      tags.oneway === 'yes' ||
      tags['oneway:foot'] === 'yes';
    const backwardOnly =
      tags.conveying === 'backward' ||
      tags.oneway === '-1' ||
      tags['oneway:foot'] === '-1';

    let segStart = 0;
    for (let i = 1; i < refs.length; i++) {
      const isLast = i === refs.length - 1;
      const isJunction =
        isLast ||
        (nodeWayCount.get(refs[i]) || 0) > 2 ||
        subwayLabels.has(refs[i]);
      if (!isJunction) continue;

      const uOsm = refs[segStart];
      const vOsm = refs[i];
      if (uOsm !== vOsm) {
        let dist = 0;
        const midCoords = [];
        for (let k = segStart; k < i; k++) {
          const lon1 = nodeLon.get(refs[k]);
          const lat1 = nodeLat.get(refs[k]);
          const lon2 = nodeLon.get(refs[k + 1]);
          const lat2 = nodeLat.get(refs[k + 1]);
          dist += haversineMeters(lon1, lat1, lon2, lat2);
          if (k > segStart) {
            midCoords.push([roundCoord(lon1), roundCoord(lat1)]);
          }
        }
        const len = Math.max(1, Math.ceil(dist));

        if (!backwardOnly) {
          rawEdges.push({ uOsm, vOsm, len, typeIdx, modeIdx, open, coords: midCoords });
        }
        if (!forwardOnly) {
          rawEdges.push({
            uOsm: vOsm,
            vOsm: uOsm,
            len,
            typeIdx,
            modeIdx,
            open,
            coords: midCoords.length > 0 ? [...midCoords].reverse() : [],
          });
        }
      }
      segStart = i;
    }
  }

  console.log(`Contracted into ${rawEdges.length} directed edges. Running Kosaraju SCC...`);

  // Kosaraju SCC: keep all strongly connected components with >= 15 nodes
  // (preserves HK Island, Kowloon+NT, Lantau, Cheung Chau, Lamma, etc., while pruning sinks)
  const fwdAdj = new Map();
  const revAdj = new Map();
  const allOsmIds = new Set();
  for (const e of rawEdges) {
    allOsmIds.add(e.uOsm);
    allOsmIds.add(e.vOsm);
    if (!fwdAdj.has(e.uOsm)) fwdAdj.set(e.uOsm, []);
    if (!revAdj.has(e.vOsm)) revAdj.set(e.vOsm, []);
    fwdAdj.get(e.uOsm).push(e.vOsm);
    revAdj.get(e.vOsm).push(e.uOsm);
  }

  const visited1 = new Set();
  const finishOrder = [];
  for (const startId of allOsmIds) {
    if (visited1.has(startId)) continue;
    const stack = [[startId, 0]];
    visited1.add(startId);
    while (stack.length > 0) {
      const top = stack[stack.length - 1];
      const neighbors = fwdAdj.get(top[0]) || [];
      if (top[1] < neighbors.length) {
        const nxt = neighbors[top[1]++];
        if (!visited1.has(nxt)) {
          visited1.add(nxt);
          stack.push([nxt, 0]);
        }
      } else {
        stack.pop();
        finishOrder.push(top[0]);
      }
    }
  }

  const visited2 = new Set();
  const keptNodes = new Set();
  let sccCount = 0;
  for (let i = finishOrder.length - 1; i >= 0; i--) {
    const startId = finishOrder[i];
    if (visited2.has(startId)) continue;
    const comp = [];
    const stack = [startId];
    visited2.add(startId);
    while (stack.length > 0) {
      const curr = stack.pop();
      comp.push(curr);
      for (const nxt of revAdj.get(curr) || []) {
        if (!visited2.has(nxt)) {
          visited2.add(nxt);
          stack.push(nxt);
        }
      }
    }
    if (comp.length >= 15) {
      sccCount++;
      for (const id of comp) keptNodes.add(id);
    }
  }

  // Assign global integer IDs (gid)
  const osmToGid = new Map();
  const globalNodes = []; // [gid, lon, lat, level, snap, label?]
  for (const osmId of keptNodes) {
    const gid = globalNodes.length;
    osmToGid.set(osmId, gid);
    const lon = roundCoord(nodeLon.get(osmId));
    const lat = roundCoord(nodeLat.get(osmId));
    const level = nodeLevel.get(osmId) ?? 0;
    const snap =
      level === 0 && (nodeExposedGround.has(osmId) || subwayLabels.has(osmId))
        ? 1
        : 0;
    const label = nodeLabels.get(osmId);
    const tuple = [gid, lon, lat, level, snap];
    if (label) tuple.push(label);
    globalNodes.push(tuple);
  }

  // Bucket nodes, edges, and buildings into spatial tiles
  const tiles = new Map(); // key -> { tx, ty, nodeGids: Set, edges: [], buildings: [] }
  const getTile = (tx, ty) => {
    const key = `${tx}_${ty}`;
    let t = tiles.get(key);
    if (!t) {
      t = { tx, ty, nodeGids: new Set(), edges: [], buildings: [] };
      tiles.set(key, t);
    }
    return t;
  };

  let totalEdges = 0;
  for (const e of rawEdges) {
    const uGid = osmToGid.get(e.uOsm);
    const vGid = osmToGid.get(e.vOsm);
    if (uGid === undefined || vGid === undefined) continue;

    const uNode = globalNodes[uGid];
    const vNode = globalNodes[vGid];
    const straightLine = haversineMeters(uNode[1], uNode[2], vNode[1], vNode[2]);
    const safeLen = Math.max(e.len, Math.ceil(straightLine));

    const [tx, ty] = tileCoords(uNode[1], uNode[2]);
    const tile = getTile(tx, ty);
    tile.nodeGids.add(uGid);
    tile.nodeGids.add(vGid);

    const tuple = [uGid, vGid, safeLen, e.typeIdx, e.modeIdx, e.open];
    if (e.coords.length > 0) tuple.push(e.coords);
    tile.edges.push(tuple);
    totalEdges++;
  }

  // Bucket 3D buildings into tiles
  let totalBuildings = 0;
  for (const bw of buildingWays) {
    const refs = bw.refs.filter((id) => nodeLon.has(id));
    if (refs.length < 4) continue;

    let sumLon = 0;
    let sumLat = 0;
    const ring = refs.map((id) => {
      const lon = roundCoord(nodeLon.get(id));
      const lat = roundCoord(nodeLat.get(id));
      sumLon += lon;
      sumLat += lat;
      return [lon, lat];
    });
    const first = ring[0];
    const last = ring[ring.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) {
      ring.push([first[0], first[1]]);
    }

    const tags = bw.tags;
    let heightM = 28;
    if (tags.height) {
      const parsed = parseFloat(String(tags.height).replace(/[^\d.]/g, ''));
      if (!Number.isNaN(parsed) && parsed > 2) heightM = Math.round(parsed);
    } else if (tags['building:levels']) {
      const lvls = parseFloat(String(tags['building:levels']));
      if (!Number.isNaN(lvls) && lvls > 0) heightM = Math.round(lvls * 3.5);
    } else if (tags.building === 'commercial' || tags.building === 'office') {
      heightM = 85;
    } else if (tags.building === 'apartments' || tags.building === 'residential') {
      heightM = 70;
    } else if (tags.building === 'roof' || tags.building === 'shed') {
      heightM = 6;
    }

    const [tx, ty] = tileCoords(sumLon / refs.length, sumLat / refs.length);
    const tile = getTile(tx, ty);
    tile.buildings.push([heightM, ring]);
    totalBuildings++;
  }

  // Write clean tiles directory
  rmSync(OUT_DIR, { recursive: true, force: true });
  mkdirSync(OUT_DIR, { recursive: true });

  const tileKeys = [];
  let totalBytes = 0;
  let maxTileBytes = 0;

  for (const [key, tile] of tiles.entries()) {
    if (tile.edges.length === 0 && tile.buildings.length === 0) continue;
    tileKeys.push(key);

    const tileNodes = Array.from(tile.nodeGids).map((gid) => globalNodes[gid]);
    const payload = JSON.stringify({
      tx: tile.tx,
      ty: tile.ty,
      nodes: tileNodes,
      edges: tile.edges,
      buildings: tile.buildings,
    });
    totalBytes += payload.length;
    if (payload.length > maxTileBytes) maxTileBytes = payload.length;
    writeFileSync(resolve(OUT_DIR, `${key}.json`), payload);
  }

  tileKeys.sort();
  const manifest = {
    version: 1,
    updated: new Date().toISOString().slice(0, 10),
    bbox: HK_BBOX,
    grid: {
      originLon: GRID_ORIGIN_LON,
      originLat: GRID_ORIGIN_LAT,
      stepLon: TILE_LON,
      stepLat: TILE_LAT,
    },
    types: ['indoor', 'covered', 'exposed'],
    modes: ['walk', 'stairs', 'escalator', 'lift'],
    stats: {
      tiles: tileKeys.length,
      nodes: globalNodes.length,
      edges: totalEdges,
      buildings: totalBuildings,
      sccs: sccCount,
    },
    tiles: tileKeys,
  };

  writeFileSync(resolve(OUT_DIR, 'manifest.json'), JSON.stringify(manifest));

  console.log(`\nTerritory-Wide Hong Kong Tiled Graph built in ${((Date.now() - t0) / 1000).toFixed(1)}s!`);
  console.log(`- Tiles:      ${tileKeys.length} non-empty tiles (avg ${(totalBytes / tileKeys.length / 1024).toFixed(1)} KB, max ${(maxTileBytes / 1024).toFixed(1)} KB)`);
  console.log(`- Total Size: ${(totalBytes / 1024 / 1024).toFixed(2)} MB across all HK`);
  console.log(`- Nodes:      ${globalNodes.length.toLocaleString()} (across ${sccCount} islands/regions)`);
  console.log(`- Edges:      ${totalEdges.toLocaleString()}`);
  console.log(`- Buildings:  ${totalBuildings.toLocaleString()} 3D footprints`);
}

main().catch((err) => {
  console.error('HK Tiled ETL failed:', err);
  process.exit(1);
});
