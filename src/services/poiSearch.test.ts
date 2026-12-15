import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { PlaceSuggestion } from './hkApis';
import { HkPoiIndex, mergePlaceResults, normalizeCompact } from './poiSearch';

const poiPath = resolve(process.cwd(), 'public/data/hk-pois.json');
const rawDataset = JSON.parse(readFileSync(poiPath, 'utf8'));
const index = new HkPoiIndex(rawDataset);

describe('HkPoiIndex & Smart Bilingual Search', () => {
  it('loads territory-wide HK POI index with >15,000 entries', () => {
    expect(index.size).toBeGreaterThan(15000);
  });

  it('normalizes compact queries by stripping spaces and punctuation', () => {
    expect(normalizeCompact('IFC Mall (Central)')).toBe('ifcmallcentral');
    expect(normalizeCompact('K11-MUSEA / 尖沙咀')).toBe('k11musea尖沙咀');
  });

  it('finds fuzzy compact English queries (ifcmall, k11musea, harbourcity)', () => {
    const ifc = index.search('ifcmall', 'en');
    expect(ifc.length).toBeGreaterThan(0);
    expect(ifc.some((r) => /ifc/i.test(r.name))).toBe(true);

    const k11 = index.search('k11musea', 'en');
    expect(k11.length).toBeGreaterThan(0);
    expect(k11.some((r) => /k11/i.test(r.name))).toBe(true);

    const hc = index.search('harbourcity', 'en');
    expect(hc.length).toBeGreaterThan(0);
    expect(hc.some((r) => /harbour city/i.test(r.name))).toBe(true);
  });

  it('finds Traditional Chinese queries and localizes sublabels', () => {
    const taikoo = index.search('太古', 'zh-HK');
    expect(taikoo.length).toBeGreaterThan(0);
    expect(taikoo[0].name).toMatch(/太古/);
    expect(taikoo[0].sublabel).toMatch(/港鐵|商場|大廈|地標|公園|碼頭/);
  });

  it('supports multi-token search across MTR exits', () => {
    const exits = index.search('taikoo exit', 'en');
    expect(exits.length).toBeGreaterThan(0);
    expect(exits.some((r) => r.category === 'mtr')).toBe(true);
  });

  it('boosts nearby POIs when refPoint is provided', () => {
    // Searching "park" near Causeway Bay should rank Victoria Park / nearby park first
    const nearCwb = index.search('park', 'en', { lon: 114.188, lat: 22.282 }, 5);
    // Searching "park" near Tsim Sha Tsui should rank Kowloon Park / nearby park first
    const nearTst = index.search('park', 'en', { lon: 114.170, lat: 22.300 }, 5);
    expect(nearCwb.length).toBeGreaterThan(0);
    expect(nearTst.length).toBeGreaterThan(0);
    expect(nearCwb[0].distanceM!).toBeLessThan(1200);
    expect(nearTst[0].distanceM!).toBeLessThan(1200);
    expect(nearCwb[0].id).not.toBe(nearTst[0].id);
  });

  it('describes coordinates near major landmarks in both en and zh-HK', () => {
    // Cityplaza / Taikoo Shing area
    const enDesc = index.describeCoordinate(114.2175, 22.2862, 'en');
    const zhDesc = index.describeCoordinate(114.2175, 22.2862, 'zh-HK');
    expect(enDesc).toBeTruthy();
    expect(zhDesc).toBeTruthy();

    // Open sea far from any building should return null
    const seaDesc = index.describeCoordinate(114.45, 22.13, 'en');
    expect(seaDesc).toBeNull();
  });

  it('deduplicates overlapping POI and ALS results within 55m', () => {
    const primary: PlaceSuggestion[] = [
      {
        id: 'poi-1',
        name: 'IFC Mall',
        sublabel: 'Mall · 國際金融中心商場',
        lon: 114.1581,
        lat: 22.2855,
        source: 'poi',
        category: 'mall',
      },
    ];
    const secondary: PlaceSuggestion[] = [
      {
        id: 'als-1',
        name: 'IFC Mall Central',
        sublabel: 'Central & Western',
        lon: 114.1582,
        lat: 22.28555, // ~12m away, overlapping name
        source: 'als',
        category: 'address',
      },
      {
        id: 'als-2',
        name: 'Exchange Square',
        sublabel: 'Central & Western',
        lon: 114.1584,
        lat: 22.2836, // ~210m away, distinct name
        source: 'als',
        category: 'address',
      },
    ];

    const merged = mergePlaceResults(primary, secondary, { lon: 114.1581, lat: 22.2855 }, 10);
    expect(merged.map((m) => m.id)).toEqual(['poi-1', 'als-2']);
    expect(merged[0].distanceM).toBe(0);
    expect(merged[1].distanceM).toBeGreaterThan(150);
  });
});
