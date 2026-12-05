import { booleanPointInPolygon, centroid, distance, greatCircle, midpoint, point, featureCollection, rhumbDestination } from '@turf/turf';
import { CONFIG } from '../config';
import type { DistanceAnswer, LatLng, Place } from '../types';
import { getData, type City, type Country } from './data';

const R = 6371.0088;
const toRad = (d: number) => (d * Math.PI) / 180;
const toDeg = (r: number) => (r * 180) / Math.PI;

export function wrapLng(lng: number): number {
  return ((((lng + 180) % 360) + 360) % 360) - 180;
}

/** Great-circle distance in km (Turf). */
export function distanceKm(a: LatLng, b: LatLng): number {
  return distance(point([a.lng, a.lat]), point([b.lng, b.lat]), { units: 'kilometers' });
}

/** Fast haversine for hot loops (crowd scoring, snapping). */
export function fastDistanceKm(a: LatLng, b: LatLng): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Great-circle destination; used to scatter simulated pins. */
export function destination(p: LatLng, km: number, bearingDeg: number): LatLng {
  const d = km / R;
  const b = toRad(bearingDeg);
  const lat1 = toRad(p.lat);
  const lng1 = toRad(p.lng);
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(b));
  const lng2 = lng1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
  return { lat: toDeg(lat2), lng: wrapLng(toDeg(lng2)) };
}

/**
 * Great-circle arc between two points as Leaflet-ready polylines. Turf splits
 * the arc where it crosses the antimeridian, so we may get several parts.
 */
export function arc(a: LatLng, b: LatLng, npoints = 100): LatLng[][] {
  const d = fastDistanceKm(a, b);
  if (d < 1) return [[a, b]];
  if (d > 20000) {
    // Near-antipodal: every great circle works; go via a nudged midpoint.
    const m = destination(a, d / 2, 0);
    return [...arc(a, m, npoints / 2), ...arc(m, b, npoints / 2)];
  }
  const line = greatCircle(point([a.lng, a.lat]), point([b.lng, b.lat]), { npoints });
  const parts = line.geometry.type === 'LineString' ? [line.geometry.coordinates] : line.geometry.coordinates;
  return parts.map((part) => part.map(([lng, lat]) => ({ lat, lng })));
}

/** Resolve a prompt's answer definition to the true point (+ helper geometry for the reveal). */
export function resolveDistanceAnswer(ans: DistanceAnswer): { truth: Place; extraPoints: Place[]; truthLines: LatLng[][] } {
  const r = resolveRaw(ans);
  return { ...r, truth: { ...r.truth, lng: wrapLng(r.truth.lng) } };
}

function resolveRaw(ans: DistanceAnswer): { truth: Place; extraPoints: Place[]; truthLines: LatLng[][] } {
  switch (ans.type) {
    case 'point':
      return { truth: { lat: ans.lat, lng: ans.lng, label: ans.label }, extraPoints: [], truthLines: [] };
    case 'midpoint': {
      const m = midpoint(point([ans.a.lng, ans.a.lat]), point([ans.b.lng, ans.b.lat]));
      const [lng, lat] = m.geometry.coordinates;
      return {
        truth: { lat, lng, label: ans.label ?? `Halfway: ${ans.a.label}–${ans.b.label}` },
        extraPoints: [ans.a, ans.b],
        truthLines: arc(ans.a, ans.b),
      };
    }
    case 'antipode':
      return {
        truth: { lat: -ans.of.lat, lng: wrapLng(ans.of.lng + 180), label: ans.label ?? `Antipode of ${ans.of.label}` },
        extraPoints: [ans.of],
        truthLines: [],
      };
    case 'destination': {
      const d = rhumbDestination(point([ans.from.lng, ans.from.lat]), ans.distanceKm, ans.bearing, { units: 'kilometers' });
      const [lng, lat] = d.geometry.coordinates;
      const truth = { lat, lng: wrapLng(lng), label: ans.label ?? `${ans.distanceKm.toLocaleString()} km from ${ans.from.label}` };
      // Rhumb line drawn as a straight segment in Web Mercator.
      return { truth, extraPoints: [ans.from], truthLines: [[ans.from, { lat, lng }]] };
    }
    case 'centroid': {
      const c = centroid(featureCollection(ans.points.map((p) => point([p.lng, p.lat]))));
      const [lng, lat] = c.geometry.coordinates;
      const pts = ans.points;
      return {
        truth: { lat, lng, label: ans.label ?? `Center of ${pts.map((p) => p.label).join(', ')}` },
        extraPoints: pts,
        truthLines: pts.flatMap((p, i) => arc(p, pts[(i + 1) % pts.length])),
      };
    }
  }
}

/**
 * Snap a pin to a city within SNAP_RADIUS_KM. Prefers the nearest city that
 * passes `isValid` (so aiming at a small valid city next to a big invalid one
 * still works); otherwise returns the nearest city overall.
 */
export function snapToCity(pin: LatLng, isValid?: (c: City) => boolean): City | null {
  let nearest: City | null = null;
  let nearestD = Infinity;
  let nearestValid: City | null = null;
  let nearestValidD = Infinity;
  const latWindow = CONFIG.SNAP_RADIUS_KM / 110;
  for (const c of getData().cities) {
    if (Math.abs(c.lat - pin.lat) > latWindow) continue;
    const d = fastDistanceKm(pin, c);
    if (d > CONFIG.SNAP_RADIUS_KM) continue;
    if (d < nearestD) {
      nearest = c;
      nearestD = d;
    }
    if (isValid && d < nearestValidD && isValid(c)) {
      nearestValid = c;
      nearestValidD = d;
    }
  }
  return nearestValid ?? nearest;
}

/** Country under the pin (point-in-polygon), falling back to the snapped city's country for coastal misses. */
export function countryAt(pin: LatLng): Country | null {
  const { countries, countryByIso2 } = getData();
  const pt = point([pin.lng, pin.lat]);
  for (const c of countries) {
    const [minX, minY, maxX, maxY] = c.bbox;
    if (pin.lng < minX || pin.lng > maxX || pin.lat < minY || pin.lat > maxY) continue;
    if (booleanPointInPolygon(pt, c.feature)) return c;
  }
  const city = snapToCity(pin);
  return city ? (countryByIso2.get(city.cc) ?? null) : null;
}

export function nearestCity(pin: LatLng): City | null {
  let best: City | null = null;
  let bestD = Infinity;
  for (const c of getData().cities) {
    const d = fastDistanceKm(pin, c);
    if (d < bestD) {
      best = c;
      bestD = d;
    }
  }
  return best;
}
