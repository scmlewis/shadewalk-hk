import { memo, useEffect, useRef } from 'react';
import maplibregl from 'maplibre-gl';
import type { DualRouteResponse, RouteResult } from '../routing/types';
import type { BuildingDataset } from '../types/buildings';
import type { CoverType } from '../types/graph';
import {
  buildEdgesGeoJson,
  buildNodesGeoJson,
  type ParsedGraphData,
} from '../utils/graphGeoJson';
import {
  buildBuildingsGeoJson,
  renderUnifiedShadowCanvas,
} from '../utils/shadowGeoJson';
import type { SolarContext } from '../utils/sunContext';

export type PickMode = 'none' | 'origin' | 'destination';
export type FocusedRoute = 'shaded' | 'baseline';
export type ThemeMode = 'light' | 'dark';

interface ShadeMapProps {
  graph: ParsedGraphData | null;
  buildings: BuildingDataset | null;
  bbox: [number, number, number, number];
  center: [number, number];
  solar: SolarContext;
  theme: ThemeMode;
  showShadows: boolean;
  showNetwork: boolean;
  levelFilter: number | 'all';
  visibleCovers: Record<CoverType, boolean>;
  userLocation: [number, number] | null;
  routes: DualRouteResponse | null;
  focusedRoute: FocusedRoute;
  highlightedCoords?: [number, number][] | null;
  pickMode: PickMode;
  onMapPick: (lon: number, lat: number) => void;
}

const STYLE_URLS: Record<ThemeMode, string> = {
  light: 'https://tiles.openfreemap.org/styles/positron',
  dark: 'https://tiles.openfreemap.org/styles/dark',
};

function bboxToCanvasCoords(
  bbox: [number, number, number, number],
): [[number, number], [number, number], [number, number], [number, number]] {
  return [
    [bbox[0], bbox[3]], // top-left
    [bbox[2], bbox[3]], // top-right
    [bbox[2], bbox[1]], // bottom-right
    [bbox[0], bbox[1]], // bottom-left
  ];
}

function routeToGeoJson(
  route: RouteResult | null,
): GeoJSON.FeatureCollection<GeoJSON.LineString> {
  if (!route) return { type: 'FeatureCollection', features: [] };
  return {
    type: 'FeatureCollection',
    features: route.segments.map((seg, idx) => ({
      type: 'Feature',
      id: idx,
      geometry: {
        type: 'LineString',
        coordinates: seg.coordinates,
      },
      properties: {
        visualType:
          seg.type === 'exposed' && seg.shadowFraction >= 0.5
            ? 'building-shaded'
            : seg.type,
        mode: seg.mode,
      },
    })),
  };
}

export const ShadeMap = memo(function ShadeMap({
  graph,
  buildings,
  bbox,
  center,
  solar,
  theme,
  showShadows,
  showNetwork,
  levelFilter,
  visibleCovers,
  userLocation,
  routes,
  focusedRoute,
  highlightedCoords,
  pickMode,
  onMapPick,
}: ShadeMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const shadowCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const userMarkerRef = useRef<maplibregl.Marker | null>(null);
  const originMarkerRef = useRef<maplibregl.Marker | null>(null);
  const destMarkerRef = useRef<maplibregl.Marker | null>(null);
  const lastFitKeyRef = useRef<string>('');
  const activeStyleThemeRef = useRef<ThemeMode>(theme);

  // Latest props ref so style reloads hydrate with fresh state
  const stateRef = useRef({
    graph,
    buildings,
    bbox,
    solar,
    theme,
    showShadows,
    showNetwork,
    levelFilter,
    visibleCovers,
    routes,
    focusedRoute,
    pickMode,
    onMapPick,
  });
  stateRef.current = {
    graph,
    buildings,
    bbox,
    solar,
    theme,
    showShadows,
    showNetwork,
    levelFilter,
    visibleCovers,
    routes,
    focusedRoute,
    pickMode,
    onMapPick,
  };

  function setupCustomLayers(map: maplibregl.Map) {
    const s = stateRef.current;
    const isDark = s.theme === 'dark';

    if (!shadowCanvasRef.current) {
      const c = document.createElement('canvas');
      c.width = 1024;
      c.height = 1024;
      shadowCanvasRef.current = c;
    }

    if (s.buildings && s.showShadows) {
      renderUnifiedShadowCanvas(
        shadowCanvasRef.current,
        s.buildings,
        s.bbox,
        s.solar.altitudeDeg,
        s.solar.azimuthDeg,
        s.theme,
      );
    }

    if (!map.getSource('building-shadows-canvas')) {
      map.addSource('building-shadows-canvas', {
        type: 'canvas',
        canvas: shadowCanvasRef.current,
        animate: false,
        coordinates: bboxToCanvasCoords(s.bbox),
      });
    }

    if (!map.getSource('buildings-3d')) {
      map.addSource('buildings-3d', {
        type: 'geojson',
        data: buildBuildingsGeoJson(s.buildings),
      });
    }

    if (!map.getSource('graph-edges')) {
      map.addSource('graph-edges', {
        type: 'geojson',
        data:
          s.showNetwork && s.graph
            ? buildEdgesGeoJson(
                s.graph.edges,
                s.graph.nodes,
                s.levelFilter,
                s.visibleCovers,
              )
            : { type: 'FeatureCollection', features: [] },
      });
    }

    if (!map.getSource('graph-nodes')) {
      map.addSource('graph-nodes', {
        type: 'geojson',
        data:
          s.showNetwork && s.graph
            ? buildNodesGeoJson(s.graph.nodes, s.levelFilter)
            : { type: 'FeatureCollection', features: [] },
      });
    }

    if (!map.getSource('route-baseline')) {
      map.addSource('route-baseline', {
        type: 'geojson',
        data: routeToGeoJson(s.routes?.baseline ?? null),
      });
    }

    if (!map.getSource('route-shaded')) {
      map.addSource('route-shaded', {
        type: 'geojson',
        data: routeToGeoJson(s.routes?.shaded ?? null),
      });
    }

    if (!map.getSource('step-highlight')) {
      map.addSource('step-highlight', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
    }

    const shadowVis = s.showShadows ? 'visible' : 'none';
    const netVis = s.showNetwork ? 'visible' : 'none';
    const focusShaded = s.focusedRoute === 'shaded';

    if (!map.getLayer('building-shadows-fill')) {
      map.addLayer({
        id: 'building-shadows-fill',
        type: 'raster',
        source: 'building-shadows-canvas',
        layout: { visibility: shadowVis },
        paint: {
          // Dark mode bakes exact alpha into the canvas (sunlit sheen + deep shadow), so use 1.0
          'raster-opacity': isDark ? 1.0 : 0.24,
          'raster-fade-duration': 0,
        },
      });
    }

    if (!map.getLayer('buildings-3d-extrusion')) {
      map.addLayer({
        id: 'buildings-3d-extrusion',
        type: 'fill-extrusion',
        source: 'buildings-3d',
        layout: { visibility: shadowVis },
        paint: {
          'fill-extrusion-color': isDark ? '#273142' : '#e5e2dc',
          'fill-extrusion-height': ['get', 'height'],
          'fill-extrusion-base': 0,
          'fill-extrusion-opacity': isDark ? 0.8 : 0.78,
        },
      });
    }

    if (!map.getLayer('edges-walk')) {
      map.addLayer({
        id: 'edges-walk',
        type: 'line',
        source: 'graph-edges',
        layout: {
          'line-cap': 'round',
          'line-join': 'round',
          visibility: netVis,
        },
        paint: {
          'line-color': [
            'match',
            ['get', 'type'],
            'indoor',
            isDark ? '#34d1c6' : '#0b7a75',
            'covered',
            isDark ? '#4adea8' : '#2d9a78',
            'exposed',
            isDark ? '#f59e42' : '#d96b27',
            '#94a3b8',
          ],
          'line-width': 2.5,
          'line-opacity': 0.55,
        },
      });
    }

    if (!map.getLayer('nodes-circle')) {
      map.addLayer({
        id: 'nodes-circle',
        type: 'circle',
        source: 'graph-nodes',
        layout: { visibility: netVis },
        paint: {
          'circle-radius': 3,
          'circle-color': isDark ? '#cbd5e1' : '#334155',
          'circle-opacity': 0.55,
        },
      });
    }

    if (!map.getLayer('route-baseline-casing')) {
      map.addLayer({
        id: 'route-baseline-casing',
        type: 'line',
        source: 'route-baseline',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': isDark ? '#0f172a' : '#ffffff',
          'line-width': 8,
          'line-opacity': 0.8,
        },
      });
    }

    if (!map.getLayer('route-baseline-line')) {
      map.addLayer({
        id: 'route-baseline-line',
        type: 'line',
        source: 'route-baseline',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': focusShaded
            ? isDark
              ? '#94a3b8'
              : '#475569'
            : isDark
              ? '#f8fafc'
              : '#0f172a',
          'line-width': focusShaded ? 4.5 : 6,
          'line-dasharray': [2.2, 2.0],
          'line-opacity': focusShaded ? 0.85 : 1,
        },
      });
    }

    if (!map.getLayer('route-shaded-casing')) {
      map.addLayer({
        id: 'route-shaded-casing',
        type: 'line',
        source: 'route-shaded',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': isDark ? '#0f172a' : '#ffffff',
          'line-width': 10.5,
          'line-opacity': focusShaded ? 0.96 : 0.4,
        },
      });
    }

    if (!map.getLayer('route-shaded-line')) {
      map.addLayer({
        id: 'route-shaded-line',
        type: 'line',
        source: 'route-shaded',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': [
            'match',
            ['get', 'visualType'],
            'indoor',
            isDark ? '#34d1c6' : '#0b7a75',
            'covered',
            isDark ? '#4adea8' : '#2d9a78',
            'building-shaded',
            isDark ? '#6e95d4' : '#3b5b8c',
            'exposed',
            isDark ? '#f59e42' : '#d96b27',
            '#0b7a75',
          ],
          'line-width': 6.5,
          'line-opacity': focusShaded ? 1 : 0.32,
        },
      });
    }

    if (!map.getLayer('step-highlight-glow')) {
      map.addLayer({
        id: 'step-highlight-glow',
        type: 'line',
        source: 'step-highlight',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': isDark ? '#34d1c6' : '#0b7a75',
          'line-width': 15,
          'line-opacity': 0.4,
          'line-blur': 4,
        },
      });
    }

    if (!map.getLayer('step-highlight-core')) {
      map.addLayer({
        id: 'step-highlight-core',
        type: 'line',
        source: 'step-highlight',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#ffffff',
          'line-width': 4.5,
          'line-opacity': 0.96,
        },
      });
    }
  }

  // Initialize MapLibre instance
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: STYLE_URLS[theme],
      center,
      zoom: 15.8,
      minZoom: 10.5,
      maxBounds: [
        [113.8, 22.12],
        [114.48, 22.59],
      ],
      pitch: 22,
      bearing: 0,
      attributionControl: false,
    });

    activeStyleThemeRef.current = theme;

    map.addControl(
      new maplibregl.AttributionControl({ compact: true }),
      'bottom-right',
    );
    map.addControl(
      new maplibregl.NavigationControl({ visualizePitch: true }),
      'top-right',
    );

    map.on('style.load', () => {
      setupCustomLayers(map);
    });

    map.on('click', (ev) => {
      if (stateRef.current.pickMode !== 'none') {
        stateRef.current.onMapPick(ev.lngLat.lng, ev.lngLat.lat);
      }
    });

    mapRef.current = map;

    return () => {
      userMarkerRef.current?.remove();
      originMarkerRef.current?.remove();
      destMarkerRef.current?.remove();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Switch MapLibre basemap style on Light <-> Dark toggle
  useEffect(() => {
    const map = mapRef.current;
    if (!map || activeStyleThemeRef.current === theme) return;
    activeStyleThemeRef.current = theme;
    map.setStyle(STYLE_URLS[theme], { diff: false });
  }, [theme]);

  // Cursor feedback when picking pin on map
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.getCanvas().style.cursor = pickMode !== 'none' ? 'crosshair' : '';
  }, [pickMode]);

  // Sync 3D building polygons + shadow canvas coordinates when stitched tiles change
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !buildings) return;
    const update = () => {
      const bSrc = map.getSource('buildings-3d') as
        | maplibregl.GeoJSONSource
        | undefined;
      bSrc?.setData(buildBuildingsGeoJson(buildings));

      const cSrc = map.getSource('building-shadows-canvas') as
        | maplibregl.CanvasSource
        | undefined;
      cSrc?.setCoordinates(bboxToCanvasCoords(bbox));
    };
    if (map.getSource('buildings-3d')) update();
    else map.once('style.load', update);
  }, [buildings, bbox]);

  // Sync live projected skyscraper shadows when solar angle, tiles, theme, or visibility changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !buildings || !showShadows) return;
    let rafId = 0;
    const scheduleUpdate = () => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        const canvas = shadowCanvasRef.current;
        const src = map.getSource('building-shadows-canvas') as
          | maplibregl.CanvasSource
          | undefined;
        if (!canvas || !src) return;
        renderUnifiedShadowCanvas(
          canvas,
          buildings,
          bbox,
          solar.altitudeDeg,
          solar.azimuthDeg,
          theme,
        );
        src.play();
        src.pause();
      });
    };
    if (map.getSource('building-shadows-canvas')) scheduleUpdate();
    else map.once('style.load', scheduleUpdate);
    return () => cancelAnimationFrame(rafId);
  }, [buildings, bbox, solar.altitudeDeg, solar.azimuthDeg, theme, showShadows]);

  // Toggle 3D buildings & shadow layer visibility
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const applyVis = () => {
      const vis = showShadows ? 'visible' : 'none';
      if (map.getLayer('building-shadows-fill')) {
        map.setLayoutProperty('building-shadows-fill', 'visibility', vis);
      }
      if (map.getLayer('buildings-3d-extrusion')) {
        map.setLayoutProperty('buildings-3d-extrusion', 'visibility', vis);
      }
    };
    if (map.getLayer('buildings-3d-extrusion')) applyVis();
    else map.once('style.load', applyVis);
  }, [showShadows]);

  // Toggle optional base network visibility
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const applyVis = () => {
      const vis = showNetwork ? 'visible' : 'none';
      if (map.getLayer('edges-walk')) {
        map.setLayoutProperty('edges-walk', 'visibility', vis);
      }
      if (map.getLayer('nodes-circle')) {
        map.setLayoutProperty('nodes-circle', 'visibility', vis);
      }
    };
    if (map.getLayer('edges-walk')) applyVis();
    else map.once('style.load', applyVis);
  }, [showNetwork]);

  // Sync filtered base graph lazily only when the walkway network overlay is enabled
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !graph || !showNetwork) return;
    const update = () => {
      const edgeSrc = map.getSource('graph-edges') as
        | maplibregl.GeoJSONSource
        | undefined;
      const nodeSrc = map.getSource('graph-nodes') as
        | maplibregl.GeoJSONSource
        | undefined;
      if (!edgeSrc || !nodeSrc) return;
      edgeSrc.setData(
        buildEdgesGeoJson(graph.edges, graph.nodes, levelFilter, visibleCovers),
      );
      nodeSrc.setData(buildNodesGeoJson(graph.nodes, levelFilter));
    };
    if (map.getSource('graph-edges')) update();
    else map.once('style.load', update);
  }, [graph, levelFilter, visibleCovers, showNetwork]);

  // Sync dual routes, A/B markers, and auto-fitBounds above the bottom sheet
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const updateRoutes = () => {
      const baseSrc = map.getSource('route-baseline') as
        | maplibregl.GeoJSONSource
        | undefined;
      const shadeSrc = map.getSource('route-shaded') as
        | maplibregl.GeoJSONSource
        | undefined;
      if (!baseSrc || !shadeSrc) return;

      baseSrc.setData(routeToGeoJson(routes?.baseline ?? null));
      shadeSrc.setData(routeToGeoJson(routes?.shaded ?? null));
    };

    if (map.getSource('route-shaded')) updateRoutes();
    else map.once('style.load', updateRoutes);

    if (!routes) {
      originMarkerRef.current?.remove();
      destMarkerRef.current?.remove();
      originMarkerRef.current = null;
      destMarkerRef.current = null;
      return;
    }

    if (!originMarkerRef.current) {
      const aEl = document.createElement('div');
      aEl.className = 'route-pin pin-origin';
      aEl.textContent = 'A';
      originMarkerRef.current = new maplibregl.Marker({ element: aEl })
        .setLngLat([routes.originNode.lon, routes.originNode.lat])
        .addTo(map);
    } else {
      originMarkerRef.current.setLngLat([
        routes.originNode.lon,
        routes.originNode.lat,
      ]);
    }

    if (!destMarkerRef.current) {
      const bEl = document.createElement('div');
      bEl.className = 'route-pin pin-dest';
      bEl.textContent = 'B';
      destMarkerRef.current = new maplibregl.Marker({ element: bEl })
        .setLngLat([routes.destNode.lon, routes.destNode.lat])
        .addTo(map);
    } else {
      destMarkerRef.current.setLngLat([
        routes.destNode.lon,
        routes.destNode.lat,
      ]);
    }

    const fitKey = `${bbox.join(',')}|${routes.originNode.id}-${routes.destNode.id}`;
    if (fitKey !== lastFitKeyRef.current) {
      lastFitKeyRef.current = fitKey;
      const bounds = new maplibregl.LngLatBounds();
      bounds.extend([routes.originNode.lon, routes.originNode.lat]);
      bounds.extend([routes.destNode.lon, routes.destNode.lat]);
      for (const r of [routes.baseline, routes.shaded]) {
        if (!r) continue;
        for (const seg of r.segments) {
          for (const pt of seg.coordinates) {
            bounds.extend(pt);
          }
        }
      }
      const isDesktop = window.innerWidth >= 768;
      map.fitBounds(bounds, {
        padding: isDesktop
          ? { top: 88, right: 64, bottom: 96, left: 432 }
          : { top: 84, right: 28, bottom: 280, left: 28 },
        maxZoom: 17.2,
        duration: 650,
      });
    }
  }, [routes, bbox]);

  // Emphasize the focused route (Shaded vs. Baseline)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const applyFocus = () => {
      if (
        !map.getLayer('route-shaded-line') ||
        !map.getLayer('route-baseline-line')
      ) {
        return;
      }
      const focusShaded = focusedRoute === 'shaded';
      const isDark = theme === 'dark';
      map.setPaintProperty(
        'route-shaded-line',
        'line-opacity',
        focusShaded ? 1 : 0.35,
      );
      map.setPaintProperty(
        'route-shaded-casing',
        'line-opacity',
        focusShaded ? 0.96 : 0.4,
      );
      map.setPaintProperty(
        'route-baseline-line',
        'line-opacity',
        focusShaded ? 0.85 : 1,
      );
      map.setPaintProperty(
        'route-baseline-line',
        'line-width',
        focusShaded ? 4.5 : 6,
      );
      map.setPaintProperty(
        'route-baseline-line',
        'line-color',
        focusShaded
          ? isDark
            ? '#94a3b8'
            : '#475569'
          : isDark
            ? '#f8fafc'
            : '#0f172a',
      );
    };

    if (map.getLayer('route-shaded-line')) applyFocus();
    else map.once('style.load', applyFocus);
  }, [focusedRoute, theme]);

  // Highlight & fly to a tapped step from the Step-by-Step Directions list
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const updateHighlight = () => {
      const src = map.getSource('step-highlight') as
        | maplibregl.GeoJSONSource
        | undefined;
      if (!src) return;

      if (!highlightedCoords || highlightedCoords.length < 2) {
        src.setData({ type: 'FeatureCollection', features: [] });
        return;
      }

      src.setData({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            geometry: { type: 'LineString', coordinates: highlightedCoords },
            properties: {},
          },
        ],
      });

      const bounds = new maplibregl.LngLatBounds();
      for (const pt of highlightedCoords) bounds.extend(pt);
      const isDesktop = window.innerWidth >= 768;
      map.fitBounds(bounds, {
        padding: isDesktop
          ? { top: 90, right: 72, bottom: 100, left: 436 }
          : { top: 84, right: 40, bottom: 300, left: 40 },
        maxZoom: 18,
        duration: 550,
      });
    };

    if (map.getSource('step-highlight')) updateHighlight();
    else map.once('style.load', updateHighlight);
  }, [highlightedCoords]);

  // Sync GPS marker
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !userLocation) return;

    if (!userMarkerRef.current) {
      const el = document.createElement('div');
      el.className = 'user-location-dot';
      userMarkerRef.current = new maplibregl.Marker({ element: el })
        .setLngLat(userLocation)
        .addTo(map);
    } else {
      userMarkerRef.current.setLngLat(userLocation);
    }

    map.flyTo({ center: userLocation, zoom: 16.4, duration: 850 });
  }, [userLocation]);

  return <div ref={containerRef} className="map-container" />;
});
