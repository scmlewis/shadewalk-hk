import type { Locale } from '../i18n/translations';

export type PoiCategory =
  | 'mtr'
  | 'mall'
  | 'park'
  | 'pier'
  | 'civic'
  | 'building'
  | 'address';

export interface PlaceSuggestion {
  id: string;
  name: string;
  sublabel: string;
  lon: number;
  lat: number;
  source: 'local' | 'poi' | 'als';
  category?: PoiCategory;
  distanceM?: number;
}

export type HkoWarningKind =
  | 'typhoon'
  | 'rainstorm'
  | 'thunderstorm'
  | 'heat'
  | 'cold'
  | 'other';

export interface HkoWarning {
  code: string;
  name: string;
  kind: HkoWarningKind;
  severity: 'danger' | 'warn';
}

export interface HkoWeather {
  tempC: number;
  station: string;
  uvIndex: number | null;
  uvDesc: string | null;
  isRaining: boolean;
  maxRainfallMm: number;
  warnings: HkoWarning[];
}

/**
 * Offline-ready bilingual quick landmarks in the Taikoo / Quarry Bay pilot bbox.
 */
export const PILOT_LANDMARKS: PlaceSuggestion[] = [
  {
    id: 'lm-qb-mtr',
    name: 'Quarry Bay MTR (Exit A)',
    sublabel: '鰂魚涌站 A 出口 · King’s Rd',
    lon: 114.2098,
    lat: 22.2879,
    source: 'local',
  },
  {
    id: 'lm-devon',
    name: 'Devon House (Taikoo Place)',
    sublabel: '德宏大廈 · 太古坊',
    lon: 114.2116,
    lat: 22.2875,
    source: 'local',
  },
  {
    id: 'lm-oie',
    name: 'One Island East',
    sublabel: '港島東中心 · Taikoo Place',
    lon: 114.2133,
    lat: 22.2865,
    source: 'local',
  },
  {
    id: 'lm-2tp',
    name: 'Two Taikoo Place',
    sublabel: '太古坊二座 · Tong Chong St',
    lon: 114.2141,
    lat: 22.2871,
    source: 'local',
  },
  {
    id: 'lm-oxford',
    name: 'Oxford House',
    sublabel: '豪豐大廈 · Taikoo Place',
    lon: 114.2149,
    lat: 22.2865,
    source: 'local',
  },
  {
    id: 'lm-cityplaza',
    name: 'Cityplaza',
    sublabel: '太古城中心 · Taikoo Shing',
    lon: 114.2173,
    lat: 22.2867,
    source: 'local',
  },
  {
    id: 'lm-taikoo-mtr',
    name: 'Taikoo MTR (Exit D2 / E2)',
    sublabel: '太古站 · King’s Rd',
    lon: 114.2165,
    lat: 22.2849,
    source: 'local',
  },
  {
    id: 'lm-kornhill',
    name: 'Kornhill Plaza',
    sublabel: '康怡廣場 · Kornhill Rd',
    lon: 114.2162,
    lat: 22.2842,
    source: 'local',
  },
  {
    id: 'lm-qb-park',
    name: 'Quarry Bay Park',
    sublabel: '鰂魚涌公園 · Waterfront',
    lon: 114.2192,
    lat: 22.2889,
    source: 'local',
  },
];

function isInBbox(
  lon: number,
  lat: number,
  bbox: [number, number, number, number],
): boolean {
  return lon >= bbox[0] && lon <= bbox[2] && lat >= bbox[1] && lat <= bbox[3];
}

interface AlsResponse {
  SuggestedAddress?: Array<{
    Address?: {
      PremisesAddress?: {
        EngPremisesAddress?: {
          BuildingName?: string;
          EngEstate?: { EstateName?: string };
          EngStreet?: { StreetName?: string; BuildingNoFrom?: string };
          EngDistrict?: { DcDistrict?: string };
        };
        ChiPremisesAddress?: {
          BuildingName?: string;
          ChiEstate?: { EstateName?: string };
          ChiStreet?: { StreetName?: string };
          ChiDistrict?: { DcDistrict?: string };
        };
        GeospatialInformation?:
          | { Latitude?: string; Longitude?: string }
          | Array<{ Latitude?: string; Longitude?: string }>;
      };
    };
  }>;
}

export async function searchHkPlaces(
  query: string,
  bbox: [number, number, number, number],
  localLandmarks: PlaceSuggestion[] = PILOT_LANDMARKS,
  locale: Locale = 'en',
  signal?: AbortSignal,
): Promise<PlaceSuggestion[]> {
  const q = query.trim().toLowerCase();
  if (!q) return localLandmarks;

  const localMatches = localLandmarks.filter(
    (p) =>
      p.name.toLowerCase().includes(q) || p.sublabel.toLowerCase().includes(q),
  );

  if (q.length < 2) return localMatches;

  try {
    const res = await fetch(
      `/api/search?q=${encodeURIComponent(query.trim())}&n=10`,
      { signal },
    );
    if (!res.ok) return localMatches;
    const data = (await res.json()) as AlsResponse;

    const alsResults: PlaceSuggestion[] = [];
    const seen = new Set(localMatches.map((m) => m.name.toLowerCase()));
    const isZh = locale === 'zh-HK';

    for (const item of data.SuggestedAddress ?? []) {
      const prem = item.Address?.PremisesAddress;
      const geoRaw = prem?.GeospatialInformation;
      const geo = Array.isArray(geoRaw) ? geoRaw[0] : geoRaw;
      const lat = Number(geo?.Latitude);
      const lon = Number(geo?.Longitude);
      if (Number.isNaN(lat) || Number.isNaN(lon)) continue;
      if (!isInBbox(lon, lat, bbox)) continue;

      const eng = prem?.EngPremisesAddress;
      const chi = prem?.ChiPremisesAddress;
      const engName =
        eng?.BuildingName ||
        eng?.EngEstate?.EstateName ||
        [eng?.EngStreet?.BuildingNoFrom, eng?.EngStreet?.StreetName]
          .filter(Boolean)
          .join(' ') ||
        '';
      const chiName =
        chi?.BuildingName ||
        chi?.ChiEstate?.EstateName ||
        chi?.ChiStreet?.StreetName ||
        '';
      const displayName = isZh ? chiName || engName : engName || chiName;
      if (!displayName || seen.has(displayName.toLowerCase())) continue;
      seen.add(displayName.toLowerCase());

      const districtTag = isZh
        ? chi?.ChiDistrict?.DcDistrict || eng?.EngDistrict?.DcDistrict
        : eng?.EngDistrict?.DcDistrict;
      const secondary = isZh ? engName : chiName;
      const subParts = [secondary, districtTag || ''].filter(Boolean);

      alsResults.push({
        id: `als-${lon.toFixed(5)}-${lat.toFixed(5)}`,
        name: displayName,
        sublabel: subParts.join(' · ') || (isZh ? '香港' : 'Hong Kong'),
        lon,
        lat,
        source: 'als',
        category: 'address',
      });
    }

    return [...localMatches, ...alsResults].slice(0, 10);
  } catch {
    return localMatches;
  }
}

interface HkoWarnsumEntry {
  name?: string;
  code?: string;
  actionCode?: string;
}

interface HkoRhrreadResponse {
  temperature?: {
    data?: Array<{ place: string; value: number; unit: string }>;
  };
  uvindex?: {
    data?: Array<{ place: string; value: number; desc: string }>;
  };
  rainfall?: {
    data?: Array<{ place: string; max?: number; unit?: string }>;
  };
  warnsum?: Record<string, HkoWarnsumEntry>;
}

function classifyWarning(
  key: string,
  entry: HkoWarnsumEntry,
): HkoWarning | null {
  if (!entry || entry.actionCode === 'CANCEL') return null;
  const code = (entry.code || key || '').toUpperCase();
  const name = (entry.name || code).trim();
  if (!code || !name) return null;

  if (key === 'WTCSGNL' || code.startsWith('TC')) {
    const isDanger = code !== 'TC1';
    return { code, name, kind: 'typhoon', severity: isDanger ? 'danger' : 'warn' };
  }
  if (key === 'WRAIN' || code.startsWith('WRAIN')) {
    const isDanger = code === 'WRAINR' || code === 'WRAINB';
    return {
      code,
      name,
      kind: 'rainstorm',
      severity: isDanger ? 'danger' : 'warn',
    };
  }
  if (key === 'WTS' || code === 'WTS') {
    return { code, name, kind: 'thunderstorm', severity: 'warn' };
  }
  if (key === 'WHOT' || code === 'WHOT') {
    return { code, name, kind: 'heat', severity: 'warn' };
  }
  if (key === 'WCOLD' || key === 'WFROST' || code === 'WCOLD' || code === 'WFROST') {
    return { code, name, kind: 'cold', severity: 'warn' };
  }
  return { code, name, kind: 'other', severity: 'warn' };
}

export async function fetchHkoWeather(): Promise<HkoWeather | null> {
  try {
    const res = await fetch('/api/weather');
    if (!res.ok) return null;
    const data = (await res.json()) as HkoRhrreadResponse;
    const temps = data.temperature?.data ?? [];
    const preferred =
      temps.find((t) => t.place === 'Shau Kei Wan') ||
      temps.find((t) => t.place === 'Happy Valley') ||
      temps.find((t) => t.place === 'Hong Kong Observatory') ||
      temps[0];
    if (!preferred) return null;

    const uv = data.uvindex?.data?.[0];

    let maxRainfallMm = 0;
    for (const r of data.rainfall?.data ?? []) {
      if (typeof r.max === 'number' && Number.isFinite(r.max) && r.max > maxRainfallMm) {
        maxRainfallMm = r.max;
      }
    }

    const warnings: HkoWarning[] = [];
    if (data.warnsum && typeof data.warnsum === 'object') {
      for (const [key, entry] of Object.entries(data.warnsum)) {
        const classified = classifyWarning(key, entry);
        if (classified) warnings.push(classified);
      }
    }
    const order: Record<HkoWarningKind, number> = {
      typhoon: 0,
      rainstorm: 1,
      thunderstorm: 2,
      heat: 3,
      cold: 4,
      other: 5,
    };
    warnings.sort((a, b) => order[a.kind] - order[b.kind]);

    const hasRainWarning = warnings.some(
      (w) =>
        w.kind === 'rainstorm' ||
        w.kind === 'thunderstorm' ||
        w.kind === 'typhoon',
    );

    return {
      tempC: preferred.value,
      station: preferred.place,
      uvIndex: uv ? uv.value : null,
      uvDesc: uv ? uv.desc : null,
      isRaining: maxRainfallMm > 0 || hasRainWarning,
      maxRainfallMm,
      warnings,
    };
  } catch {
    return null;
  }
}
