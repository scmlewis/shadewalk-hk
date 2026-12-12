import type { PlaceSuggestion } from '../services/hkApis';

export type DistrictId =
  | 'taikoo_quarry_bay'
  | 'central_admiralty'
  | 'causeway_bay_wanchai'
  | 'tsim_sha_tsui';

export interface DistrictConfig {
  id: DistrictId;
  name: string;
  shortName: string;
  bbox: [minLon: number, minLat: number, maxLon: number, maxLat: number];
  center: [lon: number, lat: number];
  graphUrl: string;
  buildingsUrl: string;
  defaultOriginIdx: number;
  defaultDestIdx: number;
  landmarks: PlaceSuggestion[];
}

export const DISTRICTS: Record<DistrictId, DistrictConfig> = {
  taikoo_quarry_bay: {
    id: 'taikoo_quarry_bay',
    name: 'Taikoo / Quarry Bay',
    shortName: 'Taikoo',
    bbox: [114.208, 22.2818, 114.2225, 22.2905],
    center: [114.2145, 22.2862],
    graphUrl: '/data/taikoo_quarry_bay/graph.json',
    buildingsUrl: '/data/taikoo_quarry_bay/buildings.json',
    defaultOriginIdx: 0, // Quarry Bay MTR Exit A
    defaultDestIdx: 5, // Cityplaza
    landmarks: [
      {
        id: 'tk-qb-mtr',
        name: 'Quarry Bay MTR (Exit A)',
        sublabel: '鰂魚涌站 A 出口 · King’s Rd',
        lon: 114.2098,
        lat: 22.2879,
        source: 'local',
      },
      {
        id: 'tk-devon',
        name: 'Devon House (Taikoo Place)',
        sublabel: '德宏大廈 · 太古坊',
        lon: 114.2116,
        lat: 22.2875,
        source: 'local',
      },
      {
        id: 'tk-oie',
        name: 'One Island East',
        sublabel: '港島東中心 · Taikoo Place',
        lon: 114.2133,
        lat: 22.2865,
        source: 'local',
      },
      {
        id: 'tk-2tp',
        name: 'Two Taikoo Place',
        sublabel: '太古坊二座 · Tong Chong St',
        lon: 114.2141,
        lat: 22.2871,
        source: 'local',
      },
      {
        id: 'tk-oxford',
        name: 'Oxford House',
        sublabel: '豪豐大廈 · Taikoo Place',
        lon: 114.2149,
        lat: 22.2865,
        source: 'local',
      },
      {
        id: 'tk-cityplaza',
        name: 'Cityplaza',
        sublabel: '太古城中心 · Taikoo Shing',
        lon: 114.2173,
        lat: 22.2867,
        source: 'local',
      },
      {
        id: 'tk-mtr',
        name: 'Taikoo MTR (Exit D2 / E2)',
        sublabel: '太古站 · King’s Rd',
        lon: 114.2165,
        lat: 22.2849,
        source: 'local',
      },
      {
        id: 'tk-kornhill',
        name: 'Kornhill Plaza',
        sublabel: '康怡廣場 · Kornhill Rd',
        lon: 114.2162,
        lat: 22.2842,
        source: 'local',
      },
      {
        id: 'tk-park',
        name: 'Quarry Bay Park',
        sublabel: '鰂魚涌公園 · Waterfront',
        lon: 114.2192,
        lat: 22.2889,
        source: 'local',
      },
    ],
  },

  central_admiralty: {
    id: 'central_admiralty',
    name: 'Central / Admiralty',
    shortName: 'Central',
    bbox: [114.154, 22.2765, 114.1695, 22.2865],
    center: [114.1618, 22.2812],
    graphUrl: '/data/central_admiralty/graph.json',
    buildingsUrl: '/data/central_admiralty/buildings.json',
    defaultOriginIdx: 0, // IFC Mall
    defaultDestIdx: 5, // Pacific Place
    landmarks: [
      {
        id: 'ca-ifc',
        name: 'IFC Mall (Central)',
        sublabel: '國際金融中心商場 · Hong Kong Station',
        lon: 114.1581,
        lat: 22.2852,
        source: 'local',
      },
      {
        id: 'ca-exchange',
        name: 'Exchange Square',
        sublabel: '交易廣場 · Connaught Place',
        lon: 114.1578,
        lat: 22.2836,
        source: 'local',
      },
      {
        id: 'ca-landmark',
        name: 'The Landmark',
        sublabel: '置地廣場 · Des Voeux Rd Central',
        lon: 114.1579,
        lat: 22.2816,
        source: 'local',
      },
      {
        id: 'ca-central-mtr',
        name: 'Central MTR (Statue Sq)',
        sublabel: '中環站 · Chater Rd',
        lon: 114.1596,
        lat: 22.2811,
        source: 'local',
      },
      {
        id: 'ca-hsbc',
        name: 'HSBC Main Building',
        sublabel: '滙豐總行大廈 · Queen’s Rd Central',
        lon: 114.1594,
        lat: 22.2801,
        source: 'local',
      },
      {
        id: 'ca-pacific-place',
        name: 'Pacific Place',
        sublabel: '太古廣場 · Admiralty',
        lon: 114.1653,
        lat: 22.2775,
        source: 'local',
      },
      {
        id: 'ca-admiralty-mtr',
        name: 'Admiralty MTR (Queensway)',
        sublabel: '金鐘站 · 金鐘廊',
        lon: 114.1654,
        lat: 22.2791,
        source: 'local',
      },
      {
        id: 'ca-hk-park',
        name: 'Hong Kong Park',
        sublabel: '香港公園 · Cotton Tree Dr',
        lon: 114.1613,
        lat: 22.2774,
        source: 'local',
      },
      {
        id: 'ca-star-ferry',
        name: 'Central Star Ferry Pier',
        sublabel: '中環天星碼頭 · Pier 7',
        lon: 114.1612,
        lat: 22.2861,
        source: 'local',
      },
    ],
  },

  causeway_bay_wanchai: {
    id: 'causeway_bay_wanchai',
    name: 'Causeway Bay / Wan Chai',
    shortName: 'CWB / WC',
    bbox: [114.1715, 22.2755, 114.1885, 22.2845],
    center: [114.1802, 22.2798],
    graphUrl: '/data/causeway_bay_wanchai/graph.json',
    buildingsUrl: '/data/causeway_bay_wanchai/buildings.json',
    defaultOriginIdx: 0, // Wan Chai MTR
    defaultDestIdx: 4, // Hysan Place
    landmarks: [
      {
        id: 'cw-wanchai-mtr',
        name: 'Wan Chai MTR (Exit A4)',
        sublabel: '灣仔站 · O’Brien Rd Footbridge',
        lon: 114.1732,
        lat: 22.2776,
        source: 'local',
      },
      {
        id: 'cw-hkcec',
        name: 'HK Convention & Exhibition Centre',
        sublabel: '香港會議展覽中心 · Wan Chai North',
        lon: 114.1732,
        lat: 22.2833,
        source: 'local',
      },
      {
        id: 'cw-immigration',
        name: 'Immigration Tower / Central Plaza',
        sublabel: '入境事務大樓 · 中環廣場',
        lon: 114.1737,
        lat: 22.2798,
        source: 'local',
      },
      {
        id: 'cw-times-sq',
        name: 'Times Square',
        sublabel: '時代廣場 · Matheson St',
        lon: 114.1823,
        lat: 22.2782,
        source: 'local',
      },
      {
        id: 'cw-hysan',
        name: 'Hysan Place',
        sublabel: '希慎廣場 · Hennessy Rd',
        lon: 114.1838,
        lat: 22.2798,
        source: 'local',
      },
      {
        id: 'cw-sogo',
        name: 'SOGO Causeway Bay',
        sublabel: '崇光百貨 · East Point Rd',
        lon: 114.1846,
        lat: 22.2804,
        source: 'local',
      },
      {
        id: 'cw-lee-garden',
        name: 'Lee Garden One',
        sublabel: '利園一期 · Hysan Ave',
        lon: 114.1848,
        lat: 22.2783,
        source: 'local',
      },
      {
        id: 'cw-victoria-park',
        name: 'Victoria Park',
        sublabel: '維多利亞公園 · Causeway Bay',
        lon: 114.1875,
        lat: 22.2823,
        source: 'local',
      },
    ],
  },

  tsim_sha_tsui: {
    id: 'tsim_sha_tsui',
    name: 'Tsim Sha Tsui (Kowloon)',
    shortName: 'TST',
    bbox: [114.1655, 22.293, 114.1785, 22.3025],
    center: [114.172, 22.2975],
    graphUrl: '/data/tsim_sha_tsui/graph.json',
    buildingsUrl: '/data/tsim_sha_tsui/buildings.json',
    defaultOriginIdx: 0, // Star Ferry Pier
    defaultDestIdx: 4, // K11 Art Mall
    landmarks: [
      {
        id: 'tst-star-ferry',
        name: 'TST Star Ferry Pier',
        sublabel: '尖沙咀天星碼頭 · Harbourfront',
        lon: 114.1688,
        lat: 22.2938,
        source: 'local',
      },
      {
        id: 'tst-harbour-city',
        name: 'Harbour City (Ocean Centre)',
        sublabel: '海港城 · Canton Rd',
        lon: 114.1685,
        lat: 22.2962,
        source: 'local',
      },
      {
        id: 'tst-k11-musea',
        name: 'K11 MUSEA',
        sublabel: 'Victoria Dockside · Salisbury Rd',
        lon: 114.1743,
        lat: 22.2943,
        source: 'local',
      },
      {
        id: 'tst-isquare',
        name: 'iSQUARE / TST MTR',
        sublabel: '國際廣場 · 尖沙咀站',
        lon: 114.172,
        lat: 22.2968,
        source: 'local',
      },
      {
        id: 'tst-k11-art',
        name: 'K11 Art Mall',
        sublabel: 'K11 購物藝術館 · Hanoi Rd',
        lon: 114.1737,
        lat: 22.2977,
        source: 'local',
      },
      {
        id: 'tst-east-mtr',
        name: 'East Tsim Sha Tsui MTR',
        sublabel: '尖東站 · Middle Rd Subway',
        lon: 114.1753,
        lat: 22.2957,
        source: 'local',
      },
      {
        id: 'tst-the-one',
        name: 'The ONE',
        sublabel: 'Nathan Rd · Granville Rd',
        lon: 114.1724,
        lat: 22.2998,
        source: 'local',
      },
      {
        id: 'tst-kowloon-park',
        name: 'Kowloon Park',
        sublabel: '九龍公園 · Haiphong Rd',
        lon: 114.1704,
        lat: 22.3002,
        source: 'local',
      },
    ],
  },
};

export const DISTRICT_LIST: DistrictConfig[] = Object.values(DISTRICTS);
