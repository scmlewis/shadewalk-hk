import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Accessibility,
  AlertTriangle,
  ArrowRight,
  ArrowUpDown,
  Building2,
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  CloudRain,
  Crosshair,
  Eye,
  EyeOff,
  Flame,
  History,
  Landmark,
  Layers,
  LocateFixed,
  MapPin,
  Moon,
  Navigation,
  Pause,
  Play,
  Search,
  Share2,
  Ship,
  ShoppingBag,
  SlidersHorizontal,
  Square,
  Sun,
  Thermometer,
  TrainFront,
  Trees,
  WifiOff,
  X,
} from 'lucide-react';
import {
  ShadeMap,
  type FocusedRoute,
  type PickMode,
  type ThemeMode,
} from './components/ShadeMap';
import {
  directoryToSuggestions,
  HK_BOUNDS,
  HK_DIRECTORY,
  type HkRegion,
} from './config/hkHubs';
import {
  getInitialLocale,
  TRANSLATIONS,
  type Locale,
  type Translations,
} from './i18n/translations';
import {
  formatMinutesAsTime,
  getCurrentHktMinutes,
  haversineMeters,
} from './routing/engine';
import type {
  DepartureForecastSlot,
  DualRouteResponse,
  RouteRequestPoint,
  RouteResult,
} from './routing/types';
import { RoutingWorkerClient } from './routing/workerClient';
import {
  fetchHkoWeather,
  searchHkPlaces,
  type HkoWeather,
  type PlaceSuggestion,
  type PoiCategory,
} from './services/hkApis';
import {
  loadHkPoiIndex,
  mergePlaceResults,
  type HkPoiIndex,
} from './services/poiSearch';
import type { BuildingDataset } from './types/buildings';
import type { CoverType, RoutingGraph } from './types/graph';
import type { TileManifest } from './types/tiles';
import {
  parseRoutingGraph,
  type ParsedGraphData,
} from './utils/graphGeoJson';
import {
  computeEnvMultiplier,
  getSeasonPresets,
  getSolarContext,
  getTodayHktDateString,
} from './utils/sunContext';

interface SelectedEndpoint extends RouteRequestPoint {
  displayName: string;
  /** Optional directory ID so switching EN <-> zh-HK updates landmark name cleanly */
  landmarkId?: string;
  isMyLocation?: boolean;
}

type ActiveField = 'origin' | 'destination';

function safeStorageGet(key: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeStorageSet(key: string, value: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

function getInitialTheme(): ThemeMode {
  if (typeof window === 'undefined') return 'light';
  const saved = safeStorageGet('shadewalk-theme');
  if (saved === 'light' || saved === 'dark') return saved;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light';
}

interface GroupedStep {
  id: string;
  visualType: 'indoor' | 'covered' | 'building-shaded' | 'exposed';
  level: number;
  mode: string;
  distanceM: number;
  label: string;
  coordinates: [number, number][];
}

function groupRouteSteps(
  route: RouteResult | null,
  t: Translations,
): GroupedStep[] {
  if (!route || route.segments.length === 0) return [];
  const steps: GroupedStep[] = [];

  for (const seg of route.segments) {
    const visualType: GroupedStep['visualType'] =
      seg.type === 'exposed' && seg.shadowFraction >= 0.5
        ? 'building-shaded'
        : seg.type;

    const prev = steps[steps.length - 1];
    if (
      prev &&
      prev.visualType === visualType &&
      prev.level === seg.vLevel &&
      prev.mode === seg.mode &&
      seg.mode === 'walk'
    ) {
      prev.distanceM += seg.len;
      prev.coordinates.push(...seg.coordinates.slice(1));
      continue;
    }

    const lvlStr = t.formatFloor(seg.vLevel);
    let label: string;
    if (seg.mode === 'escalator') label = t.stepEscalator(lvlStr);
    else if (seg.mode === 'stairs') label = t.stepStairs(lvlStr);
    else if (seg.mode === 'lift') label = t.stepLift(lvlStr);
    else if (visualType === 'indoor') label = t.stepIndoor(lvlStr);
    else if (visualType === 'covered') label = t.stepCovered(lvlStr);
    else if (visualType === 'building-shaded') label = t.stepBldgShaded(lvlStr);
    else label = t.stepExposed(lvlStr);

    steps.push({
      id: `${seg.edgeId}-${steps.length}`,
      visualType,
      level: seg.vLevel,
      mode: seg.mode,
      distanceM: seg.len,
      label,
      coordinates: [...seg.coordinates],
    });
  }

  return steps;
}

function isValidPlaceSuggestion(item: unknown): item is PlaceSuggestion {
  if (!item || typeof item !== 'object') return false;
  const p = item as Record<string, unknown>;
  return (
    typeof p.id === 'string' &&
    typeof p.name === 'string' &&
    p.name.length > 0 &&
    p.name.length <= 160 &&
    typeof p.sublabel === 'string' &&
    typeof p.lon === 'number' &&
    Number.isFinite(p.lon) &&
    p.lon >= HK_BOUNDS[0] &&
    p.lon <= HK_BOUNDS[2] &&
    typeof p.lat === 'number' &&
    Number.isFinite(p.lat) &&
    p.lat >= HK_BOUNDS[1] &&
    p.lat <= HK_BOUNDS[3] &&
    (p.source === 'local' || p.source === 'poi' || p.source === 'als')
  );
}

function loadRecentPlaces(): PlaceSuggestion[] {
  try {
    const raw = safeStorageGet('shadewalk-recents');
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isValidPlaceSuggestion).slice(0, 5);
  } catch {
    return [];
  }
}

function computeRemainingOnRoute(
  route: RouteResult | null,
  userLoc: [number, number] | null,
): { distM: number; min: number } | null {
  if (!route || !userLoc || route.segments.length === 0) return null;
  let bestSegIdx = 0;
  let bestDist = Infinity;

  for (let i = 0; i < route.segments.length; i++) {
    const pt = route.segments[i].coordinates[0];
    const d = haversineMeters(userLoc[0], userLoc[1], pt[0], pt[1]);
    if (d < bestDist) {
      bestDist = d;
      bestSegIdx = i;
    }
  }

  let remM = 0;
  for (let i = bestSegIdx; i < route.segments.length; i++) {
    remM += route.segments[i].len;
  }
  return {
    distM: Math.round(remM),
    min: Math.max(1, Math.round(remM / 1.25 / 60)),
  };
}

function resolveEndpointLabel(
  ep: SelectedEndpoint,
  locale: Locale,
  t: Translations,
): string {
  if (ep.isMyLocation) return t.myLocation;
  if (ep.landmarkId) {
    const found = HK_DIRECTORY.find((item) => item.id === ep.landmarkId);
    if (found) return locale === 'zh-HK' ? found.nameZh : found.nameEn;
  }
  return ep.displayName;
}

function readUrlInit() {
  if (typeof window === 'undefined') return null;
  const p = new URLSearchParams(window.location.search);
  const parsePair = (
    coordStr: string | null,
    name: string | null,
  ): SelectedEndpoint | null => {
    if (!coordStr) return null;
    const parts = coordStr.split(',');
    if (parts.length !== 2) return null;
    const lon = Number(parts[0]);
    const lat = Number(parts[1]);
    if (
      !Number.isFinite(lon) ||
      !Number.isFinite(lat) ||
      lon < HK_BOUNDS[0] ||
      lon > HK_BOUNDS[2] ||
      lat < HK_BOUNDS[1] ||
      lat > HK_BOUNDS[3]
    ) {
      return null;
    }
    const cleanName = name ? name.trim().slice(0, 80) : '';
    return {
      lon,
      lat,
      displayName: cleanName || `${lat.toFixed(4)}, ${lon.toFixed(4)}`,
    };
  };

  const rawPriority = p.get('p');
  const parsedPriority = rawPriority !== null ? Number(rawPriority) : NaN;
  const shadePriority = Number.isFinite(parsedPriority)
    ? Math.max(0, Math.min(3, parsedPriority))
    : null;

  const rawTime = p.get('t');
  const parsedTime = rawTime !== null ? Number(rawTime) : NaN;
  const timeMinutesHKT = Number.isFinite(parsedTime)
    ? Math.max(0, Math.min(1439, Math.round(parsedTime)))
    : null;

  const rawDate = p.get('date');
  const dateStr =
    rawDate && /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : null;

  return {
    origin: parsePair(p.get('a'), p.get('an')),
    dest: parsePair(p.get('b'), p.get('bn')),
    shadePriority,
    timeMinutesHKT,
    dateStr,
    avoidStairs: p.get('sf') === '1',
    rainMode: p.get('rain') === '1',
  };
}

function BrandMark() {
  return (
    <svg
      className="brand-mark"
      viewBox="0 0 28 28"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <rect width="28" height="28" rx="8" fill="currentColor" fillOpacity="0.1" />
      <circle cx="19.5" cy="8.5" r="3" fill="var(--c-sun)" />
      <path
        d="M7 20V10.5L13.5 7V20H7Z"
        fill="currentColor"
      />
      <path
        d="M13.5 13.5L21 17.5V20H13.5V13.5Z"
        fill="var(--c-shade)"
        fillOpacity="0.55"
      />
    </svg>
  );
}

function CategoryIcon({ category }: { category?: PoiCategory }) {
  switch (category) {
    case 'mtr':
      return <TrainFront className="icon-xs cat-icon cat-mtr" />;
    case 'mall':
      return <ShoppingBag className="icon-xs cat-icon cat-mall" />;
    case 'park':
      return <Trees className="icon-xs cat-icon cat-park" />;
    case 'pier':
      return <Ship className="icon-xs cat-icon cat-pier" />;
    case 'civic':
      return <Landmark className="icon-xs cat-icon cat-civic" />;
    default:
      return <Building2 className="icon-xs cat-icon cat-building" />;
  }
}

export function App() {
  const urlInit = useMemo(() => readUrlInit(), []);
  const workerRef = useRef<RoutingWorkerClient | null>(null);
  const poiIndexRef = useRef<HkPoiIndex | null>(null);
  const [workerReady, setWorkerReady] = useState(false);

  const [theme, setTheme] = useState<ThemeMode>(getInitialTheme);
  const [locale, setLocale] = useState<Locale>(getInitialLocale);
  const t = TRANSLATIONS[locale];

  const [routingPending, setRoutingPending] = useState<boolean>(false);
  const [stitchedBbox, setStitchedBbox] = useState<
    [number, number, number, number]
  >([114.15, 22.27, 114.175, 22.29]);

  const [graph, setGraph] = useState<ParsedGraphData | null>(null);
  const [buildings, setBuildings] = useState<BuildingDataset | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [weather, setWeather] = useState<HkoWeather | null>(null);

  // Unified mobile-first overlays (mutually exclusive top panels)
  const [tripEditorOpen, setTripEditorOpen] = useState(false);
  const [activeField, setActiveField] = useState<ActiveField>('destination');
  const [controlsOpen, setControlsOpen] = useState(false);
  const [timeDrawerOpen, setTimeDrawerOpen] = useState(false);
  const [sheetCollapsed, setSheetCollapsed] = useState(false);

  const [showShadows, setShowShadows] = useState(true);
  const [showNetwork, setShowNetwork] = useState(false);
  const [showSteps, setShowSteps] = useState(false);
  const [selectedStepId, setSelectedStepId] = useState<string | null>(null);
  const [walkingLive, setWalkingLive] = useState(false);
  const [isOffline, setIsOffline] = useState<boolean>(
    typeof navigator !== 'undefined' ? !navigator.onLine : false,
  );
  const [recentPlaces, setRecentPlaces] =
    useState<PlaceSuggestion[]>(loadRecentPlaces);
  const [copiedShare, setCopiedShare] = useState(false);
  const [levelFilter, setLevelFilter] = useState<number | 'all'>('all');
  const visibleCovers: Record<CoverType, boolean> = useMemo(
    () => ({ indoor: true, covered: true, exposed: true }),
    [],
  );

  // Default: IFC Mall -> Pacific Place
  const [origin, setOrigin] = useState<SelectedEndpoint>(() => {
    if (urlInit?.origin) return urlInit.origin;
    const def = HK_DIRECTORY[0];
    return {
      lon: def.lon,
      lat: def.lat,
      displayName: def.nameEn,
      landmarkId: def.id,
    };
  });
  const [destination, setDestination] = useState<SelectedEndpoint>(() => {
    if (urlInit?.dest) return urlInit.dest;
    const def = HK_DIRECTORY[1];
    return {
      lon: def.lon,
      lat: def.lat,
      displayName: def.nameEn,
      landmarkId: def.id,
    };
  });

  const [shadePriority, setShadePriority] = useState<number>(
    urlInit?.shadePriority !== null &&
      urlInit?.shadePriority !== undefined &&
      !Number.isNaN(urlInit.shadePriority)
      ? urlInit.shadePriority
      : 2.0,
  );
  const [timeMinutesHKT, setTimeMinutesHKT] = useState<number>(() =>
    urlInit?.timeMinutesHKT !== null &&
    urlInit?.timeMinutesHKT !== undefined &&
    !Number.isNaN(urlInit.timeMinutesHKT)
      ? urlInit.timeMinutesHKT
      : getCurrentHktMinutes(),
  );
  const [dateStr, setDateStr] = useState<string>(
    () => urlInit?.dateStr || getTodayHktDateString(),
  );
  const [heatBoost, setHeatBoost] = useState<boolean>(false);
  const [rainMode, setRainMode] = useState<boolean>(urlInit?.rainMode ?? false);
  const [avoidStairs, setAvoidStairs] = useState<boolean>(
    urlInit?.avoidStairs ?? false,
  );
  const [forecastSlots, setForecastSlots] = useState<DepartureForecastSlot[]>(
    [],
  );
  const [playingSun, setPlayingSun] = useState<boolean>(false);
  const [focusedRoute, setFocusedRoute] = useState<FocusedRoute>('shaded');
  const [pickMode, setPickMode] = useState<PickMode>('none');

  const seasonPresets = useMemo(() => getSeasonPresets(), []);

  // Unified search & regional directory state
  const [searchText, setSearchText] = useState('');
  const [dirRegion, setDirRegion] = useState<HkRegion>('all');
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>(() =>
    directoryToSuggestions(getInitialLocale(), 'all'),
  );
  const [searching, setSearching] = useState(false);

  const [routes, setRoutes] = useState<DualRouteResponse | null>(null);
  const [userLocation, setUserLocation] = useState<[number, number] | null>(
    null,
  );
  const [locating, setLocating] = useState(false);
  const [gpsStatusMsg, setGpsStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    safeStorageSet('shadewalk-theme', theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', theme === 'dark' ? '#0b0f14' : '#ecebe7');
    }
  }, [theme]);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.title = t.pageTitle;
    safeStorageSet('shadewalk-locale', locale);
  }, [locale, t.pageTitle]);

  // Track online/offline status (useful underground in HK MTR concourses)
  useEffect(() => {
    const goOnline = () => setIsOffline(false);
    const goOffline = () => setIsOffline(true);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  // Foreground Live Walking Mode (iOS PWA safe, stops cleanly on unmount/toggle)
  useEffect(() => {
    if (!walkingLive || !navigator.geolocation) return;
    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        setUserLocation([pos.coords.longitude, pos.coords.latitude]);
      },
      () => {
        setWalkingLive(false);
      },
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 10000 },
    );
    return () => {
      navigator.geolocation.clearWatch(watchId);
    };
  }, [walkingLive]);

  const midLat = (origin.lat + destination.lat) * 0.5;
  const midLon = (origin.lon + destination.lon) * 0.5;
  const mapCenter = useMemo<[number, number]>(
    () => [midLon, midLat],
    [midLon, midLat],
  );
  const solar = useMemo(
    () => getSolarContext(timeMinutesHKT, dateStr, midLat, midLon),
    [timeMinutesHKT, dateStr, midLat, midLon],
  );
  const envMultiplier = computeEnvMultiplier(solar, weather, heatBoost);
  const rawGraphRef = useRef<RoutingGraph | null>(null);
  const lastForecastKeyRef = useRef<string>('');
  const prevRouteDepsRef = useRef({
    shadePriority,
    timeMinutesHKT,
  });

  // Initialize Web Worker + load HK territory tile manifest + HKO weather
  useEffect(() => {
    let active = true;
    const client = new RoutingWorkerClient();
    workerRef.current = client;

    fetch('/data/tiles/manifest.json')
      .then((res) => {
        if (!res.ok) throw new Error(`manifest.json HTTP ${res.status}`);
        return res.json() as Promise<TileManifest>;
      })
      .then(async (m) => {
        if (!active) return;
        await client.initTiles(m);
        if (active) setWorkerReady(true);
      })
      .catch((err: unknown) => {
        if (active) {
          setError(
            err instanceof Error
              ? err.message
              : 'Failed to load HK tile manifest',
          );
        }
      });

    fetchHkoWeather().then((w) => {
      if (active && w) setWeather(w);
    });

    // Defer 20k POI index preload to browser idle time so initial map + route load gets full bandwidth
    let idleId: number | null = null;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
    const preloadPois = () => {
      loadHkPoiIndex().then((idx) => {
        if (active && idx) poiIndexRef.current = idx;
      });
    };
    const rIC = (
      window as unknown as {
        requestIdleCallback?: (
          cb: () => void,
          opts?: { timeout: number },
        ) => number;
        cancelIdleCallback?: (id: number) => void;
      }
    ).requestIdleCallback;
    const cIC = (
      window as unknown as { cancelIdleCallback?: (id: number) => void }
    ).cancelIdleCallback;

    if (typeof rIC === 'function') {
      idleId = rIC(preloadPois, { timeout: 1500 });
    } else {
      fallbackTimer = setTimeout(preloadPois, 900);
    }

    return () => {
      active = false;
      if (idleId !== null && typeof cIC === 'function') {
        cIC(idleId);
      }
      if (fallbackTimer !== null) clearTimeout(fallbackTimer);
      client.dispose();
      workerRef.current = null;
    };
  }, []);

  // Lazily parse raw stitched graph only when the user enables the walkway network overlay
  useEffect(() => {
    if (showNetwork && rawGraphRef.current && !graph) {
      setGraph(parseRoutingGraph(rawGraphRef.current));
    }
  }, [showNetwork, graph]);

  // Solar time-lapse playback
  useEffect(() => {
    if (!playingSun) return;
    const id = window.setInterval(() => {
      setTimeMinutesHKT((prev) => {
        const next = prev + 15;
        return next > 18 * 60 + 30 ? 7 * 60 + 30 : next;
      });
    }, 380);
    return () => window.clearInterval(id);
  }, [playingSun]);

  // Dynamically fetch & stitch HK tiles and run dual A* inside Web Worker
  useEffect(() => {
    const client = workerRef.current;
    if (!workerReady || !client) return;

    // Coalesce rapid slider drags (shade priority / time scrubber) with a 35ms debounce;
    // keep origin/destination/filter changes immediate (0ms).
    const prev = prevRouteDepsRef.current;
    const isSliderTick =
      prev.shadePriority !== shadePriority ||
      prev.timeMinutesHKT !== timeMinutesHKT;
    prevRouteDepsRef.current = { shadePriority, timeMinutesHKT };

    let cancelled = false;
    const run = () => {
      setRoutingPending(true);
      client
        .computeTiledDualRoutes({
          origin: { lon: origin.lon, lat: origin.lat },
          destination: { lon: destination.lon, lat: destination.lat },
          shadePriority,
          timeMinutesHKT,
          envMultiplier,
          avoidStairs,
          rainMode,
          solar: {
            altitudeDeg: solar.altitudeDeg,
            azimuthDeg: solar.azimuthDeg,
          },
        })
        .then(({ result, meta }) => {
          if (cancelled) return;
          setRoutingPending(false);
          setError(null);
          setRoutes(result);
          setStitchedBbox(meta.stitchedBbox);
          if (meta.buildings) setBuildings(meta.buildings);
          if (meta.graph) {
            rawGraphRef.current = meta.graph;
            setGraph(showNetwork ? parseRoutingGraph(meta.graph) : null);
          }

          // Compute Best Time to Leave forecast only when route/filters/date or 30-min bucket changes
          const timeBucket = Math.floor(timeMinutesHKT / 30);
          const forecastKey = `${origin.lon.toFixed(5)},${origin.lat.toFixed(5)}|${destination.lon.toFixed(5)},${destination.lat.toFixed(5)}|${shadePriority}|${dateStr}|${avoidStairs ? 1 : 0}|${rainMode ? 1 : 0}|${heatBoost ? 1 : 0}|${weather?.tempC ?? ''}|${weather?.uvIndex ?? ''}|${timeBucket}`;
          if (forecastKey !== lastForecastKeyRef.current) {
            lastForecastKeyRef.current = forecastKey;
            const offsets = [0, 30, 60, 90];
            const slots = offsets.map((offsetMin) => {
              const tMin = (timeMinutesHKT + offsetMin) % 1440;
              const s = getSolarContext(tMin, dateStr, midLat, midLon);
              return {
                offsetMin,
                timeMinutesHKT: tMin,
                solar: { altitudeDeg: s.altitudeDeg, azimuthDeg: s.azimuthDeg },
                envMultiplier: computeEnvMultiplier(s, weather, heatBoost),
              };
            });
            client
              .computeDepartureForecast(
                {
                  origin: { lon: origin.lon, lat: origin.lat },
                  destination: { lon: destination.lon, lat: destination.lat },
                  shadePriority,
                  timeMinutesHKT,
                  envMultiplier,
                  avoidStairs,
                  rainMode,
                },
                slots,
              )
              .then((fc) => {
                if (!cancelled) setForecastSlots(fc);
              })
              .catch(() => {
                if (!cancelled) setForecastSlots([]);
              });
          }
        })
        .catch((err: unknown) => {
          if (!cancelled) {
            setRoutingPending(false);
            setError(err instanceof Error ? err.message : 'Routing failed');
          }
        });
    };

    const timer = isSliderTick ? window.setTimeout(run, 35) : 0;
    if (!isSliderTick) run();

    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [
    workerReady,
    origin,
    destination,
    shadePriority,
    timeMinutesHKT,
    envMultiplier,
    avoidStairs,
    rainMode,
    dateStr,
    midLat,
    midLon,
    weather,
    heatBoost,
    solar.altitudeDeg,
    solar.azimuthDeg,
  ]);

  // Instant 0ms local HK POI/MTR search + debounced live HK Gov ALS fusion
  useEffect(() => {
    if (!tripEditorOpen) return;
    const refPoint = activeField === 'destination' ? origin : destination;
    const curatedList = directoryToSuggestions(
      locale,
      searchText.trim() ? 'all' : dirRegion,
    );

    const trimmed = searchText.trim();
    if (!trimmed) {
      setSuggestions(mergePlaceResults(curatedList, [], refPoint, 20));
      setSearching(false);
      return;
    }

    // 1. Instant 0ms local matches (curated directory + 20k HK POIs/MTR exits)
    const qLower = trimmed.toLowerCase();
    const curatedMatches = curatedList.filter(
      (p) =>
        p.name.toLowerCase().includes(qLower) ||
        p.sublabel.toLowerCase().includes(qLower),
    );
    const poiMatches =
      poiIndexRef.current?.search(trimmed, locale, refPoint, 10) ?? [];
    const instantResults = mergePlaceResults(
      curatedMatches,
      poiMatches,
      refPoint,
      10,
    );
    setSuggestions(instantResults);

    // 2. Augment with live HK Gov ALS formal addresses (debounced 180ms)
    if (trimmed.length < 2) {
      setSearching(false);
      return;
    }
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => {
      setSearching(true);
      searchHkPlaces(trimmed, HK_BOUNDS, [], locale, ctrl.signal)
        .then((alsList) => {
          setSuggestions(
            mergePlaceResults(instantResults, alsList, refPoint, 10),
          );
          setSearching(false);
        })
        .catch(() => setSearching(false));
    }, 180);

    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [searchText, tripEditorOpen, locale, dirRegion, activeField, origin, destination]);

  const openTripEditor = (field: ActiveField) => {
    if (!poiIndexRef.current) {
      loadHkPoiIndex().then((idx) => {
        if (idx) poiIndexRef.current = idx;
      });
    }
    setPickMode('none');
    setControlsOpen(false);
    setTimeDrawerOpen(false);
    setGpsStatusMsg(null);
    setActiveField(field);
    setSearchText('');
    setTripEditorOpen(true);
  };

  const toggleControls = () => {
    setTripEditorOpen(false);
    setTimeDrawerOpen(false);
    setControlsOpen((v) => !v);
  };

  const toggleTimeDrawer = () => {
    setTripEditorOpen(false);
    setControlsOpen(false);
    setTimeDrawerOpen((v) => !v);
  };

  const handleSelectPlace = (place: PlaceSuggestion) => {
    const endpoint: SelectedEndpoint = {
      lon: place.lon,
      lat: place.lat,
      displayName: place.name,
      landmarkId: place.source === 'local' ? place.id : undefined,
    };
    if (activeField === 'origin') setOrigin(endpoint);
    else setDestination(endpoint);
    setSelectedStepId(null);

    // Save to Recent Places (max 5 unique)
    setRecentPlaces((prev) => {
      const next = [
        place,
        ...prev.filter((p) => p.name.toLowerCase() !== place.name.toLowerCase()),
      ].slice(0, 5);
      safeStorageSet('shadewalk-recents', JSON.stringify(next));
      return next;
    });

    setTripEditorOpen(false);
    setSearchText('');
  };

  const handleSwap = () => {
    setOrigin(destination);
    setDestination(origin);
  };

  const handleMapPick = useCallback(
    (lon: number, lat: number) => {
      const label =
        poiIndexRef.current?.describeCoordinate(lon, lat, locale) ??
        t.pinnedAt(lat, lon);
      if (pickMode === 'origin') {
        setOrigin({ lon, lat, displayName: label });
      } else if (pickMode === 'destination') {
        setDestination({ lon, lat, displayName: label });
      }
      setPickMode('none');
    },
    [locale, pickMode, t],
  );

  const fetchGpsLocation = (assignTo?: ActiveField) => {
    if (!navigator.geolocation) {
      setGpsStatusMsg(t.gpsUnavailable);
      return;
    }
    setLocating(true);
    setGpsStatusMsg(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lon = pos.coords.longitude;
        const lat = pos.coords.latitude;
        setLocating(false);
        setUserLocation([lon, lat]);

        const inHk =
          lon >= HK_BOUNDS[0] &&
          lon <= HK_BOUNDS[2] &&
          lat >= HK_BOUNDS[1] &&
          lat <= HK_BOUNDS[3];

        if (assignTo) {
          if (!inHk) {
            setGpsStatusMsg(t.gpsOutsideHk);
            return;
          }
          const ep: SelectedEndpoint = {
            lon,
            lat,
            displayName: t.myLocation,
            isMyLocation: true,
          };
          if (assignTo === 'origin') setOrigin(ep);
          else setDestination(ep);
          setTripEditorOpen(false);
        }
      },
      () => {
        setLocating(false);
        setGpsStatusMsg(t.gpsUnavailable);
      },
      { enableHighAccuracy: true, timeout: 8000 },
    );
  };

  const handleShareRoute = async () => {
    const originName = resolveEndpointLabel(origin, locale, t);
    const destName = resolveEndpointLabel(destination, locale, t);
    const params = new URLSearchParams({
      a: `${origin.lon.toFixed(5)},${origin.lat.toFixed(5)}`,
      an: originName,
      b: `${destination.lon.toFixed(5)},${destination.lat.toFixed(5)}`,
      bn: destName,
      p: shadePriority.toFixed(1),
      t: String(timeMinutesHKT),
      date: dateStr,
      ...(avoidStairs ? { sf: '1' } : {}),
      ...(rainMode ? { rain: '1' } : {}),
    });
    const shareUrl = `${window.location.origin}${window.location.pathname}?${params.toString()}`;
    window.history.replaceState(null, '', `?${params.toString()}`);

    try {
      let shared = false;
      if (navigator.share) {
        await navigator.share({
          title: `${t.appName}: ${originName} → ${destName}`,
          url: shareUrl,
        });
        shared = true;
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareUrl);
        shared = true;
      }
      if (shared) {
        setCopiedShare(true);
        window.setTimeout(() => setCopiedShare(false), 2000);
      }
    } catch {
      // User cancelled share sheet or clipboard permission denied
    }
  };

  const originDisplay = resolveEndpointLabel(origin, locale, t);
  const destDisplay = resolveEndpointLabel(destination, locale, t);

  const baseline = routes?.baseline ?? null;
  const shaded = routes?.shaded ?? null;
  const activeRoute = focusedRoute === 'shaded' ? shaded : baseline;
  const groupedSteps = useMemo(
    () => groupRouteSteps(activeRoute, t),
    [activeRoute, t],
  );
  const highlightedStep = useMemo(
    () => groupedSteps.find((s) => s.id === selectedStepId) ?? null,
    [groupedSteps, selectedStepId],
  );
  const liveRemaining = useMemo(
    () => (walkingLive ? computeRemainingOnRoute(activeRoute, userLocation) : null),
    [walkingLive, activeRoute, userLocation],
  );
  const extraMins =
    baseline && shaded
      ? Math.max(0, shaded.durationMin - baseline.durationMin)
      : 0;

  const activeFilterCount =
    (avoidStairs ? 1 : 0) +
    (heatBoost ? 1 : 0) +
    (rainMode ? 1 : 0) +
    (showNetwork ? 1 : 0);

  const primaryWarning = weather?.warnings[0] ?? null;
  const showWeatherBanner = Boolean(primaryWarning || weather?.isRaining);

  const solarLabel = solar.isDaylight
    ? `${solar.altitudeDeg}° ${t.formatCompass(solar.azimuthCompass)}`
    : t.nightLabel;

  const shadeMode: 'balanced' | 'shaded' | 'max' =
    shadePriority >= 2.6 ? 'max' : shadePriority <= 1.5 ? 'balanced' : 'shaded';

  const seasonLabel = (id: string): string => {
    if (id === 'today') return t.today;
    if (id === 'summer') return t.summerSolstice;
    if (id === 'equinox') return t.equinox;
    return t.winterSolstice;
  };

  return (
    <div className="app-shell">
      <ShadeMap
        graph={graph}
        buildings={buildings}
        bbox={stitchedBbox}
        center={mapCenter}
        solar={solar}
        theme={theme}
        showShadows={showShadows}
        showNetwork={showNetwork}
        levelFilter={levelFilter}
        visibleCovers={visibleCovers}
        userLocation={userLocation}
        routes={routes}
        focusedRoute={focusedRoute}
        highlightedCoords={highlightedStep?.coordinates ?? null}
        pickMode={pickMode}
        onMapPick={handleMapPick}
      />

      {/* Map Pick Banner (floating top-center over map canvas) */}
      {pickMode !== 'none' && (
        <div className="pick-banner" role="status">
          <MapPin className="icon-xs" />
          <span>
            {pickMode === 'origin'
              ? t.tapMapPromptOrigin
              : t.tapMapPromptDest}
          </span>
          <button
            type="button"
            className="pick-cancel"
            onClick={() => setPickMode('none')}
          >
            {t.cancel}
          </button>
        </div>
      )}

      {/* Responsive Wayfinder Shell: Unified Left Rail on Desktop, Split Top Bar + Bottom Sheet on Mobile */}
      <aside className="wayfinder-shell" aria-label={t.appName}>
        {/* Top Zone: Brand Header + Trip Route Inputs + Inline Search Drawer */}
        <header className="wayfinder-top">
          {/* Desktop Brand Bar */}
          <div className="brand-bar desktop-only">
            <div className="brand-identity">
              <BrandMark />
              <div className="brand-titles">
                <span className="brand-name">{t.appName}</span>
                {weather && (
                  <span className="brand-weather mono">
                    <Thermometer className="icon-2xs" />
                    {weather.tempC}°C
                    {weather.uvIndex !== null ? ` · UV ${weather.uvIndex}` : ''}
                  </span>
                )}
              </div>
            </div>

            <div className="brand-actions">
              {isOffline && (
                <span className="offline-pill" title="Offline cached tiles active">
                  <WifiOff className="icon-xs" />
                  <span className="hide-xs">{t.offlineBadge}</span>
                </span>
              )}

              <button
                type="button"
                className="util-btn"
                onClick={() => setLocale((l) => (l === 'en' ? 'zh-HK' : 'en'))}
                aria-label={t.ariaSwitchLang}
                title={t.ariaSwitchLang}
              >
                {locale === 'en' ? '繁' : 'EN'}
              </button>

              <button
                type="button"
                className="util-btn"
                onClick={() => setTheme((th) => (th === 'light' ? 'dark' : 'light'))}
                aria-label={t.ariaDarkMode}
                title={t.ariaDarkMode}
              >
                {theme === 'light' ? (
                  <Moon className="icon-xs" />
                ) : (
                  <Sun className="icon-xs" />
                )}
              </button>
            </div>
          </div>

          {/* Mobile Compact Single-Line Trip Bar */}
          {!tripEditorOpen && (
            <div className="compact-trip-bar mobile-only">
              <button
                type="button"
                className="compact-trip-trigger"
                onClick={() => openTripEditor('destination')}
                title={`${originDisplay} → ${destDisplay}`}
              >
                <span className="track-node node-a compact-dot" aria-hidden="true" />
                <span className="compact-trip-name">{originDisplay}</span>
                <ArrowRight className="icon-2xs muted compact-arrow" aria-hidden="true" />
                <span className="track-node node-b compact-dot" aria-hidden="true" />
                <span className="compact-trip-name">{destDisplay}</span>
              </button>

              <div className="compact-bar-actions">
                {isOffline && (
                  <span className="offline-pill compact" title="Offline cached tiles active">
                    <WifiOff className="icon-2xs" />
                  </span>
                )}
                {weather && (
                  <span className="compact-temp mono">{weather.tempC}°</span>
                )}
                <button
                  type="button"
                  className="util-btn sm"
                  onClick={() => setLocale((l) => (l === 'en' ? 'zh-HK' : 'en'))}
                  aria-label={t.ariaSwitchLang}
                  title={t.ariaSwitchLang}
                >
                  {locale === 'en' ? '繁' : 'EN'}
                </button>
                <button
                  type="button"
                  className={`util-btn sm compact-opt-btn ${controlsOpen || activeFilterCount > 0 ? 'active' : ''}`}
                  onClick={toggleControls}
                  aria-label={t.ariaOptions}
                  title={t.ariaOptions}
                >
                  <SlidersHorizontal className="icon-xs" />
                  {activeFilterCount > 0 && (
                    <span className="filter-dot">{activeFilterCount}</span>
                  )}
                </button>
              </div>
            </div>
          )}

          {showWeatherBanner && (
            <div
              className={`weather-alert-banner ${primaryWarning?.severity === 'danger' ? 'danger' : weather?.isRaining ? 'rain' : 'warn'}`}
              role="status"
            >
              <span className="weather-alert-icon">
                {weather?.isRaining ? (
                  <CloudRain className="icon-xs" />
                ) : (
                  <AlertTriangle className="icon-xs" />
                )}
              </span>
              <span className="weather-alert-text">
                {primaryWarning
                  ? t.formatWarning(primaryWarning.code, primaryWarning.name)
                  : t.rainBannerText(weather?.maxRainfallMm ?? 0)}
              </span>
              {weather?.isRaining && (
                <button
                  type="button"
                  className={`weather-alert-btn ${rainMode ? 'active' : ''}`}
                  onClick={() => setRainMode((v) => !v)}
                >
                  {rainMode ? t.stayDryActive : t.enableStayDry}
                </button>
              )}
            </div>
          )}

          {/* Connected Origin -> Destination Wayfinding Box */}
          {!tripEditorOpen ? (
            <div className="route-inputs-card desktop-only">
              <div className="route-track" aria-hidden="true">
                <span className="track-node node-a" />
                <span className="track-line" />
                <span className="track-node node-b" />
              </div>

              <div className="route-endpoints">
                <button
                  type="button"
                  className="endpoint-btn"
                  onClick={() => openTripEditor('origin')}
                  title={originDisplay}
                >
                  <span className="endpoint-kicker">{t.fromLabel}</span>
                  <span className="endpoint-name">{originDisplay}</span>
                </button>
                <div className="endpoint-divider" />
                <button
                  type="button"
                  className="endpoint-btn"
                  onClick={() => openTripEditor('destination')}
                  title={destDisplay}
                >
                  <span className="endpoint-kicker">{t.toLabel}</span>
                  <span className="endpoint-name">{destDisplay}</span>
                </button>
              </div>

              <button
                type="button"
                className="swap-btn"
                onClick={handleSwap}
                aria-label={t.ariaSwap}
                title={t.ariaSwap}
              >
                <ArrowUpDown className="icon-xs" />
              </button>
            </div>
          ) : (
            <div className="trip-drawer">
              <div className="trip-fields-wrap">
                <div className="route-track" aria-hidden="true">
                  <span className="track-node node-a" />
                  <span className="track-line" />
                  <span className="track-node node-b" />
                </div>

                <div className="trip-fields">
                  <div
                    className={`trip-field-row ${activeField === 'origin' ? 'focused' : ''}`}
                    onClick={() => {
                      setActiveField('origin');
                      setSearchText('');
                    }}
                  >
                    <span className="field-tag">{t.fromLabel}</span>
                    {activeField === 'origin' ? (
                      <input
                        type="text"
                        autoFocus
                        value={searchText}
                        onChange={(e) => setSearchText(e.target.value)}
                        placeholder={t.searchFromPlaceholder}
                      />
                    ) : (
                      <span className="field-value">{originDisplay}</span>
                    )}
                  </div>

                  <div
                    className={`trip-field-row ${activeField === 'destination' ? 'focused' : ''}`}
                    onClick={() => {
                      setActiveField('destination');
                      setSearchText('');
                    }}
                  >
                    <span className="field-tag">{t.toLabel}</span>
                    {activeField === 'destination' ? (
                      <input
                        type="text"
                        autoFocus
                        value={searchText}
                        onChange={(e) => setSearchText(e.target.value)}
                        placeholder={t.searchToPlaceholder}
                      />
                    ) : (
                      <span className="field-value">{destDisplay}</span>
                    )}
                  </div>
                </div>

                <div className="trip-side-btns">
                  <button
                    type="button"
                    className="util-btn"
                    onClick={handleSwap}
                    aria-label={t.ariaSwap}
                    title={t.ariaSwap}
                  >
                    <ArrowUpDown className="icon-xs" />
                  </button>
                  <button
                    type="button"
                    className="util-btn"
                    onClick={() => setTripEditorOpen(false)}
                    aria-label={t.ariaClose}
                    title={t.ariaClose}
                  >
                    <X className="icon-sm" />
                  </button>
                </div>
              </div>

              {/* Quick Location Actions: My Location + Drop Pin */}
              <div className="quick-loc-row">
                <button
                  type="button"
                  className="quick-loc-btn primary"
                  onClick={() => fetchGpsLocation(activeField)}
                  disabled={locating}
                >
                  <Crosshair className={`icon-xs ${locating ? 'spin' : ''}`} />
                  <span>{locating ? t.locatingGps : t.useMyLocation}</span>
                </button>
                <button
                  type="button"
                  className="quick-loc-btn"
                  onClick={() => {
                    setPickMode(activeField);
                    setTripEditorOpen(false);
                  }}
                >
                  <MapPin className="icon-xs" />
                  <span>{t.dropPinOnMap}</span>
                </button>
              </div>

              {gpsStatusMsg && <div className="gps-notice">{gpsStatusMsg}</div>}

              {/* Recent Places (1-tap commute recall) */}
              {!searchText.trim() && recentPlaces.length > 0 && (
                <div className="recent-strip">
                  <span className="recent-label">
                    <History className="icon-2xs" /> {t.recentPlaces}
                  </span>
                  <div className="recent-chips">
                    {recentPlaces.map((rp) => (
                      <button
                        key={`rec-${rp.id}`}
                        type="button"
                        className="recent-chip"
                        onClick={() => handleSelectPlace(rp)}
                      >
                        {rp.name}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Categorized Hong Kong Directory Tabs (when not typing) */}
              {!searchText.trim() && (
                <div className="region-tabs" role="tablist">
                  {(
                    [
                      ['all', t.regionAll],
                      ['hki', t.regionHkIsland],
                      ['kln', t.regionKowloon],
                      ['nt', t.regionNewTerritories],
                    ] as const
                  ).map(([rid, label]) => (
                    <button
                      key={rid}
                      type="button"
                      role="tab"
                      aria-selected={dirRegion === rid}
                      className={`seg-btn ${dirRegion === rid ? 'active' : ''}`}
                      onClick={() => setDirRegion(rid)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}

              <div className="suggestion-list">
                {!searching && suggestions.length === 0 && (
                  <div className="suggestion-empty">{t.noSearchResults}</div>
                )}
                {suggestions.map((place) => (
                  <button
                    key={place.id}
                    type="button"
                    className="suggestion-item"
                    onClick={() => handleSelectPlace(place)}
                  >
                    <span className="suggestion-icon-wrap">
                      <CategoryIcon category={place.category} />
                    </span>
                    <span className="suggestion-text">
                      <span className="suggestion-name">{place.name}</span>
                      <span className="suggestion-sub">{place.sublabel}</span>
                    </span>
                    {place.distanceM !== undefined && (
                      <span className="suggestion-dist mono">
                        {t.formatDistance(place.distanceM)}
                      </span>
                    )}
                  </button>
                ))}
                {searching && (
                  <div className="suggestion-footer-loading">
                    <Search className="icon-xs" /> {t.searchingAddresses}
                  </div>
                )}
              </div>
            </div>
          )}
        </header>

        {/* Bottom Zone (Mobile Sheet / Desktop Lower Rail): Route Decision Deck */}
        <section className="route-sheet" aria-label={t.shadedRoute}>
          {error && <div className="error-banner">{error}</div>}

          <div className="route-panel">
            {/* Mobile-only Collapse / Peek Handle */}
            <button
              type="button"
              className="sheet-handle-btn"
              onClick={() => setSheetCollapsed((v) => !v)}
              aria-label={
                sheetCollapsed ? t.ariaExpandSheet : t.ariaCollapseSheet
              }
            >
              <span className="sheet-handle-bar" />
            </button>

            {baseline && shaded ? (
              sheetCollapsed ? (
                <button
                  type="button"
                  className="peek-summary"
                  onClick={() => setSheetCollapsed(false)}
                >
                  <div className="peek-left">
                    <strong className="mono">{shaded.durationMin} {t.minUnit}</strong>
                    <span className="peek-sep">·</span>
                    <span className="peek-shade mono">{shaded.cover.totalShadePct}% {t.shade}</span>
                  </div>
                  <ChevronUp className="icon-sm muted" />
                </button>
              ) : (
                <>
                  {/* Tradeoff Insight Banner */}
                  <div className="insight-row">
                    <div className="tradeoff-headline">
                      {liveRemaining ? (
                        <strong className="live-walk-text">
                          {t.remainingText(
                            liveRemaining.min,
                            liveRemaining.distM,
                          )}
                        </strong>
                      ) : shaded.cover.totalShadePct >
                        baseline.cover.totalShadePct ? (
                        t.tradeoffBoost(
                          extraMins,
                          baseline.cover.totalShadePct,
                          shaded.cover.totalShadePct,
                        )
                      ) : (
                        t.tradeoffOptimal(
                          shaded.cover.totalShadePct,
                          formatMinutesAsTime(timeMinutesHKT),
                        )
                      )}
                    </div>
                  </div>

                  {(timeMinutesHKT >= 23 * 60 || timeMinutesHKT < 7 * 60) && (
                    <div className="late-night-note" role="status">
                      <Moon className="icon-2xs" />
                      <span>{t.lateNightNotice}</span>
                    </div>
                  )}

                  {/* Hero Route Comparison Cards */}
                  <div className="compare-grid">
                    <button
                      type="button"
                      className={`compare-card shaded-card ${focusedRoute === 'shaded' ? 'selected' : ''}`}
                      onClick={() => setFocusedRoute('shaded')}
                    >
                      <div className="compare-top">
                        <span className="compare-title">{t.shadedRoute}</span>
                        <span className="compare-dist mono">
                          {t.formatDistance(shaded.distanceM)}
                        </span>
                      </div>

                      <div className="compare-hero">
                        <div className="hero-time">
                          <strong className="mono">{shaded.durationMin}</strong>
                          <span className="unit-sm">{t.minUnit}</span>
                        </div>
                        <span className="shade-pill mono">
                          {shaded.cover.totalShadePct}%
                        </span>
                      </div>

                      <div
                        className="shade-bar"
                        aria-hidden="true"
                        title={`${t.acRoof} ${shaded.cover.shelteredPct}% · ${t.bldgShade} ${Math.max(0, shaded.cover.totalShadePct - shaded.cover.shelteredPct)}%`}
                      >
                        <span
                          className="sb-seg sb-indoor"
                          style={{ width: `${shaded.cover.indoorPct}%` }}
                        />
                        <span
                          className="sb-seg sb-covered"
                          style={{
                            width: `${Math.max(0, shaded.cover.shelteredPct - shaded.cover.indoorPct)}%`,
                          }}
                        />
                        <span
                          className="sb-seg sb-shade"
                          style={{
                            width: `${Math.max(0, shaded.cover.totalShadePct - shaded.cover.shelteredPct)}%`,
                          }}
                        />
                        <span
                          className="sb-seg sb-sun"
                          style={{
                            width: `${Math.max(0, 100 - shaded.cover.totalShadePct)}%`,
                          }}
                        />
                      </div>

                      <div className="compare-meta">
                        <span>
                          <i className="ldot indoor" />
                          {t.acRoof} {shaded.cover.shelteredPct}%
                        </span>
                        <span>
                          <i className="ldot shade" />
                          {t.bldgShade}{' '}
                          {Math.max(
                            0,
                            shaded.cover.totalShadePct -
                              shaded.cover.shelteredPct,
                          )}
                          %
                        </span>
                      </div>
                    </button>

                    <button
                      type="button"
                      className={`compare-card baseline-card ${focusedRoute === 'baseline' ? 'selected' : ''}`}
                      onClick={() => setFocusedRoute('baseline')}
                    >
                      <div className="compare-top">
                        <span className="compare-title">{t.fastestRoute}</span>
                        <span className="compare-dist mono">
                          {t.formatDistance(baseline.distanceM)}
                        </span>
                      </div>

                      <div className="compare-hero">
                        <div className="hero-time">
                          <strong className="mono">{baseline.durationMin}</strong>
                          <span className="unit-sm">{t.minUnit}</span>
                        </div>
                        <span className="shade-pill neutral mono">
                          {baseline.cover.totalShadePct}%
                        </span>
                      </div>

                      <div className="shade-bar" aria-hidden="true">
                        <span
                          className="sb-seg sb-indoor"
                          style={{ width: `${baseline.cover.indoorPct}%` }}
                        />
                        <span
                          className="sb-seg sb-covered"
                          style={{
                            width: `${Math.max(0, baseline.cover.shelteredPct - baseline.cover.indoorPct)}%`,
                          }}
                        />
                        <span
                          className="sb-seg sb-shade"
                          style={{
                            width: `${Math.max(0, baseline.cover.totalShadePct - baseline.cover.shelteredPct)}%`,
                          }}
                        />
                        <span
                          className="sb-seg sb-sun"
                          style={{
                            width: `${Math.max(0, 100 - baseline.cover.totalShadePct)}%`,
                          }}
                        />
                      </div>

                      <div className="compare-meta">
                        <span>
                          <i className="ldot indoor" />
                          {t.acRoof} {baseline.cover.shelteredPct}%
                        </span>
                        <span>
                          <i className="ldot sun" />
                          {t.sun}{' '}
                          {Math.max(0, 100 - baseline.cover.totalShadePct)}%
                        </span>
                      </div>
                    </button>
                  </div>

                  {/* Human-Intent Shade Preference Modes (desktop inline; mobile inside Options; hidden in Stay Dry mode) */}
                  {!rainMode && (
                    <div className="intent-row desktop-only">
                      <span className="intent-label">{t.routePreference}</span>
                      <div
                        className="intent-segmented"
                        role="radiogroup"
                        aria-label={t.ariaShadePriority}
                      >
                        {(
                          [
                            ['balanced', 1.2, t.balancedMode],
                            ['shaded', 2.0, t.shadedMode],
                            ['max', 3.0, t.maxAc],
                          ] as const
                        ).map(([id, val, label]) => (
                          <button
                            key={id}
                            type="button"
                            role="radio"
                            aria-checked={shadeMode === id}
                            className={`seg-btn ${shadeMode === id ? 'active' : ''}`}
                            onClick={() => setShadePriority(val)}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Best Time to Leave Forecast Strip (desktop inline; mobile inside Time drawer) */}
                  {forecastSlots.length > 1 && (
                    <div className="forecast-strip desktop-only">
                      <span className="forecast-label">{t.bestTimeTitle}</span>
                      <div className="forecast-chips">
                        {forecastSlots.map((slot) => {
                          const pct = rainMode
                            ? slot.shelteredPct
                            : slot.shadePct;
                          const label =
                            slot.offsetMin === 0
                              ? t.leaveNow
                              : t.leaveOffset(slot.offsetMin);
                          return (
                            <button
                              key={slot.offsetMin}
                              type="button"
                              className={`forecast-chip ${slot.offsetMin === 0 ? 'current' : ''} ${slot.isBest ? 'best' : ''}`}
                              onClick={() => {
                                setPlayingSun(false);
                                setTimeMinutesHKT(slot.timeMinutesHKT);
                              }}
                              title={`${formatMinutesAsTime(slot.timeMinutesHKT)} HKT · ${pct}%`}
                            >
                              <span className="fc-when">{label}</span>
                              <span className="fc-time mono">
                                {formatMinutesAsTime(slot.timeMinutesHKT)}
                              </span>
                              <span className="fc-pct mono">
                                {pct}%{rainMode ? ` ${t.dryLabel}` : ''}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Primary Action Bar */}
                  <div className="action-bar">
                    <button
                      type="button"
                      className={`primary-cta ${walkingLive ? 'live' : ''}`}
                      onClick={() => setWalkingLive((v) => !v)}
                    >
                      {walkingLive ? (
                        <>
                          <Square className="icon-xs" />
                          <span>{t.stopWalk}</span>
                        </>
                      ) : (
                        <>
                          <Navigation className="icon-xs" />
                          <span>{t.startWalk}</span>
                        </>
                      )}
                    </button>

                    {groupedSteps.length > 0 && (
                      <button
                        type="button"
                        className={`secondary-btn ${showSteps ? 'active' : ''}`}
                        onClick={() => {
                          setShowSteps((v) => {
                            if (v) setSelectedStepId(null);
                            return !v;
                          });
                        }}
                      >
                        <span>{t.stepsBtn(groupedSteps.length)}</span>
                        {showSteps ? (
                          <ChevronUp className="icon-xs" />
                        ) : (
                          <ChevronDown className="icon-xs" />
                        )}
                      </button>
                    )}

                    <button
                      type="button"
                      className="secondary-btn icon-only"
                      onClick={handleShareRoute}
                      title={copiedShare ? t.copied : t.share}
                      aria-label={t.share}
                    >
                      {copiedShare ? (
                        <Check className="icon-xs" />
                      ) : (
                        <Share2 className="icon-xs" />
                      )}
                    </button>
                  </div>

                  {/* Step-by-Step Architectural Timeline */}
                  {showSteps && groupedSteps.length > 0 && (
                    <ol className="steps-list">
                      {groupedSteps.map((step) => {
                        const isSelected = step.id === selectedStepId;
                        return (
                          <li key={step.id}>
                            <button
                              type="button"
                              className={`step-item-btn ${isSelected ? 'selected' : ''}`}
                              onClick={() =>
                                setSelectedStepId((cur) =>
                                  cur === step.id ? null : step.id,
                                )
                              }
                            >
                              <span
                                className={`step-rail type-${step.visualType}`}
                              />
                              <span className="step-label">{step.label}</span>
                              <span className="step-dist mono">
                                {t.formatDistance(step.distanceM)}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ol>
                  )}
                </>
              )
            ) : routingPending ? (
              <div className="skeleton-panel" aria-busy="true">
                <div className="skel-line skel-sm" />
                <div className="compare-grid">
                  <div className="skel-card" />
                  <div className="skel-card" />
                </div>
              </div>
            ) : (
              <div className="tradeoff-headline muted">{t.noWalkablePath}</div>
            )}
          </div>
        </section>
      </aside>

      {/* First-Class Floating Solar Time Dock + Organized Map Options */}
      <div className="solar-dock">
        {controlsOpen && (
          <div className="controls-popover" role="dialog" aria-label={t.ariaOptions}>
            <div className="popover-header">
              <span className="popover-title">{t.moreOptions}</span>
              <button
                type="button"
                className="util-btn sm"
                onClick={() => setControlsOpen(false)}
                aria-label={t.ariaClose}
              >
                <X className="icon-xs" />
              </button>
            </div>

            <div className="popover-section">
              <span className="section-kicker">
                <Calendar className="icon-2xs" /> {t.sectionSeason}
              </span>
              <div className="popover-row wrap">
                {seasonPresets.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className={`chip-btn ${dateStr === preset.dateStr ? 'active' : ''}`}
                    onClick={() => setDateStr(preset.dateStr)}
                  >
                    {seasonLabel(preset.id)}
                  </button>
                ))}
                <input
                  type="date"
                  className="date-input"
                  value={dateStr}
                  onChange={(e) => e.target.value && setDateStr(e.target.value)}
                  aria-label={t.ariaCustomDate}
                />
              </div>
            </div>

            <div className="popover-section">
              <span className="section-kicker">{t.sectionRouting}</span>
              {!rainMode && (
                <div className="mobile-only popover-intent-wrap">
                  <div
                    className="intent-segmented full-width"
                    role="radiogroup"
                    aria-label={t.ariaShadePriority}
                  >
                    {(
                      [
                        ['balanced', 1.2, t.balancedMode],
                        ['shaded', 2.0, t.shadedMode],
                        ['max', 3.0, t.maxAc],
                      ] as const
                    ).map(([id, val, label]) => (
                      <button
                        key={id}
                        type="button"
                        role="radio"
                        aria-checked={shadeMode === id}
                        className={`seg-btn ${shadeMode === id ? 'active' : ''}`}
                        onClick={() => setShadePriority(val)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div className="popover-row wrap">
                <button
                  type="button"
                  className={`chip-toggle ${rainMode ? 'rain-active' : ''}`}
                  onClick={() => setRainMode((v) => !v)}
                >
                  <CloudRain className="icon-xs" /> {t.rainMode}
                </button>

                <button
                  type="button"
                  className={`chip-toggle ${avoidStairs ? 'stepfree-active' : ''}`}
                  onClick={() => setAvoidStairs((v) => !v)}
                >
                  <Accessibility className="icon-xs" /> {t.stepFree}
                </button>

                {solar.isDaylight && !rainMode && (
                  <button
                    type="button"
                    className={`chip-toggle ${heatBoost ? 'heat-active' : ''}`}
                    onClick={() => setHeatBoost((v) => !v)}
                  >
                    <Flame className="icon-xs" />{' '}
                    {heatBoost ? t.heatActive(envMultiplier) : t.heatBoost}
                  </button>
                )}

                <button
                  type="button"
                  className="chip-toggle mobile-only"
                  onClick={() => setTheme((th) => (th === 'light' ? 'dark' : 'light'))}
                >
                  {theme === 'light' ? (
                    <Moon className="icon-xs" />
                  ) : (
                    <Sun className="icon-xs" />
                  )}{' '}
                  {theme === 'light' ? t.darkMode : t.lightMode}
                </button>
              </div>
            </div>

            <div className="popover-section">
              <span className="section-kicker">{t.sectionLayers}</span>
              <div className="popover-row wrap">
                <button
                  type="button"
                  className={`chip-toggle ${showShadows ? 'active' : ''}`}
                  onClick={() => setShowShadows((v) => !v)}
                >
                  <Building2 className="icon-xs" /> {t.shadows3d}
                </button>

                <button
                  type="button"
                  className={`chip-toggle ${showNetwork ? 'active' : ''}`}
                  onClick={() => setShowNetwork((v) => !v)}
                >
                  {showNetwork ? (
                    <Eye className="icon-xs" />
                  ) : (
                    <EyeOff className="icon-xs" />
                  )}{' '}
                  {t.network}
                </button>
              </div>

              {showNetwork && graph && (
                <div className="popover-row wrap level-row">
                  <Layers className="icon-xs muted" />
                  <button
                    type="button"
                    className={`chip-btn ${levelFilter === 'all' ? 'active' : ''}`}
                    onClick={() => setLevelFilter('all')}
                  >
                    {t.allLevels}
                  </button>
                  {graph.levels.map((lvl) => (
                    <button
                      key={lvl}
                      type="button"
                      className={`chip-btn ${levelFilter === lvl ? 'active' : ''}`}
                      onClick={() => setLevelFilter(lvl)}
                    >
                      {t.formatFloor(lvl)}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Mobile 1-Tap Unified Time & Forecast Drawer */}
        {timeDrawerOpen && (
          <div className="controls-popover time-drawer mobile-only" role="dialog" aria-label={t.bestTimeTitle}>
            <div className="popover-header">
              <span className="popover-title">{t.bestTimeTitle}</span>
              <button
                type="button"
                className="util-btn sm"
                onClick={() => setTimeDrawerOpen(false)}
                aria-label={t.ariaClose}
              >
                <X className="icon-xs" />
              </button>
            </div>

            {forecastSlots.length > 1 && (
              <div className="forecast-chips">
                {forecastSlots.map((slot) => {
                  const pct = rainMode ? slot.shelteredPct : slot.shadePct;
                  const label =
                    slot.offsetMin === 0
                      ? t.leaveNow
                      : t.leaveOffset(slot.offsetMin);
                  return (
                    <button
                      key={`mob-fc-${slot.offsetMin}`}
                      type="button"
                      className={`forecast-chip ${slot.offsetMin === 0 ? 'current' : ''} ${slot.isBest ? 'best' : ''}`}
                      onClick={() => {
                        setPlayingSun(false);
                        setTimeMinutesHKT(slot.timeMinutesHKT);
                      }}
                    >
                      <span className="fc-when">{label}</span>
                      <span className="fc-time mono">
                        {formatMinutesAsTime(slot.timeMinutesHKT)}
                      </span>
                      <span className="fc-pct mono">
                        {pct}%{rainMode ? ` ${t.dryLabel}` : ''}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            <div className="drawer-solar-row">
              <button
                type="button"
                className={`play-sun-btn ${playingSun ? 'playing' : ''}`}
                onClick={() => setPlayingSun((v) => !v)}
                aria-label={playingSun ? t.ariaPauseSun : t.ariaPlaySun}
              >
                {playingSun ? (
                  <Pause className="icon-xs" />
                ) : (
                  <Play className="icon-xs" />
                )}
              </button>
              <button
                type="button"
                className="solar-time-btn mono"
                onClick={() => {
                  setPlayingSun(false);
                  setTimeMinutesHKT(getCurrentHktMinutes());
                }}
              >
                {formatMinutesAsTime(timeMinutesHKT)}
              </button>
              <input
                type="range"
                className="sun-range"
                min={7 * 60}
                max={23 * 60 + 30}
                step={15}
                value={Math.max(
                  7 * 60,
                  Math.min(23 * 60 + 30, timeMinutesHKT),
                )}
                onChange={(e) => {
                  setPlayingSun(false);
                  setTimeMinutesHKT(Number(e.target.value));
                }}
                aria-label={t.ariaTimeOfDay}
              />
            </div>
          </div>
        )}

        <div className="solar-bar-row">
          {/* Desktop Full Solar Pill */}
          <div className="solar-pill desktop-only">
            <button
              type="button"
              className={`play-sun-btn ${playingSun ? 'playing' : ''}`}
              onClick={() => setPlayingSun((v) => !v)}
              aria-label={playingSun ? t.ariaPauseSun : t.ariaPlaySun}
              title={playingSun ? t.ariaPauseSun : t.ariaPlaySun}
            >
              {playingSun ? (
                <Pause className="icon-xs" />
              ) : (
                <Play className="icon-xs" />
              )}
            </button>

            <button
              type="button"
              className="solar-time-btn mono"
              onClick={() => {
                setPlayingSun(false);
                setTimeMinutesHKT(getCurrentHktMinutes());
              }}
              title={t.now}
            >
              {formatMinutesAsTime(timeMinutesHKT)}
            </button>

            <input
              type="range"
              className="sun-range"
              min={7 * 60}
              max={23 * 60 + 30}
              step={15}
              value={Math.max(
                7 * 60,
                Math.min(23 * 60 + 30, timeMinutesHKT),
              )}
              onChange={(e) => {
                setPlayingSun(false);
                setTimeMinutesHKT(Number(e.target.value));
              }}
              aria-label={t.ariaTimeOfDay}
            />

            {solar.isDaylight ? (
              <span className="solar-angle mono hide-xs" title={solarLabel}>
                <Sun className="icon-2xs sun-ic" />
                {solarLabel}
              </span>
            ) : (
              <button
                type="button"
                className="solar-preview-btn"
                onClick={() => {
                  setPlayingSun(false);
                  setTimeMinutesHKT(14 * 60);
                }}
                title={t.previewSun}
              >
                <Sun className="icon-2xs sun-ic" />
                <span>{t.previewSun}</span>
              </button>
            )}

            <button
              type="button"
              className={`options-trigger ${controlsOpen || activeFilterCount > 0 ? 'active' : ''}`}
              onClick={toggleControls}
              aria-label={t.ariaOptions}
              title={t.ariaOptions}
            >
              <SlidersHorizontal className="icon-xs" />
              {activeFilterCount > 0 && (
                <span className="filter-dot">{activeFilterCount}</span>
              )}
            </button>
          </div>

          {/* Mobile Compact Time Pill (hidden when Stay Dry is active) */}
          {!rainMode && (
            <button
              type="button"
              className={`time-pill-trigger mobile-only ${timeDrawerOpen ? 'active' : ''}`}
              onClick={toggleTimeDrawer}
              aria-label={t.bestTimeTitle}
            >
              <Clock className="icon-xs" />
              <span className="mono">{formatMinutesAsTime(timeMinutesHKT)}</span>
              {timeDrawerOpen ? (
                <ChevronDown className="icon-2xs" />
              ) : (
                <ChevronUp className="icon-2xs" />
              )}
            </button>
          )}

          <button
            type="button"
            className="locate-fab"
            onClick={() => fetchGpsLocation()}
            disabled={locating}
            aria-label={t.myLocation}
            title={t.myLocation}
          >
            <LocateFixed className={`icon-sm ${locating ? 'spin' : ''}`} />
          </button>
        </div>
      </div>
    </div>
  );
}

export default App;
