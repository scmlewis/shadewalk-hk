import type { BuildingDataset } from '../types/buildings';

const REF_LAT = 22.286;
const M_PER_DEG_LAT = 110_740;
const M_PER_DEG_LON = 111_320 * Math.cos((REF_LAT * Math.PI) / 180);

export function buildBuildingsGeoJson(
  dataset: BuildingDataset | null,
): GeoJSON.FeatureCollection<GeoJSON.Polygon> {
  if (!dataset) return { type: 'FeatureCollection', features: [] };

  return {
    type: 'FeatureCollection',
    features: dataset.buildings.map(([heightM, ring], idx) => ({
      type: 'Feature',
      id: idx,
      geometry: {
        type: 'Polygon',
        coordinates: [ring],
      },
      properties: {
        height: heightM,
      },
    })),
  };
}

/**
 * Draws the exact union of all projected skyscraper shadows onto a single
 * HTML5 Canvas, eliminating overlapping alpha-blending streaks.
 *
 * - Light mode: draws solid dark-slate shadows (composited by MapLibre at 0.24 opacity).
 * - Dark mode: applies a subtle warm sunlit sheen on unshaded ground and carves out
 *   deep cool midnight shadows so sun-vs-shade contrast stays crisp on dark basemaps
 *   without clashing with AC/covered/sun route colors.
 */
export function renderUnifiedShadowCanvas(
  canvas: HTMLCanvasElement,
  dataset: BuildingDataset | null,
  bbox: [minLon: number, minLat: number, maxLon: number, maxLat: number],
  altitudeDeg: number,
  azimuthDeg: number,
  theme: 'light' | 'dark' = 'light',
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  if (!dataset || altitudeDeg <= 2) return;

  const [minLon, minLat, maxLon, maxLat] = bbox;
  const lonSpan = maxLon - minLon;
  const latSpan = maxLat - minLat;

  const toX = (lon: number) => ((lon - minLon) / lonSpan) * w;
  const toY = (lat: number) => ((maxLat - lat) / latSpan) * h;

  const altRad = (altitudeDeg * Math.PI) / 180;
  const azRad = (azimuthDeg * Math.PI) / 180;
  const tanAlt = Math.tan(altRad);

  // Shadow direction is opposite the sun vector
  const dirX = -Math.sin(azRad);
  const dirY = -Math.cos(azRad);

  const drawShadowUnion = (fillStyle: string) => {
    ctx.fillStyle = fillStyle;
    for (let bIdx = 0; bIdx < dataset.buildings.length; bIdx++) {
      const [heightM, ring] = dataset.buildings[bIdx];
      if (heightM < 6 || ring.length < 4) continue;

      const shadowLenM = Math.min(160, heightM / tanAlt);
      const dLon = (dirX * shadowLenM) / M_PER_DEG_LON;
      const dLat = (dirY * shadowLenM) / M_PER_DEG_LAT;

      // Shifted roof polygon
      ctx.beginPath();
      for (let i = 0; i < ring.length; i++) {
        const x = toX(ring[i][0] + dLon);
        const y = toY(ring[i][1] + dLat);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fill();

      // Extruded wall shadow quads (opaque union -> zero overlap streaks)
      for (let i = 0; i < ring.length - 1; i++) {
        const p1 = ring[i];
        const p2 = ring[i + 1];
        ctx.beginPath();
        ctx.moveTo(toX(p1[0]), toY(p1[1]));
        ctx.lineTo(toX(p2[0]), toY(p2[1]));
        ctx.lineTo(toX(p2[0] + dLon), toY(p2[1] + dLat));
        ctx.lineTo(toX(p1[0] + dLon), toY(p1[1] + dLat));
        ctx.closePath();
        ctx.fill();
      }
    }
  };

  if (theme === 'dark') {
    // 1. Subtle warm daylight sheen across sunlit ground (obeys amber=sun language)
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = 'rgba(253, 224, 71, 0.14)';
    ctx.fillRect(0, 0, w, h);

    // 2. Carve out the exact building shadow union so shadowed zones lose the sunlit sheen
    ctx.globalCompositeOperation = 'destination-out';
    drawShadowUnion('#000000');

    // 3. Fill the carved shadow union with deep cool midnight shade (single flat pass via offscreen)
    ctx.globalCompositeOperation = 'destination-over';
    ctx.fillStyle = 'rgba(2, 6, 23, 0.58)';
    ctx.fillRect(0, 0, w, h);

    // Reset composite mode
    ctx.globalCompositeOperation = 'source-over';
  } else {
    ctx.globalCompositeOperation = 'source-over';
    drawShadowUnion('#0f172a');
  }
}
