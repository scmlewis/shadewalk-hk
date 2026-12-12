import * as SunCalc from 'suncalc';
import type { HkoWeather } from '../services/hkApis';

const DEFAULT_HK_LAT = 22.285;
const DEFAULT_HK_LON = 114.19;

export interface SolarContext {
  altitudeDeg: number;
  azimuthDeg: number;
  azimuthCompass: string;
  isDaylight: boolean;
  label: string;
}

export interface SeasonPreset {
  id: string;
  label: string;
  dateStr: string; // YYYY-MM-DD
}

export function getTodayHktDateString(now: Date = new Date()): string {
  const hktMs = now.getTime() + 8 * 3600 * 1000;
  const hkt = new Date(hktMs);
  const y = hkt.getUTCFullYear();
  const m = String(hkt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(hkt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getSeasonPresets(year = new Date().getUTCFullYear()): SeasonPreset[] {
  return [
    { id: 'today', label: 'Today', dateStr: getTodayHktDateString() },
    { id: 'summer', label: 'Jun 21', dateStr: `${year}-06-21` },
    { id: 'equinox', label: 'Sep 22', dateStr: `${year}-09-22` },
    { id: 'winter', label: 'Dec 21', dateStr: `${year}-12-21` },
  ];
}

function azimuthToCompass(azimuthDeg: number): string {
  const deg = ((azimuthDeg % 360) + 360) % 360;
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return dirs[Math.round(deg / 45) % 8];
}

/**
 * Computes HK solar position for a given HKT time-of-day (minutes since midnight)
 * and calendar date ("YYYY-MM-DD", defaulting to today in HKT).
 */
export function getSolarContext(
  timeMinutesHKT: number,
  dateStr?: string,
  lat = DEFAULT_HK_LAT,
  lon = DEFAULT_HK_LON,
): SolarContext {
  const effectiveDate = dateStr || getTodayHktDateString();
  const [y, m, d] = effectiveDate.split('-').map(Number);
  const hours = Math.floor(timeMinutesHKT / 60);
  const mins = timeMinutesHKT % 60;

  // Build UTC date corresponding to YYYY-MM-DD at hours:mins HKT (UTC+8)
  const utcDate = new Date(Date.UTC(y, (m || 1) - 1, d || 1, hours - 8, mins));

  const pos = SunCalc.getPosition(utcDate, lat, lon);
  const altitudeDeg = Math.round(pos.altitude);
  const azimuthDeg = Math.round(((pos.azimuth % 360) + 360) % 360);
  const isDaylight = altitudeDeg > 0;
  const azimuthCompass = azimuthToCompass(azimuthDeg);

  return {
    altitudeDeg,
    azimuthDeg,
    azimuthCompass,
    isDaylight,
    label: isDaylight ? `${altitudeDeg}° ${azimuthCompass}` : 'Night',
  };
}

/**
 * Computes Phase 2 environmental multiplier beta_env (>= 1.0) applied to exposed edges.
 */
export function computeEnvMultiplier(
  solar: SolarContext,
  weather: HkoWeather | null,
  heatBoostEnabled: boolean,
): number {
  if (!solar.isDaylight) return 1.0;

  let mult = 1.0;
  if (weather) {
    if (weather.tempC >= 31) mult += 0.2;
    if (weather.uvIndex !== null && weather.uvIndex >= 6) mult += 0.2;
  }
  if (heatBoostEnabled) {
    mult = Math.max(mult, 1.35);
  }
  return Math.round(mult * 100) / 100;
}
