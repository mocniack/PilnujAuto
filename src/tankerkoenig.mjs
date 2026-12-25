// Niemieckie ceny paliw ze stacji (Michał 2026-12-25 „Można dodać”):
// Tankerkönig API (creativecommons.tankerkoenig.de), stacje w promieniu
// do 25 km sortowane po cenie dla rodzaju paliwa auta. Darmowy klucz ma
// limit jednego zapytania na minutę, więc serwer cache'uje odpowiedzi
// w RAM i pilnuje odstępu między zapytaniami do Tankerkönig. Klucz tylko
// w zmiennej środowiskowej TANKERKOENIG_API_KEY na Renderze; bez klucza
// endpoint zwraca configured:false i panel działa jak dotąd (ceny
// z tankowań użytkownika). Lokalizacji użytkownika nie przechowujemy:
// współrzędne zaokrąglamy do 2 miejsc (~1 km) tylko na czas zapytania
// i jako klucz cache w RAM.

export const TANKERKOENIG_TYPES = ['diesel', 'e5', 'e10'];
export const TANKERKOENIG_RADIUS_KM = 25;
const CACHE_TTL_MS = 10 * 60 * 1000;
const MIN_UPSTREAM_INTERVAL_MS = 61 * 1000;
const MAX_STATIONS = 15;

const cache = new Map();
let lastUpstreamAt = 0;
let inFlight = null;

export const tankerkoenigConfigured = () =>
  Boolean(String(process.env.TANKERKOENIG_API_KEY || '').trim());

const round2 = (n) => Math.round(n * 100) / 100;

export function parseTankerkoenigStations(payload, type) {
  const stations = Array.isArray(payload?.stations) ? payload.stations : [];
  return stations
    .map((s) => {
      const price = typeof s?.[type] === 'number' ? s[type] : null;
      if (price == null || !(price > 0) || price > 5) return null;
      const dist = typeof s.dist === 'number' ? s.dist : null;
      return {
        id: String(s.id || ''),
        name: String(s.name || '').trim(),
        brand: String(s.brand || '').trim(),
        street: [s.street, s.houseNumber].filter(Boolean).join(' ').trim(),
        postCode: String(s.postCode || '').trim(),
        place: String(s.place || '').trim(),
        distKm: dist == null ? null : Math.round(dist * 10) / 10,
        priceEur: Math.round(price * 1000) / 1000,
        isOpen: s.isOpen === true,
      };
    })
    .filter(Boolean)
    .sort((a, b) =>
      a.priceEur - b.priceEur ||
      (a.distKm ?? 999) - (b.distKm ?? 999))
    .slice(0, MAX_STATIONS);
}

/**
 * Stacje w promieniu 25 km posortowane po cenie. Rzuca błąd z polem
 * code: 'bad_coords' | 'bad_type' | 'rate_limited' | 'upstream'.
 * Bez klucza zwraca { configured:false, stations:[] }.
 * fetchImpl/now/apiKey wstrzykiwalne do testów.
 */
export async function getGermanStations({
  lat, lng, type,
  apiKey = String(process.env.TANKERKOENIG_API_KEY || '').trim(),
  fetchImpl = fetch,
  now = Date.now(),
} = {}) {
  if (!TANKERKOENIG_TYPES.includes(type)) {
    const e = new Error('bad_type'); e.code = 'bad_type'; throw e;
  }
  const la = Number(lat);
  const ln = Number(lng);
  if (!Number.isFinite(la) || !Number.isFinite(ln) ||
      la < 47 || la > 55.2 || ln < 5.5 || ln > 15.2) {
    const e = new Error('bad_coords'); e.code = 'bad_coords'; throw e;
  }
  if (!apiKey) {
    return { ok: true, configured: false, stations: [],
      source: 'Tankerkönig', fetchedAt: null, cached: false };
  }
  const key = `${round2(la)},${round2(ln)},${type}`;
  const hit = cache.get(key);
  if (hit && now - hit.at < CACHE_TTL_MS) {
    return { ...hit.data, cached: true };
  }
  if (inFlight) {
    // Jedno zapytanie naraz do Tankerkönig (limit 1/min): poczekaj na
    // bieżące, a potem spróbuj jeszcze raz z cache.
    try { await inFlight; } catch { /* dalej własna próba niżej */ }
    const again = cache.get(key);
    if (again && Date.now() - again.at < CACHE_TTL_MS) {
      return { ...again.data, cached: true };
    }
  }
  const sinceLast = now - lastUpstreamAt;
  if (lastUpstreamAt && sinceLast < MIN_UPSTREAM_INTERVAL_MS) {
    if (hit) return { ...hit.data, cached: true, stale: true };
    const e = new Error('rate_limited');
    e.code = 'rate_limited';
    e.retryAfterSec = Math.ceil((MIN_UPSTREAM_INTERVAL_MS - sinceLast) / 1000);
    throw e;
  }
  const url = 'https://creativecommons.tankerkoenig.de/json/list.php' +
    `?lat=${round2(la)}&lng=${round2(ln)}&rad=${TANKERKOENIG_RADIUS_KM}` +
    `&sort=price&type=${type}&apikey=${encodeURIComponent(apiKey)}`;
  lastUpstreamAt = now;
  inFlight = (async () => {
    const res = await fetchImpl(url, {
      headers: { 'User-Agent': 'PilnujAuto/5.46 (ceny paliw DE)' },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`upstream_${res.status}`);
    const payload = await res.json();
    if (!payload || payload.ok !== true) throw new Error('upstream_bad');
    return payload;
  })();
  try {
    const payload = await inFlight;
    const data = {
      ok: true,
      configured: true,
      type,
      radiusKm: TANKERKOENIG_RADIUS_KM,
      currency: 'EUR',
      unit: '€/l',
      stations: parseTankerkoenigStations(payload, type),
      source: 'Tankerkönig (dane MTS-K)',
      fetchedAt: new Date(now).toISOString(),
      cached: false,
    };
    cache.set(key, { at: now, data });
    return data;
  } catch (err) {
    if (hit) return { ...hit.data, cached: true, stale: true };
    const e = new Error('upstream');
    e.code = 'upstream';
    throw e;
  } finally {
    inFlight = null;
  }
}

/** Tylko testy: czyści cache i licznik limitu. */
export function _resetTankerkoenigForTests() {
  cache.clear();
  lastUpstreamAt = 0;
  inFlight = null;
}
