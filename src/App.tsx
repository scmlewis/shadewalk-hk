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
  Snowflake,
  Sun,
  Thermometer,
  Umbrella,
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
  const [manifest, setManifest] = useState<TileManifest | null>(null);
  const [loadedTilesCount, setLoadedTilesCount] = useState<number>(0);
  const [routingPending, setRoutingPending] = useState<boolean>(false);
  const [stitchedBbox, setStitchedBbox] = useState<
    [number, number, number, number]
  >([114.15, 22.27, 114.175, 22.29]);

  const [graph, setGraph] = useState<ParsedGraphData | null>(null);
  const [buildings, setBuildings] = useState<BuildingDataset | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [weather, setWeather] = useState<HkoWeather | null>(null);

  const [showShadows, setShowShadows] = useState(true);
  const [showNetwork, setShowNetwork] = useState(false);
  const [showSteps, setShowSteps] = useState(false);
  const [copiedShare, setCopiedShare] = useState(false);
  const [levelFilter, setLevelFilter] = useState<number | 'all'>('all');
  const [visibleCovers, setVisibleCovers] = useState<Record<CoverType, boolean>>(
    {
      indoor: true,
      covered: true,
      exposed: true,
    },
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

  // Sync theme to document root & localStorage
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
        setManifest(m);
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
        setLoadedTilesCount(meta.tileKeys.length);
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

  // Debounced territory-wide bilingual place search (HK Quick Landmarks + HK Gov ALS)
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
        const coords: [number, number] = [
          pos.coords.longitude,
          pos.coords.latitude,
        ];
        setUserLocation(coords);
        setLocating(false);
      },
      () => setLocating(false),
      { enableHighAccuracy: true, timeout: 8000 },
    );
  };

  const toggleCover = (cover: CoverType) => {
    setVisibleCovers((prev) => ({ ...prev, [cover]: !prev[cover] }));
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

      {/* Top Safe-Area Header */}
      <header className="top-bar">
        <div className="header-row">
          <div className="brand-pill">
            <Compass className="icon-sm brand-icon" />
            <div>
              <div className="brand-title">ShadeWalk HK</div>
              <div className="brand-subtitle">
                {manifest
                  ? `All Hong Kong · ${loadedTilesCount || 1} tiles active`
                  : 'Loading Hong Kong 3D tiles…'}
              </div>
            </div>

            {/* Direct Full-HK Search Trigger */}
            <button
              type="button"
              className="header-search-btn"
              onClick={() => openSearch('destination')}
              title="Search any building, mall, estate, or MTR station in Hong Kong"
            >
              <Search className="icon-xs muted" />
              <span>Search anywhere in Hong Kong…</span>
            </button>

            {weather && (
              <div className="weather-pill" title={`HKO · ${weather.station}`}>
                <Thermometer className="icon-xs" />
                <span>{weather.tempC}°C</span>
                {weather.uvIndex !== null && (
                  <span className="uv-tag">UV {weather.uvIndex}</span>
                )}
              </div>
            )}

            <div
              className={`solar-pill ${solar.isDaylight ? 'day' : 'night'}`}
              title={`Sun angle on ${dateStr} at ${formatMinutesAsTime(timeMinutesHKT)} HKT`}
            >
              {solar.isDaylight ? (
                <Sun className="icon-xs" />
              ) : (
                <Moon className="icon-xs" />
              )}
              <span>{solar.label}</span>
            </div>

            <button
              type="button"
              className="theme-btn"
              onClick={() =>
                setTheme((t) => (t === 'light' ? 'dark' : 'light'))
              }
              aria-label="Toggle dark mode"
              title={
                theme === 'light'
                  ? 'Switch to Dark Mode'
                  : 'Switch to Light Mode'
              }
            >
              {theme === 'light' ? (
                <Moon className="icon-xs" />
              ) : (
                <Sun className="icon-xs" />
              )}
            </button>
          </div>
        </div>

        <div className="controls-row">
          {/* Interactive HKT Time-of-Day Scrubber + Solar Time-Lapse */}
          <div
            className="time-scrubber"
            title="Scrub or play HKT time to watch 3D building shadows sweep across HK"
          >
            <button
              type="button"
              className={`play-sun-btn ${playingSun ? 'playing' : ''}`}
              onClick={() => setPlayingSun((v) => !v)}
              aria-label={
                playingSun ? 'Pause sun timelapse' : 'Play sun timelapse'
              }
              title={
                playingSun
                  ? 'Pause sun time-lapse'
                  : 'Play sun time-lapse (07:30–18:30)'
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
              min={7 * 60}
              max={23 * 60 + 30}
              step={15}
              value={Math.max(7 * 60, Math.min(23 * 60 + 30, timeMinutesHKT))}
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

          {/* Date / Season Picker */}
          <div
            className="level-pills"
            role="group"
            aria-label="Season / date selector"
          >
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
              title="Pick any date of the year"
            />
          </div>

          {/* 3D Skyscraper Shadows Toggle */}
          <button
            type="button"
            className={`network-toggle ${showShadows ? 'active' : ''}`}
            onClick={() => setShowShadows((v) => !v)}
            title="Toggle 3D buildings and live projected sun shadows"
          >
            <Building2 className="icon-xs" />
            <span>3D Shadows</span>
          </button>

          {/* High-Heat / UV Multiplier Toggle */}
          {solar.isDaylight && (
            <button
              type="button"
              className={`network-toggle ${heatBoost ? 'heat-active' : ''}`}
              onClick={() => setHeatBoost((v) => !v)}
              title="Apply β_env=1.35× penalty to sun-exposed streets"
            >
              <Flame className="icon-xs" />
              <span>{heatBoost ? `Heat ${envMultiplier}×` : 'Heat Boost'}</span>
            </button>
          )}

          {/* Accessibility: Step-Free (No Stairs) Toggle */}
          <button
            type="button"
            className={`network-toggle ${avoidStairs ? 'stepfree-active' : ''}`}
            onClick={() => setAvoidStairs((v) => !v)}
            title="Avoid stairs (use ramps, escalators, and lifts only)"
          >
            <Accessibility className="icon-xs" />
            <span>Step-Free</span>
          </button>

          {/* Optional Network Overlay Toggle */}
          <button
            type="button"
            className={`network-toggle ${showNetwork ? 'active' : ''}`}
            onClick={() => setShowNetwork((v) => !v)}
          >
            {showNetwork ? (
              <Eye className="icon-xs" />
            ) : (
              <EyeOff className="icon-xs" />
            )}
            <span>Network</span>
          </button>

          {/* 3D Floor Filter (when Network overlay is active) */}
          {showNetwork && graph && (
            <div className="level-pills" role="group" aria-label="Floor level">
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

        {pickMode !== 'none' && (
          <div className="pick-banner">
            <MapPin className="icon-xs" />
            <span>
              Tap anywhere in Hong Kong to set{' '}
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

      {/* On-Demand GPS Button */}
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

      {/* Bottom Safe-Area Sheet */}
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
                  placeholder={`Search anywhere in Hong Kong (EN / 中文)...`}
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
                title="Swap A and B"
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

            {/* Dual-Route Trade-off Headline */}
            {baseline && shaded ? (
              <>
                <div className="tradeoff-headline">
                  {shaded.cover.totalShadePct > baseline.cover.totalShadePct ? (
                    <>
                      Walk <strong>+{extraMins} min</strong> to boost total shade
                      from <strong>{baseline.cover.totalShadePct}%</strong> to{' '}
                      <strong className="badge-indoor">
                        {shaded.cover.totalShadePct}%
                      </strong>
                    </>
                  ) : (
                    <>
                      Optimal route is{' '}
                      <strong className="badge-indoor">
                        {shaded.cover.totalShadePct}%
                      </strong>{' '}
                      shaded ({formatMinutesAsTime(timeMinutesHKT)} HKT)
                    </>
                  )}
                </div>

                <div className="compare-grid">
                  <button
                    type="button"
                    className={`compare-card shaded-card ${focusedRoute === 'shaded' ? 'selected' : ''}`}
                    onClick={() => setFocusedRoute('shaded')}
                  >
                    <div className="compare-title">Shaded / AC Route</div>
                    <div className="compare-metric">
                      <strong>{shaded.durationMin} min</strong>
                      <span>{shaded.distanceM} m</span>
                    </div>
                    <div className="compare-sub">
                      AC/Roof {shaded.cover.shelteredPct}% • Bldg Shade{' '}
                      {Math.max(
                        0,
                        shaded.cover.totalShadePct - shaded.cover.shelteredPct,
                      )}
                      %
                    </div>
                  </button>

                  <button
                    type="button"
                    className={`compare-card baseline-card ${focusedRoute === 'baseline' ? 'selected' : ''}`}
                    onClick={() => setFocusedRoute('baseline')}
                  >
                    <div className="compare-title">Fastest (Baseline)</div>
                    <div className="compare-metric">
                      <strong>{baseline.durationMin} min</strong>
                      <span>{baseline.distanceM} m</span>
                    </div>
                    <div className="compare-sub">
                      AC/Roof {baseline.cover.shelteredPct}% • Bldg Shade{' '}
                      {Math.max(
                        0,
                        baseline.cover.totalShadePct -
                          baseline.cover.shelteredPct,
                      )}
                      %
                    </div>
                  </button>
                </div>

                {/* 3D Level Transition Chips + Expandable Step-by-Step Toggle */}
                {activeRoute && activeRoute.transitions.length > 0 && (
                  <div className="transitions-row">
                    <div className="transitions-strip">
                      {activeRoute.transitions.map((t, idx) => (
                        <span
                          key={`${t.nodeId}-${idx}`}
                          className="transition-chip"
                        >
                          {t.text}
                        </span>
                      ))}
                    </div>
                    {groupedSteps.length > 0 && (
                      <button
                        type="button"
                        className="steps-toggle-btn"
                        onClick={() => setShowSteps((v) => !v)}
                      >
                        <span>Steps ({groupedSteps.length})</span>
                        {showSteps ? (
                          <ChevronDown className="icon-xs" />
                        ) : (
                          <ChevronUp className="icon-xs" />
                        )}
                      </button>
                    )}
                  </div>
                )}

                {showSteps && groupedSteps.length > 0 && (
                  <ol className="steps-list">
                    {groupedSteps.map((step) => (
                      <li key={step.id} className="step-item">
                        <span className={`step-dot type-${step.visualType}`} />
                        <span className="step-label">{step.label}</span>
                        <span className="step-dist">{step.distanceM} m</span>
                      </li>
                    ))}
                  </ol>
                )}
              </>
            ) : routingPending ? (
              <div className="tradeoff-headline muted">
                Stitching Hong Kong 3D tiles & computing routes…
              </div>
            ) : (
              <div className="tradeoff-headline muted">
                No walkable path connects these two points (e.g. separated by
                Victoria Harbour or closed passages).
              </div>
            )}

            {/* Shade Priority Slider */}
            <div className="slider-row">
              <label htmlFor="shade-slider" className="slider-label">
                <span>Fastest</span>
                <strong>Shade Priority: {shadePriority.toFixed(1)}×</strong>
                <span>Max AC</span>
              </label>
              <input
                id="shade-slider"
                type="range"
                min="0"
                max="3"
                step="0.2"
                value={shadePriority}
                onChange={(e) => setShadePriority(Number(e.target.value))}
              />
            </div>

            {/* Compact Legend + Worker Timing + Share */}
            <div className="legend-footer">
              <div className="legend-mini">
                <button
                  type="button"
                  className={`mini-chip indoor ${visibleCovers.indoor ? 'on' : 'off'}`}
                  onClick={() => toggleCover('indoor')}
                >
                  <Snowflake className="icon-xs" /> AC
                </button>
                <button
                  type="button"
                  className={`mini-chip covered ${visibleCovers.covered ? 'on' : 'off'}`}
                  onClick={() => toggleCover('covered')}
                >
                  <Umbrella className="icon-xs" /> Covered
                </button>
                <span className="mini-chip bldg-shade on">
                  <Building2 className="icon-xs" /> Bldg Shade
                </span>
                <button
                  type="button"
                  className={`mini-chip exposed ${visibleCovers.exposed ? 'on' : 'off'}`}
                  onClick={() => toggleCover('exposed')}
                >
                  <Sun className="icon-xs" /> Sun
                </button>
              </div>
              <div className="footer-right">
                {routes && (
                  <span className="worker-time">
                    A* {routes.computeTimeMs.toFixed(1)} ms
                  </span>
                )}
                <button
                  type="button"
                  className="share-btn"
                  onClick={handleShareRoute}
                  title="Copy shareable route link"
                >
                  {copiedShare ? (
                    <>
                      <Check className="icon-xs" /> Copied
                    </>
                  ) : (
                    <>
                      <Share2 className="icon-xs" /> Share
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

export default App;
