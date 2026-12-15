#!/usr/bin/env node
/**
 * Territory-Wide Hong Kong Bilingual POI & MTR Exit Index ETL
 *
 * Extracts named MTR stations, individual MTR exits (with exit letters),
 * shopping malls, ferry piers, parks, universities/hospitals, and major
 * commercial/landmark buildings from `etl/cache/hong-kong-latest.osm.pbf`
 * into a compact `public/data/hk-pois.json` for 0ms offline-capable search
 * and human-readable reverse-naming of dropped pins.
 */

import { createReadStream, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import parseOSM from 'osm-pbf-parser';
import through2 from 'through2';

const PBF_PATH = resolve(process.cwd(), 'etl/cache/hong-kong-latest.osm.pbf');
const OUT_PATH = resolve(process.cwd(), 'public/data/hk-pois.json');

const HK_BBOX = [113.8, 22.12, 114.48, 22.59];
const CATEGORIES = ['mtr', 'mall', 'park', 'pier', 'civic', 'building'];

function roundCoord(v) {
  return Math.round(v * 100_000) / 100_000;
}

function inHk(lon, lat) {
  return (
    lon >= HK_BBOX[0] &&
    lon <= HK_BBOX[2] &&
    lat >= HK_BBOX[1] &&
    lat <= HK_BBOX[3]
  );
}

function classifyPoi(tags = {}) {
  // 0: MTR stations & exits
  if (
    tags.railway === 'subway_entrance' ||
    tags.railway === 'station' ||
    tags.station === 'subway' ||
    tags.public_transport === 'station'
  ) {
    if (tags.railway === 'subway_entrance' || tags.name || tags['name:en'] || tags['name:zh']) {
      return 0; // mtr
    }
  }

  // 1: Malls & department stores
  if (
    tags.shop === 'mall' ||
    tags.shop === 'department_store' ||
    tags.building === 'retail' ||
    tags.building === 'commercial'
  ) {
    if (tags.shop === 'mall' || tags.shop === 'department_store') return 1;
  }

  // 2: Parks, gardens, promenades
  if (
    tags.leisure === 'park' ||
    tags.leisure === 'garden' ||
    tags.tourism === 'attraction' ||
    tags.tourism === 'viewpoint'
  ) {
    return 2;
  }

  // 3: Ferry piers / terminals
  if (
    tags.amenity === 'ferry_terminal' ||
    tags.man_made === 'pier'
  ) {
    return 3;
  }

  // 4: Civic landmarks (universities, hospitals, museums, libraries, town halls)
  if (
    tags.amenity === 'hospital' ||
    tags.amenity === 'university' ||
    tags.amenity === 'library' ||
    tags.amenity === 'theatre' ||
    tags.amenity === 'arts_centre' ||
    tags.amenity === 'townhall' ||
    tags.tourism === 'museum'
  ) {
    return 4;
  }

  // 5: Named major buildings / hotels / plazas
  if (
    (tags.building &&
      tags.building !== 'no' &&
      tags.building !== 'yes' &&
      tags.building !== 'house' &&
      tags.building !== 'shed' &&
      tags.building !== 'roof') ||
    tags.tourism === 'hotel'
  ) {
    return 5;
  }

  // Also include `building=yes` if it has an explicit bilingual name (both name:en and name:zh)
  if (tags.building === 'yes' && tags['name:en'] && (tags['name:zh'] || tags['name:zh-Hant'])) {
    return 5;
  }

  return -1;
}

function extractNames(tags = {}, catIdx) {
  let en = (tags['name:en'] || '').trim();
  let zh = (tags['name:zh-Hant'] || tags['name:zh'] || tags['name:yue'] || '').trim();
  const fallback = (tags.name || '').trim();

  // Handle MTR subway_entrance where ref="E2" and name="太古站 E2" or "Taikoo"
  if (catIdx === 0 && tags.railway === 'subway_entrance') {
    const ref = (tags.ref || '').trim();
    if (!en && fallback && !/[\u4e00-\u9fff]/.test(fallback)) en = fallback;
    if (!zh && fallback && /[\u4e00-\u9fff]/.test(fallback)) zh = fallback;
    if (ref) {
      if (en && !en.toLowerCase().includes(`exit ${ref.toLowerCase()}`)) {
        en = `${en} Exit ${ref}`;
      }
      if (zh && !zh.includes(`${ref}`) && !zh.includes('出口')) {
        zh = `${zh} ${ref} 出口`;
      }
    }
  }

  if (!en && !zh && fallback) {
    if (/[\u4e00-\u9fff]/.test(fallback)) {
      zh = fallback;
    } else {
      en = fallback;
    }
  }

  // Skip unnamed or overly generic labels
  const primary = en || zh;
  if (!primary || primary.length < 2) return null;
  if (/^(block|tower|building)\s*\d+$/i.test(primary)) return null;

  return {
    en: en || zh,
    zh: zh || en,
  };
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
  console.log('Pass 1: Scanning named HK POIs & MTR exits...');

  const nodePois = [];
  const wayPois = [];
  const mtrStations = [];
  const mtrExits = [];
  const neededNodeIds = new Set();

  await streamPbf((items) => {
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.type === 'node' && item.tags) {
        if (!inHk(item.lon, item.lat)) continue;
        const catIdx = classifyPoi(item.tags);
        if (catIdx < 0) continue;

        if (catIdx === 0 && item.tags.railway === 'subway_entrance') {
          const ref = (item.tags.ref || '').trim();
          const en = (item.tags['name:en'] || '').trim();
          const zh = (item.tags['name:zh-Hant'] || item.tags['name:zh'] || item.tags['name:yue'] || '').trim();
          const fallback = (item.tags.name || '').trim();
          if (ref || en || zh || fallback) {
            mtrExits.push({
              lon: item.lon,
              lat: item.lat,
              ref,
              en: en || (!/[\u4e00-\u9fff]/.test(fallback) ? fallback : ''),
              zh: zh || (/[\u4e00-\u9fff]/.test(fallback) ? fallback : ''),
            });
          }
          continue;
        }

        const names = extractNames(item.tags, catIdx);
        if (!names) continue;

        if (
          catIdx === 0 &&
          (item.tags.railway === 'station' || item.tags.station === 'subway')
        ) {
          mtrStations.push({
            lon: item.lon,
            lat: item.lat,
            en: names.en.replace(/\s*MTR\s*/gi, ' ').replace(/\s*Station$/i, '').trim(),
            zh: names.zh.replace(/^港鐵/, '').replace(/站$/, '').trim(),
          });
        }

        nodePois.push({
          catIdx,
          lon: item.lon,
          lat: item.lat,
          en: names.en,
          zh: names.zh,
        });
      } else if (item.type === 'way' && item.tags && item.refs?.length >= 3) {
        const catIdx = classifyPoi(item.tags);
        if (catIdx < 0) continue;
        const names = extractNames(item.tags, catIdx);
        if (!names) continue;
        // Sample first & mid node for fast centroid without storing every vertex
        const sampleRefs = [
          item.refs[0],
          item.refs[Math.floor(item.refs.length / 2)],
        ];
        wayPois.push({ catIdx, sampleRefs, en: names.en, zh: names.zh });
        for (const r of sampleRefs) neededNodeIds.add(r);
      }
    }
  });

  console.log(
    `Pass 1 done: ${nodePois.length} node POIs, ${wayPois.length} way POIs. Resolving way centroids...`,
  );

  const nodeCoords = new Map();
  await streamPbf((items) => {
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.type === 'node' && neededNodeIds.has(item.id)) {
        if (inHk(item.lon, item.lat)) {
          nodeCoords.set(item.id, [item.lon, item.lat]);
        }
      }
    }
  });

  // Enrich MTR subway_entrance nodes with their nearest MTR station name (~450m)
  // so queries like "taikoo exit", "central exit d", or "太古 出口" match accurately.
  for (const ex of mtrExits) {
    let bestStation = null;
    let bestDistSq = 0.0045 * 0.0045; // ~450m in degrees
    for (const st of mtrStations) {
      const dx = ex.lon - st.lon;
      const dy = ex.lat - st.lat;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        bestStation = st;
      }
    }

    const ref = ex.ref;
    let en = '';
    let zh = '';

    if (bestStation) {
      const stEn = bestStation.en;
      const stZh = bestStation.zh;
      const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const cleanExEn = ex.en.replace(new RegExp(`^${esc(stEn)}\\s*`, 'i'), '').trim();
      const cleanExZh = ex.zh.replace(new RegExp(`^${esc(stZh)}站?\\s*`), '').trim();

      if (ref) {
        en = `${stEn} Exit ${ref}`;
        if (cleanExEn && !cleanExEn.toLowerCase().includes(`exit ${ref.toLowerCase()}`) && cleanExEn.toLowerCase() !== ref.toLowerCase()) {
          en += ` (${cleanExEn})`;
        }
        zh = `${stZh}站 ${ref} 出口`;
        if (cleanExZh && !cleanExZh.includes('出口') && cleanExZh !== ref) {
          zh += ` (${cleanExZh})`;
        }
      } else {
        en = cleanExEn ? `${stEn} (${cleanExEn})` : `${stEn} Exit`;
        zh = cleanExZh ? `${stZh}站 (${cleanExZh})` : `${stZh}站出口`;
      }
    } else if (ref && (ex.en || ex.zh)) {
      en = ex.en ? `${ex.en} Exit ${ref}` : `Exit ${ref}`;
      zh = ex.zh ? `${ex.zh} ${ref} 出口` : `${ref} 出口`;
    } else {
      en = ex.en;
      zh = ex.zh;
    }

    if (en || zh) {
      nodePois.push({
        catIdx: 0,
        lon: ex.lon,
        lat: ex.lat,
        en: en || zh,
        zh: zh || en,
      });
    }
  }

  const allPois = [...nodePois];
  for (const wp of wayPois) {
    const pts = wp.sampleRefs
      .map((id) => nodeCoords.get(id))
      .filter(Boolean);
    if (pts.length === 0) continue;
    const lon = pts.reduce((s, p) => s + p[0], 0) / pts.length;
    const lat = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    allPois.push({ catIdx: wp.catIdx, lon, lat, en: wp.en, zh: wp.zh });
  }

  // Prioritize high-value categories (mtr, mall, park, pier, civic) before buildings,
  // and deduplicate by normalized name + ~100m spatial grid cell
  allPois.sort((a, b) => a.catIdx - b.catIdx);

  const seen = new Set();
  const finalPois = [];
  const catCounts = [0, 0, 0, 0, 0, 0];

  for (const p of allPois) {
    const norm = (p.en + '|' + p.zh)
      .toLowerCase()
      .replace(/[\s\-_'".,()（）]/g, '');
    const gx = Math.round(p.lon * 1000);
    const gy = Math.round(p.lat * 1000);
    const key = `${norm}:${gx}:${gy}`;
    if (seen.has(key)) continue;
    seen.add(key);

    catCounts[p.catIdx]++;
    finalPois.push([
      p.catIdx,
      roundCoord(p.lon),
      roundCoord(p.lat),
      p.en,
      p.zh === p.en ? '' : p.zh,
    ]);
  }

  const output = {
    version: 1,
    updated: new Date().toISOString().slice(0, 10),
    categories: CATEGORIES,
    pois: finalPois,
  };

  mkdirSync(dirname(OUT_PATH), { recursive: true });
  const jsonStr = JSON.stringify(output);
  writeFileSync(OUT_PATH, jsonStr);

  console.log(`\nBuilt HK Bilingual POI & MTR Index in ${((Date.now() - t0) / 1000).toFixed(1)}s:`);
  console.log(`- Output: ${OUT_PATH} (${(jsonStr.length / 1024).toFixed(1)} KB uncompressed)`);
  console.log(`- Total:  ${finalPois.length.toLocaleString()} unique HK POIs`);
  console.log(
    `- Counts: mtr=${catCounts[0]}, mall=${catCounts[1]}, park=${catCounts[2]}, pier=${catCounts[3]}, civic=${catCounts[4]}, building=${catCounts[5]}`,
  );
}

main().catch((err) => {
  console.error('HK POI ETL failed:', err);
  process.exit(1);
});
