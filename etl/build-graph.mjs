#!/usr/bin/env node
/**
 * Offline ETL Pipeline: Fetch real Taikoo / Quarry Bay 3D pedestrian network
 * from OpenStreetMap Overpass API, preserve 3D topology & curved geometries,
 * classify cover types (indoor / covered / exposed) & vertical modes,
 * contract degree-2 shape nodes, keep the largest connected component,
 * and write compact integer-indexed `public/data/graph.json`.
 */

import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';

// Pilot districts: [minLon, minLat, maxLon, maxLat]
const DISTRICTS = {
  taikoo_quarry_bay: {
    name: 'Taikoo / Quarry Bay (OSM Real)',
    bbox: [114.208, 22.2818, 114.2225, 22.2905],
  },
  central_admiralty: {
    name: 'Central / Admiralty (OSM Real)',
    bbox: [114.154, 22.2765, 114.1695, 22.2865],
  },
  causeway_bay_wanchai: {
    name: 'Causeway Bay / Wan Chai (OSM Real)',
    bbox: [114.1715, 22.2755, 114.1885, 22.2845],
  },
  tsim_sha_tsui: {
    name: 'Tsim Sha Tsui (OSM Real)',
    bbox: [114.1655, 22.293, 114.1785, 22.3025],
  },
};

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

/**
 * 0 = indoor (AC malls, corridors, indoor walkways)
 * 1 = covered (sheltered footbridges, arcades, tunnels)
 * 2 = exposed (open-air streets/footways)
 */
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

/**
 * 0 = walk, 1 = stairs, 2 = escalator, 3 = lift
 */
function classifyMode(tags = {}) {
  if (
    tags.conveying &&
    tags.conveying !== 'no'
  ) {
    return 2; // escalator
  }
  if (tags.highway === 'elevator') {
    return 3; // lift
  }
  if (tags.highway === 'steps') {
    return 1; // stairs
  }
  return 0; // walk
}

function parseOpeningHours(raw) {
  if (!raw || raw === '24/7') return null;
  const match = String(raw).match(/(\d{2}):(\d{2})\s*-\s*(\d{2}):(\d{2})/);
  if (!match) return null;
  return `${match[1]}${match[2]}-${match[3]}${match[4]}`;
}

function isWalkableWay(tags = {}) {
  if (!tags.highway) return false;
  if (tags.access === 'private' || tags.access === 'no') return false;
  if (tags.foot === 'no' || tags.foot === 'private') return false;
  if (tags.fee === 'yes') return false;
  if (tags.service === 'parking_aisle' || tags.service === 'driveway') {
    return false;
  }
  // Exclude highways/motorways/trunks/primary motor carriageways without foot=yes
  const pedestrianHighways = new Set([
    'footway',
    'pedestrian',
    'steps',
    'corridor',
    'path',
    'living_street',
    'elevator',
  ]);
  if (pedestrianHighways.has(tags.highway)) return true;

  // Include quiet streets if not explicitly forbidding pedestrians
  if (tags.highway === 'residential' || tags.highway === 'service') {
    return true;
  }
  return false;
}

async function fetchOsmData(bbox) {
  const [minLon, minLat, maxLon, maxLat] = bbox;
  const osmMapUrl = `https://api.openstreetmap.org/api/0.6/map.json?bbox=${minLon},${minLat},${maxLon},${maxLat}`;
  console.log(`\nFetching OSM map data from ${osmMapUrl}...`);
  const res = await fetch(osmMapUrl, {
    headers: {
      'User-Agent': 'ShadeWalkHK-ETL/0.1 (local-dev)',
      Accept: 'application/json',
    },
  });
  if (!res.ok) {
    throw new Error(`OSM API HTTP ${res.status} ${res.statusText}`);
  }
  const data = await res.json();
  if (!Array.isArray(data?.elements) || data.elements.length === 0) {
    throw new Error('OSM API returned no elements');
  }
  return data;
}

async function buildDistrict(regionId, config) {
  const osm = await fetchOsmData(config.bbox);

  const osmNodes = new Map();
  const subwayLabels = new Map();
  const osmWays = [];
  const buildingWays = [];

  for (const el of osm.elements) {
    if (el.type === 'node') {
      osmNodes.set(el.id, { lon: el.lon, lat: el.lat, tags: el.tags || {} });
      if (el.tags?.railway === 'subway_entrance') {
        const label =
          el.tags['name:en'] ||
          el.tags.name ||
          (el.tags.ref ? `MTR Exit ${el.tags.ref}` : 'MTR Exit');
        subwayLabels.set(el.id, label);
      }
    } else if (el.type === 'way') {
      if (isWalkableWay(el.tags)) {
        osmWays.push(el);
      }
      if (el.tags?.building && el.tags.building !== 'no') {
        buildingWays.push(el);
      }
    }
  }

  console.log(
    `Fetched ${osmWays.length} walkable ways and ${osmNodes.size} raw OSM nodes.`,
  );

  // Track node usage count (way-endpoint or shared across multiple ways -> junction)
  const nodeWayCount = new Map();
  const nodeLevelVotes = new Map();
  const nodeExposedTouch = new Set();
  const nodeLabels = new Map(subwayLabels);

  for (const way of osmWays) {
    const tags = way.tags || {};
    const level = parseLevel(tags);
    const cover = classifyCover(tags);
    const wayName = tags['name:en'] || tags.name;
    const refs = way.nodes || [];

    for (let i = 0; i < refs.length; i++) {
      const nid = refs[i];
      if (!osmNodes.has(nid)) continue;
      // Endpoints and interior nodes increment occurrence count
      const inc = i === 0 || i === refs.length - 1 ? 2 : 1;
      nodeWayCount.set(nid, (nodeWayCount.get(nid) || 0) + inc);

      if (!nodeLevelVotes.has(nid)) nodeLevelVotes.set(nid, []);
      nodeLevelVotes.get(nid).push(level);

      if (cover === 2 && level === 0) {
        nodeExposedTouch.add(nid);
      }
      if (wayName && !nodeLabels.has(nid) && (i === 0 || i === refs.length - 1)) {
        nodeLabels.set(nid, wayName);
      }
    }
  }

  // Build contracted edges by splitting each way at junction nodes (nodeWayCount > 2 or subway exits)
  // Using a map from OSM node ID -> compact index
  const rawEdges = []; // { uOsm, vOsm, len, typeIdx, modeIdx, open, coords }

  for (const way of osmWays) {
    const tags = way.tags || {};
    const refs = (way.nodes || []).filter((nid) => osmNodes.has(nid));
    if (refs.length < 2) continue;

    const typeIdx = classifyCover(tags);
    const modeIdx = classifyMode(tags);
    const open = parseOpeningHours(tags.opening_hours);

    // Directionality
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
        const pts = refs.slice(segStart, i + 1).map((id) => osmNodes.get(id));
        let dist = 0;
        for (let k = 0; k < pts.length - 1; k++) {
          dist += haversineMeters(
            pts[k].lon,
            pts[k].lat,
            pts[k + 1].lon,
            pts[k + 1].lat,
          );
        }
        const midCoords = pts
          .slice(1, -1)
          .map((p) => [roundCoord(p.lon), roundCoord(p.lat)]);
        const len = Math.max(1, Math.ceil(dist));

        if (!backwardOnly) {
          rawEdges.push({
            uOsm,
            vOsm,
            len,
            typeIdx,
            modeIdx,
            open,
            coords: midCoords,
          });
        }
        if (!forwardOnly) {
          rawEdges.push({
            uOsm: vOsm,
            vOsm: uOsm,
            len,
            typeIdx,
            modeIdx,
            open,
            coords: [...midCoords].reverse(),
          });
        }
      }
      segStart = i;
    }
  }

  // Find largest STRONGLY connected component (Kosaraju's algorithm) so every node
  // is guaranteed mutually reachable (eliminates one-way dead-end sinks/sources)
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

  // Pass 1: iterative DFS finish order on forward graph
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

  // Pass 2: iterative DFS on reversed graph in reverse finish order
  const visited2 = new Set();
  let largestComp = new Set();
  for (let i = finishOrder.length - 1; i >= 0; i--) {
    const startId = finishOrder[i];
    if (visited2.has(startId)) continue;
    const comp = new Set();
    const stack = [startId];
    visited2.add(startId);
    while (stack.length > 0) {
      const curr = stack.pop();
      comp.add(curr);
      for (const nxt of revAdj.get(curr) || []) {
        if (!visited2.has(nxt)) {
          visited2.add(nxt);
          stack.push(nxt);
        }
      }
    }
    if (comp.size > largestComp.size) {
      largestComp = comp;
    }
  }

  // Assign compact integer indices to nodes in largest connected component
  const osmToIdx = new Map();
  const finalNodes = [];

  for (const osmId of largestComp) {
    const idx = finalNodes.length;
    osmToIdx.set(osmId, idx);
    const n = osmNodes.get(osmId);
    const votes = nodeLevelVotes.get(osmId) || [0];
    // Prefer level 0 if any connected way is ground, else first vote
    const level = votes.includes(0) ? 0 : votes[0];
    const snap = level === 0 && (nodeExposedTouch.has(osmId) || subwayLabels.has(osmId)) ? 1 : 0;
    const label = nodeLabels.get(osmId);

    const tuple = [roundCoord(n.lon), roundCoord(n.lat), level, snap];
    if (label) tuple.push(label);
    finalNodes.push(tuple);
  }

  const finalEdges = [];
  const coverCounts = [0, 0, 0];
  const modeCounts = [0, 0, 0, 0];

  for (const e of rawEdges) {
    const u = osmToIdx.get(e.uOsm);
    const v = osmToIdx.get(e.vOsm);
    if (u === undefined || v === undefined) continue;

    // Guarantee strict A* heuristic admissibility against rounded node coords
    const uNode = finalNodes[u];
    const vNode = finalNodes[v];
    const straightLine = haversineMeters(uNode[0], uNode[1], vNode[0], vNode[1]);
    const safeLen = Math.max(e.len, Math.ceil(straightLine));

    coverCounts[e.typeIdx] += 1;
    modeCounts[e.modeIdx] += 1;

    const tuple = [u, v, safeLen, e.typeIdx, e.modeIdx, e.open];
    if (e.coords.length > 0) tuple.push(e.coords);
    finalEdges.push(tuple);
  }

  const graph = {
    meta: {
      region: regionId,
      name: config.name,
      bbox: config.bbox,
      updated: new Date().toISOString().slice(0, 10),
      types: ['indoor', 'covered', 'exposed'],
      modes: ['walk', 'stairs', 'escalator', 'lift'],
    },
    nodes: finalNodes,
    edges: finalEdges,
  };

  const districtDir = resolve(process.cwd(), `public/data/${regionId}`);
  mkdirSync(districtDir, { recursive: true });
  const outPath = resolve(districtDir, 'graph.json');
  const jsonStr = JSON.stringify(graph);
  writeFileSync(outPath, jsonStr);

  // Keep legacy root copies for taikoo_quarry_bay so existing paths/tests stay compatible
  if (regionId === 'taikoo_quarry_bay') {
    writeFileSync(resolve(process.cwd(), 'public/data/graph.json'), jsonStr);
  }

  // Extract 3D building footprints + heights for Phase 2 shadow raycasting & 3D rendering
  const buildings = [];
  for (const bw of buildingWays) {
    const refs = (bw.nodes || []).filter((id) => osmNodes.has(id));
    if (refs.length < 4) continue;
    const ring = refs.map((id) => {
      const n = osmNodes.get(id);
      return [roundCoord(n.lon), roundCoord(n.lat)];
    });
    const first = ring[0];
    const last = ring[ring.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) {
      ring.push([first[0], first[1]]);
    }

    const tags = bw.tags || {};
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

    buildings.push([heightM, ring]);
  }

  const buildingsPath = resolve(districtDir, 'buildings.json');
  const buildingsStr = JSON.stringify({
    meta: { region: regionId, count: buildings.length },
    buildings,
  });
  writeFileSync(buildingsPath, buildingsStr);

  if (regionId === 'taikoo_quarry_bay') {
    writeFileSync(resolve(process.cwd(), 'public/data/buildings.json'), buildingsStr);
  }

  console.log(`\nGenerated ${config.name}:`);
  console.log(`- Graph:     ${outPath} (${(jsonStr.length / 1024).toFixed(1)} KB)`);
  console.log(`- Buildings: ${buildingsPath} (${buildings.length} footprints, ${(buildingsStr.length / 1024).toFixed(1)} KB)`);
  console.log(`- Nodes:     ${finalNodes.length} (${finalNodes.filter((n) => n[3] === 1).length} ground-snappable)`);
  console.log(`- Edges:     ${finalEdges.length}`);
  console.log(`- Cover:     indoor=${coverCounts[0]}, covered=${coverCounts[1]}, exposed=${coverCounts[2]}`);
  console.log(`- Modes:     walk=${modeCounts[0]}, stairs=${modeCounts[1]}, escalator=${modeCounts[2]}, lift=${modeCounts[3]}`);
}

async function main() {
  const requested = process.argv[2];
  const entries = requested
    ? [[requested, DISTRICTS[requested]]]
    : Object.entries(DISTRICTS);

  for (const [id, cfg] of entries) {
    if (!cfg) {
      throw new Error(`Unknown district "${id}". Available: ${Object.keys(DISTRICTS).join(', ')}`);
    }
    await buildDistrict(id, cfg);
  }
}

main().catch((err) => {
  console.error('ETL failed:', err);
  process.exit(1);
});
