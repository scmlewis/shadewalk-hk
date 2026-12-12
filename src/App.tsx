import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Accessibility,
  ArrowLeftRight,
  Building2,
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Compass,
  Eye,
  EyeOff,
  Flame,
  Layers,
  LocateFixed,
  MapPin,
  Moon,
  Pause,
  Play,
  Search,
  Share2,
  SlidersHorizontal,
  Sun,
  Thermometer,
  X,
} from 'lucide-react';
import {
  ShadeMap,
  type FocusedRoute,
  type PickMode,
  type ThemeMode,
} from './components/ShadeMap';
import {
  HK_BOUNDS,
  HK_HUB_PRESETS,
  HK_QUICK_LANDMARKS,
} from './config/hkHubs';
import {
  formatMinutesAsTime,
  getCurrentHktMinutes,
} from './routing/engine';
import type {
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
} from './services/hkApis';
import type { BuildingDataset } from './types/buildings';
import type { CoverType } from './types/graph';
import type { TileManifest } from './types/tiles';
import {
  formatLevel,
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
}

type SearchTarget = 'origin' | 'destination' | null;

function getInitialTheme(): ThemeMode {
  if (typeof window === 'undefined') return 'light';
  const saved = window.localStorage.getItem('shadewalk-theme');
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
}

function groupRouteSteps(route: RouteResult | null): GroupedStep[] {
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
      continue;
    }

    const lvlStr = seg.vLevel === 0 ? 'Ground' : formatLevel(seg.vLevel);
    let label: string;
    if (seg.mode === 'escalator') label = `Take escalator to ${lvlStr}`;
    else if (seg.mode === 'stairs') label = `Take stairs to ${lvlStr}`;
    else if (seg.mode === 'lift') label = `Take lift to ${lvlStr}`;
    else if (visualType === 'indoor') label = `Indoor AC walkway (${lvlStr})`;
    else if (visualType === 'covered') label = `Covered walkway (${lvlStr})`;
    else if (visualType === 'building-shaded')
      label = `Skyscraper-shaded street (${lvlStr})`;
    else label = `Sun-exposed street (${lvlStr})`;

    steps.push({
      id: `${seg.edgeId}-${steps.length}`,
      visualType,
      level: seg.vLevel,
      mode: seg.mode,
      distanceM: seg.len,
      label,
    });
  }

  return steps;
}

function readUrlInit() {
  if (typeof window === 'undefined') return null;
  const p = new URLSearchParams(window.location.search);
  const parsePair = (
    coordStr: string | null,
    name: string | null,
  ): SelectedEndpoint | null => {
    if (!coordStr) return null;
    const [lon, lat] = coordStr.split(',').map(Number);
    if (Number.isNaN(lon) || Number.isNaN(lat)) return null;
    return {
      lon,
      lat,
      displayName: name || `${lat.toFixed(4)}, ${lon.toFixed(4)}`,
    };
  };

  return {
    origin: parsePair(p.get('a'), p.get('an')),
    dest: parsePair(p.get('b'), p.get('bn')),
    shadePriority: p.get('p') ? Number(p.get('p')) : null,
    timeMinutesHKT: p.get('t') ? Number(p.get('t')) : null,
    dateStr: p.get('date') || null,
    avoidStairs: p.get('sf') === '1',
  };
}

export function App() {
  const urlInit = useMemo(() => readUrlInit(), []);
  const workerRef = useRef<RoutingWorkerClient | null>(null);
  const [workerReady, setWorkerReady] = useState(false);

  const [theme, setTheme] = useState<ThemeMode>(getInitialTheme);
  const [routingPending, setRoutingPending] = useState<boolean>(false);
  const [stitchedBbox, setStitchedBbox] = useState<
    [number, number, number, number]
  >([114.15, 22.27, 114.175, 22.29]);

  const [graph, setGraph] = useState<ParsedGraphData | null>(null);
  const [buildings, setBuildings] = useState<BuildingDataset | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [weather, setWeather] = useState<HkoWeather | null>(null);

  // Mobile-first collapsible UI states
  const [controlsOpen, setControlsOpen] = useState(false);
  const [sheetCollapsed, setSheetCollapsed] = useState(false);

  const [showShadows, setShowShadows] = useState(true);
  const [showNetwork, setShowNetwork] = useState(false);
  const [showSteps, setShowSteps] = useState(false);
  const [copiedShare, setCopiedShare] = useState(false);
  const [levelFilter, setLevelFilter] = useState<number | 'all'>('all');
  const visibleCovers: Record<CoverType, boolean> = useMemo(
    () => ({ indoor: true, covered: true, exposed: true }),
    [],
  );

  const defaultHub = HK_HUB_PRESETS[0];
  const [origin, setOrigin] = useState<SelectedEndpoint>(() => {
    if (urlInit?.origin) return urlInit.origin;
    return {
      lon: defaultHub.origin.lon,
      lat: defaultHub.origin.lat,
      displayName: defaultHub.origin.name,
    };
  });
  const [destination, setDestination] = useState<SelectedEndpoint>(() => {
    if (urlInit?.dest) return urlInit.dest;
    return {
      lon: defaultHub.dest.lon,
      lat: defaultHub.dest.lat,
      displayName: defaultHub.dest.name,
    };
  });

  const [shadePriority, setShadePriority] = useState<number>(
    urlInit?.shadePriority !== null &&
      urlInit?.shadePriority !== undefined &&
      !Number.isNaN(urlInit.shadePriority)
      ? urlInit.shadePriority
      : 2.0,
  );
  const [timeMinutesHKT, setTimeMinutesHKT] = useState<number>(
    urlInit?.timeMinutesHKT !== null &&
      urlInit?.timeMinutesHKT !== undefined &&
      !Number.isNaN(urlInit.timeMinutesHKT)
      ? urlInit.timeMinutesHKT
      : 14 * 60,
  );
  const [dateStr, setDateStr] = useState<string>(
    () => urlInit?.dateStr || getTodayHktDateString(),
  );
  const [heatBoost, setHeatBoost] = useState<boolean>(false);
  const [avoidStairs, setAvoidStairs] = useState<boolean>(
    urlInit?.avoidStairs ?? false,
  );
  const [playingSun, setPlayingSun] = useState<boolean>(false);
  const [focusedRoute, setFocusedRoute] = useState<FocusedRoute>('shaded');
  const [pickMode, setPickMode] = useState<PickMode>('none');

  const seasonPresets = useMemo(() => getSeasonPresets(), []);

  // Place search drawer state (territory-wide Hong Kong)
  const [searchTarget, setSearchTarget] = useState<SearchTarget>(null);
  const [searchText, setSearchText] = useState('');
  const [suggestions, setSuggestions] =
    useState<PlaceSuggestion[]>(HK_QUICK_LANDMARKS);
  const [searching, setSearching] = useState(false);

  const [routes, setRoutes] = useState<DualRouteResponse | null>(null);
  const [userLocation, setUserLocation] = useState<[number, number] | null>(
    null,
  );
  const [locating, setLocating] = useState(false);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    window.localStorage.setItem('shadewalk-theme', theme);
  }, [theme]);

  const midLat = (origin.lat + destination.lat) * 0.5;
  const midLon = (origin.lon + destination.lon) * 0.5;
  const solar = getSolarContext(timeMinutesHKT, dateStr, midLat, midLon);
  const envMultiplier = computeEnvMultiplier(solar, weather, heatBoost);

  // Initialize persistent Web Worker + load HK territory tile manifest + HKO weather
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

    return () => {
      active = false;
      client.dispose();
      workerRef.current = null;
    };
  }, []);

  // Solar time-lapse playback (sweeps 07:30 -> 18:30 HKT smoothly)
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

    let cancelled = false;
    setRoutingPending(true);
    client
      .computeTiledDualRoutes({
        origin: { lon: origin.lon, lat: origin.lat },
        destination: { lon: destination.lon, lat: destination.lat },
        shadePriority,
        timeMinutesHKT,
        envMultiplier,
        avoidStairs,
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
        if (meta.graph) setGraph(parseRoutingGraph(meta.graph));
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setRoutingPending(false);
          setError(err instanceof Error ? err.message : 'Routing failed');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    workerReady,
    origin,
    destination,
    shadePriority,
    timeMinutesHKT,
    envMultiplier,
    avoidStairs,
    solar.altitudeDeg,
    solar.azimuthDeg,
  ]);

  // Debounced territory-wide bilingual place search
  useEffect(() => {
    if (!searchTarget) return;
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => {
      setSearching(true);
      searchHkPlaces(searchText, HK_BOUNDS, HK_QUICK_LANDMARKS, ctrl.signal)
        .then((list) => {
          setSuggestions(list);
          setSearching(false);
        })
        .catch(() => setSearching(false));
    }, 180);

    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [searchText, searchTarget]);

  const openSearch = (target: 'origin' | 'destination') => {
    setPickMode('none');
    setControlsOpen(false);
    setSheetCollapsed(false);
    setSearchTarget(target);
    setSearchText('');
    setSuggestions(HK_QUICK_LANDMARKS);
  };

  const handleSelectPlace = (place: PlaceSuggestion) => {
    const endpoint: SelectedEndpoint = {
      lon: place.lon,
      lat: place.lat,
      displayName: place.name,
    };
    if (searchTarget === 'origin') setOrigin(endpoint);
    else if (searchTarget === 'destination') setDestination(endpoint);
    setSearchTarget(null);
  };

  const handleSwap = () => {
    setOrigin(destination);
    setDestination(origin);
  };

  const handleMapPick = (lon: number, lat: number) => {
    const label = `Pinned (${lat.toFixed(4)}, ${lon.toFixed(4)})`;
    if (pickMode === 'origin') {
      setOrigin({ lon, lat, displayName: label });
    } else if (pickMode === 'destination') {
      setDestination({ lon, lat, displayName: label });
    }
    setPickMode('none');
  };

  const handleLocateMe = () => {
    if (!navigator.geolocation) return;
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setUserLocation([pos.coords.longitude, pos.coords.latitude]);
        setLocating(false);
      },
      () => setLocating(false),
      { enableHighAccuracy: true, timeout: 8000 },
    );
  };

  const handleShareRoute = async () => {
    const params = new URLSearchParams({
      a: `${origin.lon.toFixed(5)},${origin.lat.toFixed(5)}`,
      an: origin.displayName,
      b: `${destination.lon.toFixed(5)},${destination.lat.toFixed(5)}`,
      bn: destination.displayName,
      p: shadePriority.toFixed(1),
      t: String(timeMinutesHKT),
      date: dateStr,
      ...(avoidStairs ? { sf: '1' } : {}),
    });
    const shareUrl = `${window.location.origin}${window.location.pathname}?${params.toString()}`;
    window.history.replaceState(null, '', `?${params.toString()}`);

    try {
      if (navigator.share) {
        await navigator.share({
          title: `ShadeWalk HK: ${origin.displayName} → ${destination.displayName}`,
          url: shareUrl,
        });
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(shareUrl);
      }
      setCopiedShare(true);
      window.setTimeout(() => setCopiedShare(false), 2000);
    } catch {
      // User cancelled share sheet
    }
  };

  const baseline = routes?.baseline ?? null;
  const shaded = routes?.shaded ?? null;
  const activeRoute = focusedRoute === 'shaded' ? shaded : baseline;
  const groupedSteps = useMemo(
    () => groupRouteSteps(activeRoute),
    [activeRoute],
  );
  const extraMins =
    baseline && shaded
      ? Math.max(0, shaded.durationMin - baseline.durationMin)
      : 0;

  const activeFilterCount =
    (avoidStairs ? 1 : 0) + (heatBoost ? 1 : 0) + (showNetwork ? 1 : 0);

  return (
    <div className="app-shell">
      <ShadeMap
        graph={graph}
        buildings={buildings}
        bbox={stitchedBbox}
        center={[midLon, midLat]}
        solar={solar}
        theme={theme}
        showShadows={showShadows}
        showNetwork={showNetwork}
        levelFilter={levelFilter}
        visibleCovers={visibleCovers}
        userLocation={userLocation}
        routes={routes}
        focusedRoute={focusedRoute}
        pickMode={pickMode}
        onMapPick={handleMapPick}
      />

      {/* Single-Row Mobile-First Floating Top Bar */}
      <header className="top-bar">
        <div className="top-search-bar">
          <Compass className="icon-sm brand-icon" />

          <button
            type="button"
            className="search-trigger"
            onClick={() => openSearch('destination')}
          >
            <Search className="icon-xs muted" />
            <span className="search-trigger-text">
              Search anywhere in Hong Kong…
            </span>
          </button>

          <button
            type="button"
            className={`env-badge ${controlsOpen ? 'active' : ''}`}
            onClick={() => setControlsOpen((v) => !v)}
            title="Sun, time, season & map options"
          >
            {weather && (
              <span className="env-temp">
                <Thermometer className="icon-xs" />
                {weather.tempC}°
              </span>
            )}
            <span className="env-sun">
              {solar.isDaylight ? (
                <Sun className="icon-xs" />
              ) : (
                <Moon className="icon-xs" />
              )}
              <span className="hide-xs">{solar.label}</span>
            </span>
          </button>

          <button
            type="button"
            className={`icon-action-btn ${controlsOpen || activeFilterCount > 0 ? 'active' : ''}`}
            onClick={() => setControlsOpen((v) => !v)}
            aria-label="Sun and map options"
            title="Time, season, shadows & accessibility"
          >
            <SlidersHorizontal className="icon-xs" />
            {activeFilterCount > 0 && (
              <span className="filter-dot">{activeFilterCount}</span>
            )}
          </button>

          <button
            type="button"
            className="icon-action-btn"
            onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
            aria-label="Toggle dark mode"
            title={
              theme === 'light' ? 'Switch to Dark Mode' : 'Switch to Light Mode'
            }
          >
            {theme === 'light' ? (
              <Moon className="icon-xs" />
            ) : (
              <Sun className="icon-xs" />
            )}
          </button>
        </div>

        {/* Collapsible Sun / Time / Layer Options Popover (keeps map unobstructed!) */}
        {controlsOpen && (
          <div className="controls-popover">
            <div className="popover-row">
              <button
                type="button"
                className={`play-sun-btn ${playingSun ? 'playing' : ''}`}
                onClick={() => setPlayingSun((v) => !v)}
                aria-label={
                  playingSun ? 'Pause sun timelapse' : 'Play sun timelapse'
                }
              >
                {playingSun ? (
                  <Pause className="icon-xs" />
                ) : (
                  <Play className="icon-xs" />
                )}
              </button>
              <Clock className="icon-xs muted" />
              <strong className="time-readout">
                {formatMinutesAsTime(timeMinutesHKT)}
              </strong>
              <input
                type="range"
                className="flex-range"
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
                aria-label="HKT time of day"
              />
              <button
                type="button"
                className="pill-btn"
                onClick={() => {
                  setPlayingSun(false);
                  setTimeMinutesHKT(getCurrentHktMinutes());
                }}
              >
                Now
              </button>
            </div>

            <div className="popover-row wrap">
              <Calendar className="icon-xs muted" />
              {seasonPresets.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className={`pill-btn ${dateStr === preset.dateStr ? 'active' : ''}`}
                  onClick={() => setDateStr(preset.dateStr)}
                >
                  {preset.label}
                </button>
              ))}
              <input
                type="date"
                className="date-input"
                value={dateStr}
                onChange={(e) => e.target.value && setDateStr(e.target.value)}
                aria-label="Custom date"
              />
            </div>

            <div className="popover-row wrap">
              <button
                type="button"
                className={`chip-toggle ${showShadows ? 'active' : ''}`}
                onClick={() => setShowShadows((v) => !v)}
              >
                <Building2 className="icon-xs" /> 3D Shadows
              </button>

              {solar.isDaylight && (
                <button
                  type="button"
                  className={`chip-toggle ${heatBoost ? 'heat-active' : ''}`}
                  onClick={() => setHeatBoost((v) => !v)}
                >
                  <Flame className="icon-xs" />{' '}
                  {heatBoost ? `Heat ${envMultiplier}×` : 'Heat Boost'}
                </button>
              )}

              <button
                type="button"
                className={`chip-toggle ${avoidStairs ? 'stepfree-active' : ''}`}
                onClick={() => setAvoidStairs((v) => !v)}
              >
                <Accessibility className="icon-xs" /> Step-Free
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
                Network
              </button>
            </div>

            {showNetwork && graph && (
              <div className="popover-row wrap">
                <Layers className="icon-xs muted" />
                <button
                  type="button"
                  className={`pill-btn ${levelFilter === 'all' ? 'active' : ''}`}
                  onClick={() => setLevelFilter('all')}
                >
                  All
                </button>
                {graph.levels.map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    className={`pill-btn ${levelFilter === lvl ? 'active' : ''}`}
                    onClick={() => setLevelFilter(lvl)}
                  >
                    {formatLevel(lvl)}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {pickMode !== 'none' && (
          <div className="pick-banner">
            <MapPin className="icon-xs" />
            <span>
              Tap map to set{' '}
              <strong>
                {pickMode === 'origin' ? 'Origin (A)' : 'Destination (B)'}
              </strong>
            </span>
            <button
              type="button"
              className="pick-cancel"
              onClick={() => setPickMode('none')}
            >
              Cancel
            </button>
          </div>
        )}
      </header>

      {/* Bottom Dock: Locate FAB + Collapsible Mobile-First Sheet */}
      <div className="bottom-dock">
        <div className="dock-actions">
          <button
            type="button"
            className="locate-fab"
            onClick={handleLocateMe}
            disabled={locating}
            aria-label="Locate me"
            title="Locate me (single GPS fetch)"
          >
            <LocateFixed className={`icon-md ${locating ? 'spin' : ''}`} />
          </button>
        </div>

        <section className="bottom-sheet">
          {error && <div className="error-banner">{error}</div>}

          {searchTarget ? (
            <div className="search-drawer">
              <div className="search-header">
                <div className="search-input-wrap">
                  <Search className="icon-sm muted" />
                  <input
                    type="text"
                    autoFocus
                    value={searchText}
                    onChange={(e) => setSearchText(e.target.value)}
                    placeholder="Search anywhere in Hong Kong (EN / 中文)…"
                  />
                </div>
                <button
                  type="button"
                  className="icon-close"
                  onClick={() => setSearchTarget(null)}
                  aria-label="Close search"
                >
                  <X className="icon-sm" />
                </button>
              </div>

              <button
                type="button"
                className="tap-map-row"
                onClick={() => {
                  setPickMode(searchTarget);
                  setSearchTarget(null);
                }}
              >
                <MapPin className="icon-sm brand-icon" />
                <span>Drop pin directly on map</span>
              </button>

              <div className="suggestion-list">
                {searching && (
                  <div className="suggestion-empty">Searching HK addresses…</div>
                )}
                {!searching && suggestions.length === 0 && (
                  <div className="suggestion-empty">
                    No Hong Kong addresses matched your query.
                  </div>
                )}
                {suggestions.map((place) => (
                  <button
                    key={place.id}
                    type="button"
                    className="suggestion-item"
                    onClick={() => handleSelectPlace(place)}
                  >
                    <div className="suggestion-name">{place.name}</div>
                    <div className="suggestion-sub">{place.sublabel}</div>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="route-panel">
              {/* Collapse / Peek Handle */}
              <button
                type="button"
                className="sheet-handle-btn"
                onClick={() => setSheetCollapsed((v) => !v)}
                aria-label={sheetCollapsed ? 'Expand route details' : 'Collapse route details'}
              >
                <span className="sheet-handle-bar" />
              </button>

              {/* Origin / Swap / Destination Row */}
              <div className="od-row">
                <button
                  type="button"
                  className="od-btn"
                  onClick={() => openSearch('origin')}
                >
                  <span className="dot dot-a">A</span>
                  <span className="od-label">{origin.displayName}</span>
                </button>

                <button
                  type="button"
                  className="swap-btn"
                  onClick={handleSwap}
                  aria-label="Swap origin and destination"
                >
                  <ArrowLeftRight className="icon-xs" />
                </button>

                <button
                  type="button"
                  className="od-btn"
                  onClick={() => openSearch('destination')}
                >
                  <span className="dot dot-b">B</span>
                  <span className="od-label">{destination.displayName}</span>
                </button>
              </div>

              {/* Compact Peek Summary vs. Expanded Route Card */}
              {baseline && shaded ? (
                sheetCollapsed ? (
                  <button
                    type="button"
                    className="peek-summary"
                    onClick={() => setSheetCollapsed(false)}
                  >
                    <span>
                      <strong>{shaded.durationMin} min</strong> ({shaded.distanceM} m) ·{' '}
                      <strong className="badge-indoor">
                        {shaded.cover.totalShadePct}% shade
                      </strong>{' '}
                      vs {baseline.cover.totalShadePct}%
                    </span>
                    <ChevronUp className="icon-sm muted" />
                  </button>
                ) : (
                  <>
                    <div className="headline-row">
                      <div className="tradeoff-headline">
                        {shaded.cover.totalShadePct >
                        baseline.cover.totalShadePct ? (
                          <>
                            <strong>+{extraMins} min</strong> →{' '}
                            <strong>{baseline.cover.totalShadePct}%</strong> to{' '}
                            <strong className="badge-indoor">
                              {shaded.cover.totalShadePct}% shade
                            </strong>
                          </>
                        ) : (
                          <>
                            <strong className="badge-indoor">
                              {shaded.cover.totalShadePct}% shaded
                            </strong>{' '}
                            ({formatMinutesAsTime(timeMinutesHKT)} HKT)
                          </>
                        )}
                      </div>

                      <div className="inline-tools">
                        {groupedSteps.length > 0 && (
                          <button
                            type="button"
                            className="mini-action-btn"
                            onClick={() => setShowSteps((v) => !v)}
                          >
                            Steps ({groupedSteps.length})
                            {showSteps ? (
                              <ChevronDown className="icon-xs" />
                            ) : (
                              <ChevronUp className="icon-xs" />
                            )}
                          </button>
                        )}
                        <button
                          type="button"
                          className="mini-action-btn"
                          onClick={handleShareRoute}
                          title="Copy shareable route link"
                        >
                          {copiedShare ? (
                            <Check className="icon-xs" />
                          ) : (
                            <Share2 className="icon-xs" />
                          )}
                        </button>
                      </div>
                    </div>

                    <div className="compare-grid">
                      <button
                        type="button"
                        className={`compare-card shaded-card ${focusedRoute === 'shaded' ? 'selected' : ''}`}
                        onClick={() => setFocusedRoute('shaded')}
                      >
                        <div className="compare-top">
                          <span className="compare-title">Shaded / AC</span>
                          <span className="compare-dist">{shaded.distanceM} m</span>
                        </div>
                        <div className="compare-metric">
                          <strong>{shaded.durationMin} min</strong>
                          <span className="compare-sub">
                            AC {shaded.cover.shelteredPct}% · Shade{' '}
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
                          <span className="compare-title">Fastest</span>
                          <span className="compare-dist">
                            {baseline.distanceM} m
                          </span>
                        </div>
                        <div className="compare-metric">
                          <strong>{baseline.durationMin} min</strong>
                          <span className="compare-sub">
                            AC {baseline.cover.shelteredPct}% · Shade{' '}
                            {Math.max(
                              0,
                              baseline.cover.totalShadePct -
                                baseline.cover.shelteredPct,
                            )}
                            %
                          </span>
                        </div>
                      </button>
                    </div>

                    {showSteps && groupedSteps.length > 0 && (
                      <ol className="steps-list">
                        {groupedSteps.map((step) => (
                          <li key={step.id} className="step-item">
                            <span
                              className={`step-dot type-${step.visualType}`}
                            />
                            <span className="step-label">{step.label}</span>
                            <span className="step-dist">
                              {step.distanceM} m
                            </span>
                          </li>
                        ))}
                      </ol>
                    )}

                    {/* Compact Shade Priority Slider + Subtle Color Legend */}
                    <div className="slider-footer">
                      <div className="slider-inline">
                        <span className="slider-cap">Fast</span>
                        <input
                          id="shade-slider"
                          type="range"
                          min="0"
                          max="3"
                          step="0.2"
                          value={shadePriority}
                          onChange={(e) =>
                            setShadePriority(Number(e.target.value))
                          }
                          aria-label="Shade priority"
                        />
                        <span className="slider-cap">Max AC</span>
                      </div>
                      <div className="dot-legend" aria-label="Route legend">
                        <span>
                          <i className="ldot indoor" />
                          AC
                        </span>
                        <span>
                          <i className="ldot covered" />
                          Roof
                        </span>
                        <span>
                          <i className="ldot shade" />
                          Shade
                        </span>
                        <span>
                          <i className="ldot sun" />
                          Sun
                        </span>
                      </div>
                    </div>
                  </>
                )
              ) : routingPending ? (
                <div className="tradeoff-headline muted">
                  Stitching Hong Kong 3D tiles…
                </div>
              ) : (
                <div className="tradeoff-headline muted">
                  No walkable path between these points (e.g. across Victoria
                  Harbour).
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

export default App;
