import type { PlaceSuggestion } from '../services/hkApis';

export const HK_BOUNDS: [number, number, number, number] = [
  113.8, 22.12, 114.48, 22.59,
];

export interface HkHubPreset {
  id: string;
  shortName: string;
  name: string;
  origin: PlaceSuggestion;
  dest: PlaceSuggestion;
}

export const HK_HUB_PRESETS: HkHubPreset[] = [
  {
    id: 'central',
    shortName: 'Central',
    name: 'Central / Admiralty',
    origin: {
      id: 'hk-ifc',
      name: 'IFC Mall (Central)',
      sublabel: '國際金融中心商場 · Hong Kong Station',
      lon: 114.1581,
      lat: 22.2852,
      source: 'local',
    },
    dest: {
      id: 'hk-pp',
      name: 'Pacific Place',
      sublabel: '太古廣場 · Admiralty',
      lon: 114.1653,
      lat: 22.2775,
      source: 'local',
    },
  },
  {
    id: 'cwb',
    shortName: 'CWB',
    name: 'Causeway Bay / Wan Chai',
    origin: {
      id: 'hk-wc-mtr',
      name: 'Wan Chai MTR (Exit A4)',
      sublabel: '灣仔站 · O’Brien Rd Footbridge',
      lon: 114.1732,
      lat: 22.2776,
      source: 'local',
    },
    dest: {
      id: 'hk-hysan',
      name: 'Hysan Place',
      sublabel: '希慎廣場 · Causeway Bay',
      lon: 114.1838,
      lat: 22.2798,
      source: 'local',
    },
  },
  {
    id: 'taikoo',
    shortName: 'Taikoo',
    name: 'Taikoo / Quarry Bay',
    origin: {
      id: 'hk-qb-mtr',
      name: 'Quarry Bay MTR (Exit A)',
      sublabel: '鰂魚涌站 A 出口 · King’s Rd',
      lon: 114.2098,
      lat: 22.2879,
      source: 'local',
    },
    dest: {
      id: 'hk-cityplaza',
      name: 'Cityplaza',
      sublabel: '太古城中心 · Taikoo Shing',
      lon: 114.2173,
      lat: 22.2867,
      source: 'local',
    },
  },
  {
    id: 'tst',
    shortName: 'TST',
    name: 'Tsim Sha Tsui',
    origin: {
      id: 'hk-tst-sf',
      name: 'TST Star Ferry Pier',
      sublabel: '尖沙咀天星碼頭 · Harbourfront',
      lon: 114.1688,
      lat: 22.2938,
      source: 'local',
    },
    dest: {
      id: 'hk-k11',
      name: 'K11 Art Mall',
      sublabel: 'K11 購物藝術館 · Hanoi Rd',
      lon: 114.1737,
      lat: 22.2977,
      source: 'local',
    },
  },
  {
    id: 'mongkok',
    shortName: 'Mong Kok',
    name: 'Mong Kok',
    origin: {
      id: 'hk-langham',
      name: 'Langham Place',
      sublabel: '朗豪坊 · Argyle St',
      lon: 114.1684,
      lat: 22.3181,
      source: 'local',
    },
    dest: {
      id: 'hk-moko',
      name: 'MOKO (Mong Kok East)',
      sublabel: '新世紀廣場 · 旺角東站',
      lon: 114.1725,
      lat: 22.3223,
      source: 'local',
    },
  },
  {
    id: 'kwuntong',
    shortName: 'Kwun Tong',
    name: 'Kwun Tong',
    origin: {
      id: 'hk-apm',
      name: 'apm (Kwun Tong MTR)',
      sublabel: '創紀之城五期 · 觀塘站',
      lon: 114.2252,
      lat: 22.3122,
      source: 'local',
    },
    dest: {
      id: 'hk-kt-promenade',
      name: 'Kwun Tong Promenade',
      sublabel: '觀塘海濱花園 · Hoi Bun Rd',
      lon: 114.2178,
      lat: 22.3112,
      source: 'local',
    },
  },
  {
    id: 'shatin',
    shortName: 'Sha Tin',
    name: 'Sha Tin',
    origin: {
      id: 'hk-ntp',
      name: 'New Town Plaza (Sha Tin MTR)',
      sublabel: '新城市廣場 · 沙田站',
      lon: 114.188,
      lat: 22.3818,
      source: 'local',
    },
    dest: {
      id: 'hk-shatin-park',
      name: 'Sha Tin Park',
      sublabel: '沙田公園 · Shing Mun River',
      lon: 114.1912,
      lat: 22.3788,
      source: 'local',
    },
  },
];

export const HK_QUICK_LANDMARKS: PlaceSuggestion[] = [
  ...HK_HUB_PRESETS.flatMap((h) => [h.origin, h.dest]),
  {
    id: 'hk-landmark',
    name: 'The Landmark',
    sublabel: '置地廣場 · Central',
    lon: 114.1579,
    lat: 22.2816,
    source: 'local',
  },
  {
    id: 'hk-times-sq',
    name: 'Times Square',
    sublabel: '時代廣場 · Causeway Bay',
    lon: 114.1823,
    lat: 22.2782,
    source: 'local',
  },
  {
    id: 'hk-harbour-city',
    name: 'Harbour City',
    sublabel: '海港城 · Tsim Sha Tsui',
    lon: 114.1685,
    lat: 22.2962,
    source: 'local',
  },
  {
    id: 'hk-k11-musea',
    name: 'K11 MUSEA',
    sublabel: 'Victoria Dockside · TST',
    lon: 114.1743,
    lat: 22.2943,
    source: 'local',
  },
  {
    id: 'hk-oie',
    name: 'One Island East',
    sublabel: '港島東中心 · Taikoo Place',
    lon: 114.2133,
    lat: 22.2865,
    source: 'local',
  },
  {
    id: 'hk-tsuen-wan',
    name: 'Tsuen Wan Plaza',
    sublabel: '荃灣廣場 · Tsuen Wan West',
    lon: 114.1112,
    lat: 22.3705,
    source: 'local',
  },
  {
    id: 'hk-citygate',
    name: 'Citygate Outlets',
    sublabel: '東薈城名店倉 · Tung Chung',
    lon: 113.9408,
    lat: 22.2896,
    source: 'local',
  },
];
