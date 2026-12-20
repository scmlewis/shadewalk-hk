import type { Locale } from '../i18n/translations';
import type { PlaceSuggestion, PoiCategory } from './hkApis';

// Fast equirectangular distance in meters (accurate to <0.1% across Hong Kong)
const M_PER_DEG_LAT = 110_740;
const M_PER_DEG_LON = 111_320 * Math.cos((22.3 * Math.PI) / 180);

function fastHkDistanceM(
  lon1: number,
  lat1: number,
  lon2: number,
  lat2: number,
): number {
  const dx = (lon2 - lon1) * M_PER_DEG_LON;
  const dy = (lat2 - lat1) * M_PER_DEG_LAT;
  return Math.sqrt(dx * dx + dy * dy);
}

type PoiTuple = [
  catIdx: number,
  lon: number,
  lat: number,
  nameEn: string,
  nameZh: string,
];

interface PoiDataset {
  version: number;
  updated: string;
  categories: PoiCategory[];
  pois: PoiTuple[];
}

interface IndexedPoi {
  id: string;
  category: PoiCategory;
  lon: number;
  lat: number;
  nameEn: string;
  nameZh: string;
  enLower: string;
  zhLower: string;
  compact: string;
}

const CAT_PRIORITY: Record<PoiCategory, number> = {
  mtr: 15,
  mall: 13,
  pier: 9,
  park: 7,
  civic: 6,
  building: 1,
  address: 0,
};

const CAT_LABEL_EN: Record<PoiCategory, string> = {
  mtr: 'MTR',
  mall: 'Mall',
  park: 'Park',
  pier: 'Pier',
  civic: 'Landmark',
  building: 'Building',
  address: 'Address',
};

const CAT_LABEL_ZH: Record<PoiCategory, string> = {
  mtr: '港鐵',
  mall: '商場',
  park: '公園',
  pier: '碼頭',
  civic: '地標',
  building: '大廈',
  address: '地址',
};

export function normalizeCompact(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\s\-_'".,()（）/·]+/g, '');
}

export class HkPoiIndex {
  private readonly items: IndexedPoi[];

  constructor(dataset: PoiDataset) {
    const cats = dataset.categories;
    this.items = dataset.pois.map((tuple, idx) => {
      const [catIdx, lon, lat, nameEn, rawZh] = tuple;
      const nameZh = rawZh || nameEn;
      const enLower = nameEn.toLowerCase();
      const zhLower = nameZh.toLowerCase();
      return {
        id: `poi-${idx}`,
        category: cats[catIdx] ?? 'building',
        lon,
        lat,
        nameEn,
        nameZh,
        enLower,
        zhLower,
        compact: normalizeCompact(`${enLower} ${zhLower}`),
      };
    });
  }

  get size(): number {
    return this.items.length;
  }

  /**
   * Instant fuzzy bilingual search with category & proximity ranking.
   */
  search(
    rawQuery: string,
    locale: Locale,
    refPoint?: { lon: number; lat: number } | null,
    limit = 10,
  ): PlaceSuggestion[] {
    const q = rawQuery.trim().toLowerCase();
    if (!q) return [];

    const qCompact = normalizeCompact(q);
    if (!qCompact) return [];
    const tokens = q
      .split(/\s+/)
      .map((t) => normalizeCompact(t))
      .filter(Boolean);
    const isZh = locale === 'zh-HK';

    const scored: Array<{ poi: IndexedPoi; score: number; distM?: number }> = [];

    for (let i = 0; i < this.items.length; i++) {
      const p = this.items[i];

      let score = 0;
      if (p.enLower === q || p.zhLower === q) {
        score = 130;
      } else if (p.enLower.startsWith(q) || p.zhLower.startsWith(q)) {
        score = 90;
      } else if (p.compact.startsWith(qCompact)) {
        score = 80;
      } else if (p.enLower.includes(q) || p.zhLower.includes(q)) {
        score = 60;
      } else if (p.compact.includes(qCompact)) {
        score = 52;
      } else if (tokens.length > 1) {
        let matched = 0;
        for (let t = 0; t < tokens.length; t++) {
          if (p.compact.includes(tokens[t])) matched++;
        }
        if (matched === tokens.length) {
          score = 45;
        }
      }

      if (score === 0) continue;

      score += CAT_PRIORITY[p.category];

      let distM: number | undefined;
      if (refPoint) {
        distM = fastHkDistanceM(refPoint.lon, refPoint.lat, p.lon, p.lat);
        if (distM <= 800) score += 18;
        else if (distM <= 2500) score += 10;
        else if (distM <= 6000) score += 4;
      }

      scored.push({ poi: p, score, distM });
    }

    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return (a.distM ?? Infinity) - (b.distM ?? Infinity);
    });

    return scored.slice(0, limit).map(({ poi, distM }) => {
      const primary = isZh ? poi.nameZh : poi.nameEn;
      const secondary = isZh
        ? poi.nameEn !== poi.nameZh
          ? poi.nameEn
          : ''
        : poi.nameZh !== poi.nameEn
          ? poi.nameZh
          : '';
      const catLabel = isZh
        ? CAT_LABEL_ZH[poi.category]
        : CAT_LABEL_EN[poi.category];
      const sublabel = [catLabel, secondary].filter(Boolean).join(' · ');

      return {
        id: poi.id,
        name: primary,
        sublabel,
        lon: poi.lon,
        lat: poi.lat,
        source: 'poi',
        category: poi.category,
        distanceM: distM !== undefined ? Math.round(distM) : undefined,
      };
    });
  }

  /**
   * Finds the nearest named HK landmark/MTR exit for human-readable pin & GPS naming.
   */
  describeCoordinate(
    lon: number,
    lat: number,
    locale: Locale,
    maxRadiusM = 240,
  ): string | null {
    let best: IndexedPoi | null = null;
    let bestEffectiveDist = Infinity;
    let bestActualDist = Infinity;

    for (let i = 0; i < this.items.length; i++) {
      const p = this.items[i];
      // Fast degree-box rejection (~300m)
      if (Math.abs(p.lon - lon) > 0.003 || Math.abs(p.lat - lat) > 0.0028) {
        continue;
      }
      const d = fastHkDistanceM(lon, lat, p.lon, p.lat);
      if (d > maxRadiusM) continue;

      // Slightly prefer MTR exits, malls & parks over generic building blocks
      const weight =
        p.category === 'mtr' || p.category === 'mall'
          ? 0.72
          : p.category === 'park' || p.category === 'pier'
            ? 0.85
            : 1.0;
      const eff = d * weight;
      if (eff < bestEffectiveDist) {
        bestEffectiveDist = eff;
        bestActualDist = d;
        best = p;
      }
    }

    if (!best) return null;
    const name = locale === 'zh-HK' ? best.nameZh : best.nameEn;
    if (bestActualDist <= 40) return name;
    return locale === 'zh-HK' ? `${name}附近` : `Near ${name}`;
  }
}

/**
 * Merges instant local POI matches with live HK Gov ALS addresses,
 * deduplicating by normalized name or < 55m spatial overlap.
 */
export function mergePlaceResults(
  primary: PlaceSuggestion[],
  secondary: PlaceSuggestion[],
  refPoint?: { lon: number; lat: number } | null,
  limit = 10,
): PlaceSuggestion[] {
  const out: PlaceSuggestion[] = [];
  const seenNames = new Set<string>();

  const tryPush = (item: PlaceSuggestion) => {
    if (out.length >= limit) return;
    const norm = normalizeCompact(item.name);
    if (seenNames.has(norm)) return;

    // Skip near-duplicate coordinate + overlapping name
    const duplicateNear = out.some((existing) => {
      const d = fastHkDistanceM(existing.lon, existing.lat, item.lon, item.lat);
      if (d > 55) return false;
      const exNorm = normalizeCompact(existing.name);
      return exNorm.includes(norm) || norm.includes(exNorm);
    });
    if (duplicateNear) return;

    seenNames.add(norm);
    const distM =
      item.distanceM ??
      (refPoint
        ? Math.round(fastHkDistanceM(refPoint.lon, refPoint.lat, item.lon, item.lat))
        : undefined);
    out.push({ ...item, distanceM: distM });
  };

  for (const item of primary) tryPush(item);
  for (const item of secondary) tryPush(item);
  return out;
}

let cachedIndexPromise: Promise<HkPoiIndex | null> | null = null;

export function loadHkPoiIndex(): Promise<HkPoiIndex | null> {
  if (!cachedIndexPromise) {
    cachedIndexPromise = fetch('/data/hk-pois.json')
      .then((res) => (res.ok ? (res.json() as Promise<PoiDataset>) : null))
      .then((data) => (data ? new HkPoiIndex(data) : null))
      .catch(() => null);
  }
  return cachedIndexPromise;
}
