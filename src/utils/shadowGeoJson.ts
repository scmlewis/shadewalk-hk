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
  const scaleX = w / (maxLon - minLon);
  const scaleY = h / (maxLat - minLat);

  const altRad = (altitudeDeg * Math.PI) / 180;
  const azRad = (azimuthDeg * Math.PI) / 180;
  const tanAlt = Math.tan(altRad);

  // Shadow direction is opposite the sun vector
  const dirX = -Math.sin(azRad);
  const dirY = -Math.cos(azRad);
  const lonFactor = dirX / M_PER_DEG_LON;
  const latFactor = dirY / M_PER_DEG_LAT;

  const drawShadowUnion = (fillStyle: string) => {
    ctx.fillStyle = fillStyle;
    ctx.beginPath();
    let subpaths = 0;

    for (let bIdx = 0; bIdx < dataset.buildings.length; bIdx++) {
      const [heightM, ring] = dataset.buildings[bIdx];
      const len = ring.length;
      if (heightM < 6 || len < 4) continue;

      const shadowLenM = Math.min(160, heightM / tanAlt);
      const dPxX = shadowLenM * lonFactor * scaleX;
      const dPxY = -(shadowLenM * latFactor * scaleY);

      // Shifted roof polygon
      const x0 = (ring[0][0] - minLon) * scaleX;
      const y0 = (maxLat - ring[0][1]) * scaleY;
      ctx.moveTo(x0 + dPxX, y0 + dPxY);
      for (let i = 1; i < len; i++) {
        const x = (ring[i][0] - minLon) * scaleX + dPxX;
        const y = (maxLat - ring[i][1]) * scaleY + dPxY;
        ctx.lineTo(x, y);
      }
      ctx.closePath();
      subpaths++;

      // Extruded wall shadow quads batched into the same path
      let px1 = x0;
      let py1 = y0;
      for (let i = 1; i < len; i++) {
        const px2 = (ring[i][0] - minLon) * scaleX;
        const py2 = (maxLat - ring[i][1]) * scaleY;
        ctx.moveTo(px1, py1);
        ctx.lineTo(px2, py2);
        ctx.lineTo(px2 + dPxX, py2 + dPxY);
        ctx.lineTo(px1 + dPxX, py1 + dPxY);
        ctx.closePath();
        px1 = px2;
        py1 = py2;
        subpaths++;
      }

      // Flush in medium batches to keep Skia/Direct2D path memory bounded
      if (subpaths >= 600) {
        ctx.fill();
        ctx.beginPath();
        subpaths = 0;
      }
    }

    if (subpaths > 0) {
      ctx.fill();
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
