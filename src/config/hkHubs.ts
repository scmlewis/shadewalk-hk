import type { Locale } from '../i18n/translations';
import type { PlaceSuggestion, PoiCategory } from '../services/hkApis';

export const HK_BOUNDS: [number, number, number, number] = [
  113.8, 22.12, 114.48, 22.59,
];

export type HkRegion = 'all' | 'hki' | 'kln' | 'nt';

export interface BilingualLandmark {
  id: string;
  region: Exclude<HkRegion, 'all'>;
  category: PoiCategory;
  nameEn: string;
  nameZh: string;
  areaEn: string;
  areaZh: string;
  lon: number;
  lat: number;
}

export const HK_DIRECTORY: BilingualLandmark[] = [
  // Hong Kong Island
  {
    id: 'hk-ifc',
    region: 'hki',
    category: 'mall',
    nameEn: 'IFC Mall',
    nameZh: '國際金融中心商場',
    areaEn: 'Central · Hong Kong Station',
    areaZh: '中環 · 香港站',
    lon: 114.1581,
    lat: 22.2852,
  },
  {
    id: 'hk-pp',
    region: 'hki',
    category: 'mall',
    nameEn: 'Pacific Place',
    nameZh: '太古廣場',
    areaEn: 'Admiralty',
    areaZh: '金鐘',
    lon: 114.1653,
    lat: 22.2775,
  },
  {
    id: 'hk-landmark',
    region: 'hki',
    category: 'mall',
    nameEn: 'The Landmark',
    nameZh: '置地廣場',
    areaEn: 'Central',
    areaZh: '中環',
    lon: 114.1579,
    lat: 22.2816,
  },
  {
    id: 'hk-wc-mtr',
    region: 'hki',
    category: 'mtr',
    nameEn: 'Wan Chai MTR (Exit A4)',
    nameZh: '灣仔站 A4 出口',
    areaEn: 'Wan Chai Footbridge',
    areaZh: '灣仔行人天橋',
    lon: 114.1732,
    lat: 22.2776,
  },
  {
    id: 'hk-times-sq',
    region: 'hki',
    category: 'mall',
    nameEn: 'Times Square',
    nameZh: '時代廣場',
    areaEn: 'Causeway Bay',
    areaZh: '銅鑼灣',
    lon: 114.1823,
    lat: 22.2782,
  },
  {
    id: 'hk-hysan',
    region: 'hki',
    category: 'mall',
    nameEn: 'Hysan Place',
    nameZh: '希慎廣場',
    areaEn: 'Causeway Bay',
    areaZh: '銅鑼灣',
    lon: 114.1838,
    lat: 22.2798,
  },
  {
    id: 'hk-qb-mtr',
    region: 'hki',
    category: 'mtr',
    nameEn: 'Quarry Bay MTR (Exit A)',
    nameZh: '鰂魚涌站 A 出口',
    areaEn: 'Quarry Bay · Taikoo Place',
    areaZh: '鰂魚涌 · 太古坊',
    lon: 114.2098,
    lat: 22.2879,
  },
  {
    id: 'hk-cityplaza',
    region: 'hki',
    category: 'mall',
    nameEn: 'Cityplaza',
    nameZh: '太古城中心',
    areaEn: 'Taikoo Shing',
    areaZh: '太古城',
    lon: 114.2173,
    lat: 22.2867,
  },

  // Kowloon
  {
    id: 'hk-tst-sf',
    region: 'kln',
    category: 'pier',
    nameEn: 'TST Star Ferry Pier',
    nameZh: '尖沙咀天星碼頭',
    areaEn: 'Tsim Sha Tsui',
    areaZh: '尖沙咀海傍',
    lon: 114.1688,
    lat: 22.2938,
  },
  {
    id: 'hk-harbour-city',
    region: 'kln',
    category: 'mall',
    nameEn: 'Harbour City',
    nameZh: '海港城',
    areaEn: 'Canton Rd · TST',
    areaZh: '尖沙咀廣東道',
    lon: 114.1685,
    lat: 22.2962,
  },
  {
    id: 'hk-k11-musea',
    region: 'kln',
    category: 'mall',
    nameEn: 'K11 MUSEA',
    nameZh: 'K11 MUSEA',
    areaEn: 'Victoria Dockside · TST',
    areaZh: '尖沙咀星光大道',
    lon: 114.1743,
    lat: 22.2943,
  },
  {
    id: 'hk-k11',
    region: 'kln',
    category: 'mall',
    nameEn: 'K11 Art Mall',
    nameZh: 'K11 購物藝術館',
    areaEn: 'Tsim Sha Tsui',
    areaZh: '尖沙咀河內道',
    lon: 114.1737,
    lat: 22.2977,
  },
  {
    id: 'hk-langham',
    region: 'kln',
    category: 'mall',
    nameEn: 'Langham Place',
    nameZh: '朗豪坊',
    areaEn: 'Mong Kok',
    areaZh: '旺角亞皆老街',
    lon: 114.1684,
    lat: 22.3181,
  },
  {
    id: 'hk-moko',
    region: 'kln',
    category: 'mall',
    nameEn: 'MOKO (Mong Kok East)',
    nameZh: '新世紀廣場 MOKO',
    areaEn: 'Mong Kok East MTR',
    areaZh: '旺角東站',
    lon: 114.1725,
    lat: 22.3223,
  },
  {
    id: 'hk-apm',
    region: 'kln',
    category: 'mall',
    nameEn: 'apm (Kwun Tong MTR)',
    nameZh: 'apm 創紀之城五期',
    areaEn: 'Kwun Tong',
    areaZh: '觀塘站',
    lon: 114.2252,
    lat: 22.3122,
  },

  // New Territories & Lantau
  {
    id: 'hk-ntp',
    region: 'nt',
    category: 'mall',
    nameEn: 'New Town Plaza',
    nameZh: '新城市廣場',
    areaEn: 'Sha Tin MTR',
    areaZh: '沙田站',
    lon: 114.188,
    lat: 22.3818,
  },
  {
    id: 'hk-shatin-park',
    region: 'nt',
    category: 'park',
    nameEn: 'Sha Tin Park',
    nameZh: '沙田公園',
    areaEn: 'Shing Mun River',
    areaZh: '城門河畔',
    lon: 114.1912,
    lat: 22.3788,
  },
  {
    id: 'hk-tsuen-wan',
    region: 'nt',
    category: 'mall',
    nameEn: 'Tsuen Wan Plaza',
    nameZh: '荃灣廣場',
    areaEn: 'Tsuen Wan West',
    areaZh: '荃灣西',
    lon: 114.1112,
    lat: 22.3705,
  },
  {
    id: 'hk-yoho',
    region: 'nt',
    category: 'mall',
    nameEn: 'YOHO MALL',
    nameZh: '形點 YOHO MALL',
    areaEn: 'Yuen Long MTR',
    areaZh: '元朗站',
    lon: 114.0355,
    lat: 22.4457,
  },
  {
    id: 'hk-citygate',
    region: 'nt',
    category: 'mall',
    nameEn: 'Citygate Outlets',
    nameZh: '東薈城名店倉',
    areaEn: 'Tung Chung MTR',
    areaZh: '東涌站',
    lon: 113.9408,
    lat: 22.2896,
  },
];

export function directoryToSuggestions(
  locale: Locale,
  region: HkRegion = 'all',
): PlaceSuggestion[] {
  const isZh = locale === 'zh-HK';
  return HK_DIRECTORY.filter((item) => region === 'all' || item.region === region).map(
    (item) => ({
      id: item.id,
      name: isZh ? item.nameZh : item.nameEn,
      sublabel: isZh
        ? `${item.nameEn} · ${item.areaZh}`
        : `${item.nameZh} · ${item.areaEn}`,
      lon: item.lon,
      lat: item.lat,
      source: 'local',
      category: item.category,
    }),
  );
}
