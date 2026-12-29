export type Locale = 'en' | 'zh-HK';

export interface Translations {
  appName: string;
  pageTitle: string;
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
  balancedMode: string;
  shadedMode: string;
  maxAc: string;
  sectionSeason: string;
  sectionRouting: string;
  sectionLayers: string;
  routePreference: string;
  moreOptions: string;
  stepsBtn: (count: number) => string;
  share: string;
  copied: string;
  minUnit: string;
  formatDistance: (meters: number) => string;
  formatFloor: (level: number) => string;
  formatCompass: (dir: string) => string;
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
  rainMode: string;
  rainBannerText: (mm: number) => string;
  enableStayDry: string;
  stayDryActive: string;
  bestTimeTitle: string;
  leaveNow: string;
  leaveOffset: (mins: number) => string;
  bestTag: string;
  dryLabel: string;
  formatWarning: (code: string, fallback: string) => string;
  darkMode: string;
  lightMode: string;
  lateNightNotice: string;
  stepFree: string;
  network: string;
  allLevels: string;
  stepEscalator: (lvl: string) => string;
  stepStairs: (lvl: string) => string;
  stepLift: (lvl: string) => string;
  stepIndoor: (lvl: string) => string;
  stepCovered: (lvl: string) => string;
  stepBldgShaded: (lvl: string) => string;
  stepExposed: (lvl: string) => string;
  pinnedAt: (lat: number, lon: number) => string;
  nightLabel: string;
  previewSun: string;
  recentPlaces: string;
  startWalk: string;
  stopWalk: string;
  remainingText: (min: number, distM: number) => string;
  offlineBadge: string;
  ariaSwap: string;
  ariaClose: string;
  ariaOptions: string;
  ariaDarkMode: string;
  ariaSwitchLang: string;
  ariaExpandSheet: string;
  ariaCollapseSheet: string;
  ariaPlaySun: string;
  ariaPauseSun: string;
  ariaShadePriority: string;
  ariaTimeOfDay: string;
  ariaCustomDate: string;
}

const COMPASS_ZH: Record<string, string> = {
  N: '北',
  NE: '東北',
  E: '東',
  SE: '東南',
  S: '南',
  SW: '西南',
  W: '西',
  NW: '西北',
};

function fmtDistEn(meters: number): string {
  if (meters >= 1000) return `${(meters / 1000).toFixed(1)} km`;
  return `${Math.round(meters)} m`;
}

function fmtDistZh(meters: number): string {
  if (meters >= 1000) return `${(meters / 1000).toFixed(1)} 公里`;
  return `${Math.round(meters)} 米`;
}

export const TRANSLATIONS: Record<Locale, Translations> = {
  en: {
    appName: 'ShadeWalk HK',
    pageTitle: 'ShadeWalk HK — Shade & AC Walking Routes',
    searchPlaceholder: 'Search anywhere in Hong Kong (EN / 中文)…',
    searchFromPlaceholder: 'Starting point (EN / 中文)…',
    searchToPlaceholder: 'Destination (EN / 中文)…',
    fromLabel: 'From',
    toLabel: 'To',
    myLocation: 'My Location',
    useMyLocation: 'Use My Location',
    locatingGps: 'Locating…',
    gpsOutsideHk: 'Your current GPS location is outside Hong Kong.',
    gpsUnavailable: 'Unable to access GPS location.',
    dropPinOnMap: 'Drop pin on map',
    tapMapPromptOrigin: 'Tap the map to set starting point (A)',
    tapMapPromptDest: 'Tap the map to set destination (B)',
    cancel: 'Cancel',
    searchingAddresses: 'Searching Hong Kong addresses…',
    noSearchResults: 'No matching Hong Kong addresses found.',
    regionAll: 'All HK',
    regionHkIsland: 'HK Island',
    regionKowloon: 'Kowloon',
    regionNewTerritories: 'New Territories',
    shadedRoute: 'Shaded / AC',
    fastestRoute: 'Fastest',
    acRoof: 'AC / Roof',
    bldgShade: 'Shade',
    sun: 'Sun',
    ac: 'AC',
    roof: 'Roof',
    shade: 'Shade',
    fast: 'Faster',
    balancedMode: 'Balanced',
    shadedMode: 'Shaded',
    maxAc: 'Max AC',
    sectionSeason: 'Season & Date',
    sectionRouting: 'Routing Preferences',
    sectionLayers: 'Map Layers',
    routePreference: 'Shade preference',
    moreOptions: 'Options',
    stepsBtn: (n) => `Steps (${n})`,
    share: 'Share route',
    copied: 'Link copied',
    minUnit: 'min',
    formatDistance: fmtDistEn,
    formatFloor: (lvl) => {
      if (lvl === 0) return 'Ground';
      if (lvl > 0) return `L${lvl}`;
      return `B${Math.abs(lvl)}`;
    },
    formatCompass: (dir) => dir,
    tradeoffBoost: (extra, base, shaded) =>
      extra <= 0
        ? `Same time · ${base}% → ${shaded}% shade`
        : `+${extra} min · ${base}% → ${shaded}% shade`,
    tradeoffOptimal: (pct, timeStr) => `${pct}% shaded · ${timeStr} HKT`,
    peekSummary: (min, dist, shaded, base) =>
      `${min} min (${fmtDistEn(dist)}) · ${shaded}% shade vs ${base}%`,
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
    rainMode: 'Stay Dry',
    rainBannerText: (mm) =>
      mm > 0 ? `Rain detected (up to ${mm} mm)` : 'Active rain or storm warning',
    enableStayDry: 'Stay Dry',
    stayDryActive: 'Stay Dry On',
    bestTimeTitle: 'Best time to leave',
    leaveNow: 'Now',
    leaveOffset: (m) => `+${m}m`,
    bestTag: 'Best',
    dryLabel: 'dry',
    formatWarning: (_code, fallback) => fallback,
    darkMode: 'Dark',
    lightMode: 'Light',
    lateNightNotice: 'Late night: some indoor mall shortcuts may be closed (23:00–07:00).',
    stepFree: 'Step-Free',
    network: 'Walkways',
    allLevels: 'All',
    stepEscalator: (lvl) => `Escalator to ${lvl}`,
    stepStairs: (lvl) => `Stairs to ${lvl}`,
    stepLift: (lvl) => `Lift to ${lvl}`,
    stepIndoor: (lvl) => `Indoor AC walkway (${lvl})`,
    stepCovered: (lvl) => `Covered walkway (${lvl})`,
    stepBldgShaded: (lvl) => `Building-shaded street (${lvl})`,
    stepExposed: (lvl) => `Sunlit street (${lvl})`,
    pinnedAt: (lat, lon) => `Pinned (${lat.toFixed(3)}, ${lon.toFixed(3)})`,
    nightLabel: 'Night',
    previewSun: 'Preview 2 PM',
    recentPlaces: 'Recent',
    startWalk: 'Walk',
    stopWalk: 'Stop',
    remainingText: (min, dist) =>
      `Live · ${min} min (${fmtDistEn(dist)}) left`,
    offlineBadge: 'Offline',
    ariaSwap: 'Swap starting point and destination',
    ariaClose: 'Close panel',
    ariaOptions: 'Sun, time and map options',
    ariaDarkMode: 'Toggle dark mode',
    ariaSwitchLang: 'Switch language to Traditional Chinese',
    ariaExpandSheet: 'Expand route details',
    ariaCollapseSheet: 'Collapse route details',
    ariaPlaySun: 'Play sun time-lapse',
    ariaPauseSun: 'Pause sun time-lapse',
    ariaShadePriority: 'Shade priority',
    ariaTimeOfDay: 'Hong Kong time of day',
    ariaCustomDate: 'Select date',
  },

  'zh-HK': {
    appName: '香港遮蔭行',
    pageTitle: '香港遮蔭行 — 全港冷氣及遮蔭步行路線',
    searchPlaceholder: '搜尋全港地點（中文 / EN）…',
    searchFromPlaceholder: '輸入起點（中文 / EN）…',
    searchToPlaceholder: '輸入目的地（中文 / EN）…',
    fromLabel: '起點',
    toLabel: '終點',
    myLocation: '我的位置',
    useMyLocation: '使用我的位置',
    locatingGps: '定位中…',
    gpsOutsideHk: '目前位置超出香港範圍。',
    gpsUnavailable: '未能取得 GPS 定位。',
    dropPinOnMap: '地圖點選位置',
    tapMapPromptOrigin: '點選地圖設定起點 (A)',
    tapMapPromptDest: '點選地圖設定終點 (B)',
    cancel: '取消',
    searchingAddresses: '正在搜尋香港地址…',
    noSearchResults: '找不到相符的香港地址。',
    regionAll: '全港',
    regionHkIsland: '港島',
    regionKowloon: '九龍',
    regionNewTerritories: '新界',
    shadedRoute: '遮蔭冷氣',
    fastestRoute: '最快路線',
    acRoof: '有蓋/冷氣',
    bldgShade: '陰影',
    sun: '日曬',
    ac: '冷氣',
    roof: '有蓋',
    shade: '陰影',
    fast: '求快',
    balancedMode: '均衡',
    shadedMode: '避曬',
    maxAc: '最多冷氣',
    sectionSeason: '季節與日期',
    sectionRouting: '路線偏好',
    sectionLayers: '地圖圖層',
    routePreference: '避曬程度',
    moreOptions: '選項',
    stepsBtn: (n) => `步程 (${n})`,
    share: '分享路線',
    copied: '已複製連結',
    minUnit: '分鐘',
    formatDistance: fmtDistZh,
    formatFloor: (lvl) => {
      if (lvl === 0) return '地面';
      if (lvl > 0) return `${lvl}樓`;
      return `地庫 B${Math.abs(lvl)}`;
    },
    formatCompass: (dir) => COMPASS_ZH[dir] ?? dir,
    tradeoffBoost: (extra, base, shaded) =>
      extra <= 0
        ? `同等步程 · 遮蔭 ${base}% → ${shaded}%`
        : `多行 ${extra} 分鐘 · 遮蔭 ${base}% → ${shaded}%`,
    tradeoffOptimal: (pct, timeStr) => `總遮蔭 ${pct}% · 香港時間 ${timeStr}`,
    peekSummary: (min, dist, shaded, base) =>
      `${min} 分鐘（${fmtDistZh(dist)}）· 遮蔭 ${shaded}%（對比 ${base}%）`,
    stitchingTiles: '正在載入全港 3D 路線…',
    noWalkablePath: '此兩點無法直接步行前往（如隔維港或無行人通道）。',
    now: '現在',
    today: '今日',
    summerSolstice: '夏至 6/21',
    equinox: '秋分 9/22',
    winterSolstice: '冬至 12/21',
    shadows3d: '3D 陰影',
    heatBoost: '避曬加強',
    heatActive: (m) => `避曬 ${m}×`,
    rainMode: '避雨模式',
    rainBannerText: (mm) =>
      mm > 0 ? `偵測到降雨（最高 ${mm} 毫米）` : '現正生效暴雨或雷暴警告',
    enableStayDry: '開啟避雨',
    stayDryActive: '避雨已開',
    bestTimeTitle: '最佳出發時間',
    leaveNow: '現在',
    leaveOffset: (m) => `+${m}分`,
    bestTag: '最佳',
    dryLabel: '有蓋',
    formatWarning: (code, fallback) => {
      const map: Record<string, string> = {
        WHOT: '酷熱天氣警告',
        WCOLD: '寒冷天氣警告',
        WFROST: '霜凍警告',
        WTS: '雷暴警告',
        WRAINA: '黃色暴雨警告',
        WRAINR: '紅色暴雨警告',
        WRAINB: '黑色暴雨警告',
        TC1: '一號戒備信號',
        TC3: '三號強風信號',
        TC8NE: '八號東北烈風信號',
        TC8SE: '八號東南烈風信號',
        TC8NW: '八號西北烈風信號',
        TC8SW: '八號西南烈風信號',
        TC9: '九號烈風或暴風風力增強信號',
        TC10: '十號颶風信號',
      };
      return map[code] ?? fallback;
    },
    darkMode: '深色',
    lightMode: '淺色',
    lateNightNotice: '深夜時段：部分商場室內通道可能已關閉（23:00–07:00）。',
    stepFree: '無障礙（免樓梯）',
    network: '行人網絡',
    allLevels: '全部',
    stepEscalator: (lvl) => `乘扶手電梯往 ${lvl}`,
    stepStairs: (lvl) => `經樓梯往 ${lvl}`,
    stepLift: (lvl) => `乘升降機往 ${lvl}`,
    stepIndoor: (lvl) => `室內冷氣通道（${lvl}）`,
    stepCovered: (lvl) => `有蓋通道（${lvl}）`,
    stepBldgShaded: (lvl) => `樓宇遮蔭街道（${lvl}）`,
    stepExposed: (lvl) => `露天街道（${lvl}）`,
    pinnedAt: (lat, lon) => `自選地點（${lat.toFixed(3)}, ${lon.toFixed(3)}）`,
    nightLabel: '夜間',
    previewSun: '預覽 14:00',
    recentPlaces: '最近地點',
    startWalk: '開始行',
    stopWalk: '停止',
    remainingText: (min, dist) =>
      `實時導航 · 餘下 ${min} 分鐘（${fmtDistZh(dist)}）`,
    offlineBadge: '離線',
    ariaSwap: '互換起點與終點',
    ariaClose: '關閉面板',
    ariaOptions: '太陽、時間及地圖選項',
    ariaDarkMode: '切換深淺色模式',
    ariaSwitchLang: '切換至英文',
    ariaExpandSheet: '展開路線詳情',
    ariaCollapseSheet: '收起路線詳情',
    ariaPlaySun: '播放太陽陰影縮時',
    ariaPauseSun: '暫停太陽陰影縮時',
    ariaShadePriority: '遮蔭優先程度',
    ariaTimeOfDay: '香港時間',
    ariaCustomDate: '選擇日期',
  },
};

export function getInitialLocale(): Locale {
  if (typeof window === 'undefined') return 'en';
  try {
    const saved = window.localStorage.getItem('shadewalk-locale');
    if (saved === 'en' || saved === 'zh-HK') return saved;
  } catch {
    // Ignore storage access errors in restricted WebViews / private mode
  }
  const nav = navigator.language.toLowerCase();
  if (nav.startsWith('zh')) return 'zh-HK';
  return 'en';
}
