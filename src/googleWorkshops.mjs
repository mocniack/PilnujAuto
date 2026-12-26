// Warsztaty z ocenami Google Maps (Michał 2026-12-26) — funkcja EXPERT.
// Legalna droga to Places API (New) Nearby Search: pola rating
// i userRatingCount to SKU Enterprise (1 000 darmowych zapytań
// miesięcznie, potem 35 USD/1000), wymaga konta Google Cloud
// z aktywnym kontem rozliczeniowym i klucza API. Klucz wyłącznie
// ze zmiennej GOOGLE_PLACES_API_KEY na Renderze; bez klucza
// configured:false i aplikacja pokazuje uczciwy komunikat, a darmowe
// warsztaty z OpenStreetMap działają jak dotąd. Niczego nie kupujemy.
//
// Warunki Google: treści Places nie wolno cache'ować ani zapisywać
// (wyjątek: place_id), wyników na mapie nie wolno pokazywać na cudzej
// mapie, a przy danych bez mapy Google trzeba pokazać atrybucję
// Google Maps. Dlatego: brak cache, brak zapisu, pinezki Google
// tylko na obrazie mapy Google z Maps Static API (fetchGoogleWorkshopMap
// niżej, klucz zostaje na serwerze), nigdy na kafelkach OpenStreetMap.
// Michał 2026-12-26 10:06: źródło do wyboru Google albo
// OpenStreetMap, warsztaty tylko na mapie, dane po dotknięciu pinezki.
//
// Ochrona przed rachunkiem: miesięczny licznik w RAM z twardym
// limitem (domyślnie 950, poniżej darmowych 1 000) — po limicie
// serwer nie woła Google i zwraca rate_limited. Licznik zeruje się
// z miesiącem i przy restarcie serwera, więc dodatkowo w Google
// Cloud warto ustawić dzienną kwotę zapytań i alert budżetowy.

export const googlePlacesConfigured = () =>
  Boolean(String(process.env.GOOGLE_PLACES_API_KEY || '').trim());

const MONTHLY_CAP = () => {
  const n = Number(process.env.GOOGLE_PLACES_MONTHLY_CAP);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 950;
};

let usage = { month: '', count: 0 };
let staticUsage = { month: '', count: 0 };
export function _resetGoogleUsageForTests() {
  usage = { month: '', count: 0 };
  staticUsage = { month: '', count: 0 };
}
export function googleUsage(now = new Date()) {
  const month = `${now.getUTCFullYear()}-${now.getUTCMonth() + 1}`;
  if (usage.month !== month) usage = { month, count: 0 };
  return { month, count: usage.count, cap: MONTHLY_CAP() };
}

const round1 = (n) => Math.round(n * 10) / 10;
function distanceKm(a, b) {
  const rad = (deg) => (deg * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return round1(6371 * 2 * Math.asin(Math.sqrt(h)));
}

const clean = (v, max = 300) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, max);

/** Odpowiedź Places API -> lista warsztatów z oceną i liczbą opinii. */
export function parseGoogleWorkshops(payload, center) {
  const places = Array.isArray(payload?.places) ? payload.places : [];
  const workshops = [];
  for (const place of places) {
    const name = clean(place?.displayName?.text, 160);
    const lat = Number(place?.location?.latitude);
    const lon = Number(place?.location?.longitude);
    if (!name || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    if (place?.businessStatus && place.businessStatus !== 'OPERATIONAL') continue;
    const rating = Number(place?.rating);
    const userRatingCount = Number(place?.userRatingCount);
    workshops.push({
      id: clean(place?.id, 200),
      name,
      address: clean(place?.formattedAddress, 240),
      phone: clean(place?.nationalPhoneNumber, 40),
      website: clean(place?.websiteUri, 300),
      googleMapsUri: clean(place?.googleMapsUri, 500),
      lat,
      lon,
      distanceKm: center ? distanceKm(center, { lat, lon }) : null,
      rating: Number.isFinite(rating) && rating > 0 ? round1(rating) : null,
      userRatingCount:
        Number.isFinite(userRatingCount) && userRatingCount > 0
          ? Math.floor(userRatingCount)
          : 0,
    });
  }
  // EXPERT: najpierw najlepiej oceniane, przy remisie więcej opinii,
  // potem bliższe. Warsztatu bez oceny nie zgadujemy — ląduje na końcu.
  workshops.sort(
    (a, b) =>
      (b.rating ?? -1) - (a.rating ?? -1) ||
      b.userRatingCount - a.userRatingCount ||
      (a.distanceKm ?? 999) - (b.distanceKm ?? 999),
  );
  return workshops.slice(0, 20);
}

const FIELD_MASK = [
  'places.id',
  'places.displayName',
  'places.formattedAddress',
  'places.location',
  'places.rating',
  'places.userRatingCount',
  'places.nationalPhoneNumber',
  'places.websiteUri',
  'places.googleMapsUri',
  'places.businessStatus',
  'places.primaryType',
].join(',');

/**
 * Warsztaty (car_repair) w promieniu od przybliżonego obszaru,
 * z oceną Google. Rzuca code='bad_coords' przy złych danych,
 * code='rate_limited' po miesięcznym limicie ochronnym,
 * code='upstream' przy błędzie Google. Bez klucza zwraca
 * configured:false zamiast błędu. apiKey/fetchImpl/now do testów.
 */
export async function fetchGoogleWorkshops({
  lat,
  lon,
  radiusKm = 10,
  apiKey = String(process.env.GOOGLE_PLACES_API_KEY || '').trim(),
  fetchImpl = fetch,
  now = new Date(),
} = {}) {
  const center = { lat: Number(lat), lon: Number(lon) };
  const radius = Number(radiusKm);
  if (
    !Number.isFinite(center.lat) || center.lat < -90 || center.lat > 90 ||
    !Number.isFinite(center.lon) || center.lon < -180 || center.lon > 180 ||
    !Number.isFinite(radius) || radius < 1 || radius > 50
  ) {
    const e = new Error('bad_coords');
    e.code = 'bad_coords';
    throw e;
  }
  if (!apiKey) {
    return {
      ok: true,
      configured: false,
      source: 'Google Maps',
      workshops: [],
      message:
        'Oceny warsztatów z Google nie są jeszcze aktywne — brakuje klucza Google Places na serwerze. Darmowe warsztaty w okolicy działają jak dotąd.',
    };
  }
  const month = `${now.getUTCFullYear()}-${now.getUTCMonth() + 1}`;
  if (usage.month !== month) usage = { month, count: 0 };
  if (usage.count >= MONTHLY_CAP()) {
    const e = new Error('rate_limited');
    e.code = 'rate_limited';
    throw e;
  }
  usage.count += 1;
  let res;
  try {
    res = await fetchImpl('https://places.googleapis.com/v1/places:searchNearby', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': FIELD_MASK,
      },
      body: JSON.stringify({
        includedTypes: ['car_repair'],
        maxResultCount: 20,
        rankPreference: 'DISTANCE',
        languageCode: 'pl',
        locationRestriction: {
          circle: {
            center: { latitude: center.lat, longitude: center.lon },
            radius: radius * 1000,
          },
        },
      }),
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    const e = new Error('upstream');
    e.code = 'upstream';
    throw e;
  }
  if (!res.ok) {
    const e = new Error(res.status === 429 ? 'rate_limited' : 'upstream');
    e.code = e.message;
    e.status = res.status;
    throw e;
  }
  const payload = await res.json().catch(() => null);
  return {
    ok: true,
    configured: true,
    source: 'Google Maps',
    attribution: 'Oceny i dane warsztatów: Google Maps',
    workshops: parseGoogleWorkshops(payload, center),
  };
}

// Mapa Google pod pinezki warsztatów (Maps Static API): Essentials,
// 10 000 darmowych obrazów miesięcznie, potem 2 USD/1000 (cennik
// Google sprawdzony 2026-12-26). Limit ochronny w RAM domyślnie
// 9 000/mies. poniżej darmowej puli — po nim serwer nie woła Google
// i aplikacja mówi wprost, żeby przełączyć źródło na OpenStreetMap.
// Klucz: GOOGLE_MAPS_STATIC_API_KEY albo ten sam
// GOOGLE_PLACES_API_KEY (w Google Cloud trzeba włączyć Maps Static
// API i dodać je do ograniczeń klucza). Obrazu nie cache'ujemy ani
// nie zapisujemy; atrybucja Google jest w samym obrazie.
const STATIC_MONTHLY_CAP = () => {
  const n = Number(process.env.GOOGLE_STATIC_MAP_MONTHLY_CAP);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 9000;
};

/**
 * Obraz mapy Google dla widoku aplikacji. Rzuca code='bad_coords'
 * przy złych danych, 'not_configured' bez klucza, 'rate_limited'
 * po miesięcznym limicie ochronnym, 'upstream' przy błędzie Google
 * (np. Maps Static API niewłączone albo poza ograniczeniami klucza).
 */
export async function fetchGoogleWorkshopMap({
  lat,
  lon,
  zoom = 12,
  width = 640,
  height = 640,
  apiKey = String(
    process.env.GOOGLE_MAPS_STATIC_API_KEY ||
      process.env.GOOGLE_PLACES_API_KEY ||
      '',
  ).trim(),
  fetchImpl = fetch,
  now = new Date(),
} = {}) {
  const center = { lat: Number(lat), lon: Number(lon) };
  const z = Math.round(Number(zoom));
  const w = Math.round(Number(width));
  const h = Math.round(Number(height));
  if (
    !Number.isFinite(center.lat) || center.lat < -90 || center.lat > 90 ||
    !Number.isFinite(center.lon) || center.lon < -180 || center.lon > 180 ||
    !Number.isFinite(z) || z < 3 || z > 18 ||
    !Number.isFinite(w) || w < 200 || w > 640 ||
    !Number.isFinite(h) || h < 200 || h > 640
  ) {
    const e = new Error('bad_coords');
    e.code = 'bad_coords';
    throw e;
  }
  if (!apiKey) {
    const e = new Error('not_configured');
    e.code = 'not_configured';
    throw e;
  }
  const month = `${now.getUTCFullYear()}-${now.getUTCMonth() + 1}`;
  if (staticUsage.month !== month) staticUsage = { month, count: 0 };
  if (staticUsage.count >= STATIC_MONTHLY_CAP()) {
    const e = new Error('rate_limited');
    e.code = 'rate_limited';
    throw e;
  }
  staticUsage.count += 1;
  const params = new URLSearchParams({
    center: `${center.lat},${center.lon}`,
    zoom: String(z),
    size: `${w}x${h}`,
    scale: '2',
    maptype: 'roadmap',
    language: 'pl',
    key: apiKey,
  });
  let res;
  try {
    res = await fetchImpl(
      `https://maps.googleapis.com/maps/api/staticmap?${params}`,
      { signal: AbortSignal.timeout(20000) },
    );
  } catch {
    const e = new Error('upstream');
    e.code = 'upstream';
    throw e;
  }
  const contentType = String(res.headers?.get?.('content-type') || '');
  if (!res.ok || !contentType.startsWith('image/')) {
    const e = new Error('upstream');
    e.code = 'upstream';
    e.status = res.status;
    throw e;
  }
  return {
    contentType,
    body: Buffer.from(await res.arrayBuffer()),
  };
}
