// Trasa A-B TomTom z ruchem drogowym (Michał 2026-12-26).
// Klucz wyłącznie ze zmiennej TOMTOM_API_KEY na Renderze; bez klucza,
// przy limicie albo błędzie TomTom serwer spada na OSRM/OpenStreetMap.
// Współrzędnych nie przechowujemy trwale: cache w RAM 10 minut na
// zaokrąglonych współrzędnych, żeby nie zużywać darmowej puli 20 tys./mies.

const CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_POINTS = 320;
const cache = new Map();

export const tomtomConfigured = () =>
  Boolean(String(process.env.TOMTOM_API_KEY || '').trim());

const round1 = (n) => Math.round(n * 10) / 10;
const validPoint = (p) => {
  const lat = Number(p?.lat);
  const lon = Number(p?.lon);
  return Number.isFinite(lat) && Number.isFinite(lon) &&
    lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180
    ? { lat, lon }
    : null;
};

export function simplifyRoutePoints(points, max = MAX_POINTS) {
  const clean = (Array.isArray(points) ? points : [])
    .map((p) => validPoint({ lat: p?.lat ?? p?.latitude, lon: p?.lon ?? p?.longitude }))
    .filter(Boolean)
    .map((p) => ({ lat: Math.round(p.lat * 1e5) / 1e5, lon: Math.round(p.lon * 1e5) / 1e5 }));
  if (clean.length <= max) return clean;
  const out = [];
  const step = (clean.length - 1) / (max - 1);
  for (let i = 0; i < max; i += 1) out.push(clean[Math.round(i * step)]);
  return out;
}

export function parseTomTomRoute(payload) {
  const route = payload?.routes?.[0];
  const summary = route?.summary;
  const distance = Number(summary?.lengthInMeters);
  const duration = Number(summary?.travelTimeInSeconds);
  if (!Number.isFinite(distance) || distance <= 0) return null;
  const points = [];
  for (const leg of Array.isArray(route.legs) ? route.legs : []) {
    for (const point of Array.isArray(leg?.points) ? leg.points : []) points.push(point);
  }
  const delay = Number(summary?.trafficDelayInSeconds);
  return {
    provider: 'tomtom',
    source: 'TomTom Routing API (ruch drogowy)',
    traffic: true,
    distanceKm: round1(distance / 1000),
    durationMin: Number.isFinite(duration) && duration > 0 ? Math.round(duration / 60) : null,
    trafficDelayMin: Number.isFinite(delay) && delay > 0 ? Math.round(delay / 60) : 0,
    points: simplifyRoutePoints(points),
  };
}

export function parseOsrmRoute(payload) {
  const route = payload?.routes?.[0];
  const distance = Number(route?.distance);
  const duration = Number(route?.duration);
  if (!Number.isFinite(distance) || distance <= 0) return null;
  const coords = Array.isArray(route?.geometry?.coordinates)
    ? route.geometry.coordinates.map((c) => ({ lat: c?.[1], lon: c?.[0] }))
    : [];
  return {
    provider: 'osrm',
    source: 'OSRM / OpenStreetMap (bez ruchu drogowego)',
    traffic: false,
    distanceKm: round1(distance / 1000),
    durationMin: Number.isFinite(duration) && duration > 0 ? Math.round(duration / 60) : null,
    trafficDelayMin: null,
    points: simplifyRoutePoints(coords),
  };
}

async function fetchJson(fetchImpl, url, timeoutMs = 20000) {
  const res = await fetchImpl(url, {
    headers: { 'User-Agent': 'PilnujAuto/5.66 (trasa A-B)' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    const e = new Error(`upstream_${res.status}`);
    e.status = res.status;
    throw e;
  }
  return res.json();
}

/**
 * Trasa A-B. Najpierw TomTom z ruchem, zapas OSRM. Rzuca błąd
 * code='bad_coords' przy złych współrzędnych, code='upstream'
 * gdy żaden dostawca nie odpowiedział. apiKey/fetchImpl/now do testów.
 */
export async function planRoute({
  from,
  to,
  apiKey = String(process.env.TOMTOM_API_KEY || '').trim(),
  fetchImpl = fetch,
  now = Date.now(),
} = {}) {
  const a = validPoint(from);
  const b = validPoint(to);
  if (!a || !b) {
    const e = new Error('bad_coords');
    e.code = 'bad_coords';
    throw e;
  }
  const key = [a, b].map((p) => `${p.lat.toFixed(3)},${p.lon.toFixed(3)}`).join(';');
  const hit = cache.get(key);
  if (hit && now - hit.at < CACHE_TTL_MS) return { ...hit.data, cached: true };

  let tomtomError = null;
  if (apiKey) {
    try {
      const locations = `${a.lat},${a.lon}:${b.lat},${b.lon}`;
      const params = new URLSearchParams({
        key: apiKey,
        traffic: 'true',
        travelMode: 'car',
        routeType: 'fastest',
        computeTravelTimeFor: 'all',
        routeRepresentation: 'polyline',
      });
      const payload = await fetchJson(
        fetchImpl,
        `https://api.tomtom.com/routing/1/calculateRoute/${locations}/json?${params}`,
      );
      const route = parseTomTomRoute(payload);
      if (!route) throw new Error('upstream_bad');
      const data = { ok: true, configured: true, ...route, cached: false };
      cache.set(key, { at: now, data });
      return data;
    } catch (err) {
      tomtomError = err?.status === 429 ? 'tomtom_rate_limited' : 'tomtom_unavailable';
    }
  }

  try {
    const coords = `${a.lon},${a.lat};${b.lon},${b.lat}`;
    const payload = await fetchJson(
      fetchImpl,
      `https://router.project-osrm.org/route/v1/driving/${coords}?overview=full&geometries=geojson&steps=false`,
    );
    const route = parseOsrmRoute(payload);
    if (!route) throw new Error('upstream_bad');
    const data = {
      ok: true,
      configured: Boolean(apiKey),
      ...route,
      ...(tomtomError ? { fallbackFrom: 'tomtom', fallbackReason: tomtomError } : {}),
      cached: false,
    };
    cache.set(key, { at: now, data });
    return data;
  } catch {
    const e = new Error('upstream');
    e.code = 'upstream';
    throw e;
  }
}

/** Tylko testy: czyści cache tras. */
export function _resetRouteCacheForTests() {
  cache.clear();
}
