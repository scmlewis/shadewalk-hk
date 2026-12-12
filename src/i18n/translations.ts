export type Locale = 'en' | 'zh-HK';

export interface Translations {
  appName: string;
  searchPlaceholder: string;
  searchFromPlaceholder: string;
  searchToPlaceholder: string;
  fromLabel: string;
  toLabel: string;
  myLocation: string;
  useMyLocation: string;
  locatingGps: string;
  gpsOutsideHk: string;
  gpsUnavailable: string;
  dropPinOnMap: string;
  tapMapPromptOrigin: string;
  tapMapPromptDest: string;
  cancel: string;
  searchingAddresses: string;
  noSearchResults: string;
  regionAll: string;
  regionHkIsland: string;
  regionKowloon: string;
  regionNewTerritories: string;
  shadedRoute: string;
  fastestRoute: string;
  acRoof: string;
  bldgShade: string;
  sun: string;
  ac: string;
  roof: string;
  shade: string;
  fast: string;
  maxAc: string;
  stepsBtn: (count: number) => string;
  share: string;
  copied: string;
  minUnit: string;
  tradeoffBoost: (extraMin: number, basePct: number, shadedPct: number) => string;
  tradeoffOptimal: (pct: number, timeStr: string) => string;
  peekSummary: (min: number, distM: number, shadedPct: number, basePct: number) => string;
  stitchingTiles: string;
  noWalkablePath: string;
  now: string;
  today: string;
  summerSolstice: string;
  equinox: string;
  winterSolstice: string;
  shadows3d: string;
  heatBoost: string;
  heatActive: (mult: number) => string;
  stepFree: string;
  network: string;
  allLevels: string;
  ground: string;
  stepEscalator: (lvl: string) => string;
  stepStairs: (lvl: string) => string;
  stepLift: (lvl: string) => string;
  stepIndoor: (lvl: string) => string;
  stepCovered: (lvl: string) => string;
  stepBldgShaded: (lvl: string) => string;
  stepExposed: (lvl: string) => string;
  pinnedAt: (lat: number, lon: number) => string;
  nightLabel: string;
  recentPlaces: string;
  startWalk: string;
  stopWalk: string;
  remainingText: (min: number, distM: number) => string;
  offlineBadge: string;
}

export const TRANSLATIONS: Record<Locale, Translations> = {
  en: {
    appName: 'ShadeWalk HK',
    searchPlaceholder: 'Search anywhere in Hong Kong (EN / 中文)…',
    searchFromPlaceholder: 'Choose starting point (EN / 中文)…',
    searchToPlaceholder: 'Choose destination (EN / 中文)…',
    fromLabel: 'From',
    toLabel: 'To',
    myLocation: 'My Location',
    useMyLocation: 'Use My Location',
    locatingGps: 'Getting GPS location…',
    gpsOutsideHk: 'Current GPS is outside Hong Kong bounds.',
    gpsUnavailable: 'Unable to access GPS location.',
    dropPinOnMap: 'Drop pin on map',
    tapMapPromptOrigin: 'Tap map to set starting point (A)',
    tapMapPromptDest: 'Tap map to set destination (B)',
    cancel: 'Cancel',
    searchingAddresses: 'Searching Hong Kong addresses…',
    noSearchResults: 'No Hong Kong addresses matched your search.',
    regionAll: 'All HK',
    regionHkIsland: 'HK Island',
    regionKowloon: 'Kowloon',
    regionNewTerritories: 'New Territories',
    shadedRoute: 'Shaded / AC',
    fastestRoute: 'Fastest',
    acRoof: 'AC/Roof',
    bldgShade: 'Shade',
    sun: 'Sun',
    ac: 'AC',
    roof: 'Roof',
    shade: 'Shade',
    fast: 'Fast',
    maxAc: 'Max AC',
    stepsBtn: (n) => `Steps (${n})`,
    share: 'Share',
    copied: 'Copied',
    minUnit: 'min',
    tradeoffBoost: (extra, base, shaded) =>
      `+${extra} min → ${base}% to ${shaded}% shade`,
    tradeoffOptimal: (pct, timeStr) => `${pct}% shaded (${timeStr} HKT)`,
    peekSummary: (min, dist, shaded, base) =>
      `${min} min (${dist} m) · ${shaded}% shade vs ${base}%`,
    stitchingTiles: 'Loading Hong Kong 3D route…',
    noWalkablePath:
      'No walkable path between these points (e.g. across Victoria Harbour).',
    now: 'Now',
    today: 'Today',
    summerSolstice: 'Jun 21',
    equinox: 'Sep 22',
    winterSolstice: 'Dec 21',
    shadows3d: '3D Shadows',
    heatBoost: 'Heat Boost',
    heatActive: (m) => `Heat ${m}×`,
    stepFree: 'Step-Free',
    network: 'Network',
    allLevels: 'All',
    ground: 'Ground',
    stepEscalator: (lvl) => `Take escalator to ${lvl}`,
    stepStairs: (lvl) => `Take stairs to ${lvl}`,
    stepLift: (lvl) => `Take lift to ${lvl}`,
    stepIndoor: (lvl) => `Indoor AC walkway (${lvl})`,
    stepCovered: (lvl) => `Covered walkway (${lvl})`,
    stepBldgShaded: (lvl) => `Skyscraper-shaded street (${lvl})`,
    stepExposed: (lvl) => `Sun-exposed street (${lvl})`,
    pinnedAt: (lat, lon) => `Pinned (${lat.toFixed(4)}, ${lon.toFixed(4)})`,
    nightLabel: 'Night',
    recentPlaces: 'Recent',
    startWalk: 'Walk',
    stopWalk: 'Stop',
    remainingText: (min, dist) => `Live · ${min} min (${dist} m) left`,
    offlineBadge: 'Offline',
  },

  'zh-HK': {
    appName: '香港遮蔭行',
    searchPlaceholder: '搜尋全港地點（中文 / EN）…',
    searchFromPlaceholder: '輸入起點（中文 / EN）…',
    searchToPlaceholder: '輸入目的地（中文 / EN）…',
    fromLabel: '起點',
    toLabel: '終點',
    myLocation: '我的位置',
    useMyLocation: '使用我的位置',
    locatingGps: '正在定位…',
    gpsOutsideHk: '目前位置超出香港範圍。',
    gpsUnavailable: '無法取得 GPS 定位。',
    dropPinOnMap: '在地圖上點選位置',
    tapMapPromptOrigin: '點選地圖設定起點 (A)',
    tapMapPromptDest: '點選地圖設定終點 (B)',
    cancel: '取消',
    searchingAddresses: '正在搜尋香港地址…',
    noSearchResults: '找不到相符的香港地址。',
    regionAll: '全港',
    regionHkIsland: '港島',
    regionKowloon: '九龍',
    regionNewTerritories: '新界',
    shadedRoute: '遮蔭 / 冷氣',
    fastestRoute: '最快路線',
    acRoof: '冷氣/有蓋',
    bldgShade: '大廈陰影',
    sun: '日曬',
    ac: '冷氣',
    roof: '有蓋',
    shade: '陰影',
    fast: '最快',
    maxAc: '最多冷氣',
    stepsBtn: (n) => `路線 (${n})`,
    share: '分享',
    copied: '已複製',
    minUnit: '分鐘',
    tradeoffBoost: (extra, base, shaded) =>
      `多行 ${extra} 分鐘 → 遮蔭由 ${base}% 升至 ${shaded}%`,
    tradeoffOptimal: (pct, timeStr) => `遮蔭率 ${pct}%（香港時間 ${timeStr}）`,
    peekSummary: (min, dist, shaded, base) =>
      `${min} 分鐘（${dist} 米）· 遮蔭 ${shaded}%（對比 ${base}%）`,
    stitchingTiles: '正在載入香港 3D 路線…',
    noWalkablePath: '兩點之間沒有可步行的路徑（例如隔海）。',
    now: '現在',
    today: '今日',
    summerSolstice: '夏至 6/21',
    equinox: '秋分 9/22',
    winterSolstice: '冬至 12/21',
    shadows3d: '3D 陰影',
    heatBoost: '酷熱加強',
    heatActive: (m) => `酷熱 ${m}×`,
    stepFree: '無障礙 (避樓梯)',
    network: '行人網絡',
    allLevels: '全部',
    ground: '地面',
    stepEscalator: (lvl) => `乘扶手電梯往 ${lvl}`,
    stepStairs: (lvl) => `行樓梯往 ${lvl}`,
    stepLift: (lvl) => `乘升降機往 ${lvl}`,
    stepIndoor: (lvl) => `室內冷氣通道（${lvl}）`,
    stepCovered: (lvl) => `有蓋行人道（${lvl}）`,
    stepBldgShaded: (lvl) => `大廈陰影街道（${lvl}）`,
    stepExposed: (lvl) => `無遮擋日曬街道（${lvl}）`,
    pinnedAt: (lat, lon) => `已標記（${lat.toFixed(4)}, ${lon.toFixed(4)}）`,
    nightLabel: '夜間',
    recentPlaces: '最近地點',
    startWalk: '導航',
    stopWalk: '結束',
    remainingText: (min, dist) => `實時導航 · 剩餘 ${min} 分鐘（${dist} 米）`,
    offlineBadge: '離線',
  },
};

export function getInitialLocale(): Locale {
  if (typeof window === 'undefined') return 'en';
  const saved = window.localStorage.getItem('shadewalk-locale');
  if (saved === 'en' || saved === 'zh-HK') return saved;
  const nav = navigator.language.toLowerCase();
  if (nav.startsWith('zh')) return 'zh-HK';
  return 'en';
}
