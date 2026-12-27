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
      // Godziny pracy i „otwarte teraz” (Michał 2026-12-26 13:28).
      openingHours: (Array.isArray(place?.regularOpeningHours?.weekdayDescriptions)
        ? place.regularOpeningHours.weekdayDescriptions : [])
        .map((d) => clean(d, 120)).filter(Boolean).join('; ').slice(0, 900),
      openNow: typeof place?.currentOpeningHours?.openNow === 'boolean'
        ? place.currentOpeningHours.openNow
        : typeof place?.regularOpeningHours?.openNow === 'boolean'
          ? place.regularOpeningHours.openNow : null,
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
  'places.regularOpeningHours',
  'places.currentOpeningHours',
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
  category = 'warsztaty',
  apiKey = String(process.env.GOOGLE_PLACES_API_KEY || '').trim(),
  fetchImpl = fetch,
  now = new Date(),
} = {}) {
  const center = { lat: Number(lat), lon: Number(lon) };
  const radius = Number(radiusKm);
  // Kategoria miejsc: warsztaty (car_repair) albo myjnie
  // samochodowe (car_wash, Michał 2026-12-27 10:05). Inna
  // kategoria to błąd walidacji, nie ciche warsztaty.
  const placeCategory = category === undefined || category === null || category === ''
    ? 'warsztaty' : String(category);
  if (placeCategory !== 'warsztaty' && placeCategory !== 'myjnie') {
    const e = new Error('bad_category');
    e.code = 'bad_category';
    throw e;
  }
  const placeType = placeCategory === 'myjnie' ? 'car_wash' : 'car_repair';
  const placeNoun = placeCategory === 'myjnie' ? 'myjni samochodowych' : 'warsztatów';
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
      category: placeCategory,
      message:
        `Oceny ${placeNoun} z Google nie są jeszcze aktywne — brakuje klucza Google Places na serwerze. Darmowe miejsca w okolicy z OpenStreetMap działają jak dotąd.`,    };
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
        includedTypes: [placeType],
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
    category: placeCategory,
    attribution: `Oceny i dane ${placeNoun}: Google Maps`,
    workshops: parseGoogleWorkshops(payload, center),
  };
}


// Wyszukiwanie ulubionego warsztatu / ASO po danych wpisanych przez
// użytkownika (Michał 2026-12-26 10:46: „Wyszukiwanie ulubionego
// warsztatu nie szuka po wpisanych danych”). Przyczyna błędu: w APK
// ctx.tool.web_search rzucał „offline”, a serwer nie miał endpointu,
// więc przycisk zawsze kończył się komunikatem o danych ASO.
// Places API (New) Text Search szuka po nazwie, miejscowości,
// telefonie i stronie www; wynik przyjmujemy tylko przy pewnym
// dopasowaniu do wpisanych danych (nazwa albo telefon/strona),
// inaczej found:false — danych nie zgadujemy. Ten sam miesięczny
// limit ochronny co oceny warsztatów (wspólna darmowa pula Places).
const foldPl = (v) => clean(v, 300).toLowerCase()
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/ł/g, 'l').replace(/[^a-z0-9]+/g, ' ').trim();
const digits = (v) => String(v ?? '').replace(/\D/g, '').replace(/^48(?=\d{9}$)/, '');
const hostOf = (v) => {
  try {
    const raw = clean(v, 300);
    if (!raw) return '';
    return new URL(raw.startsWith('http') ? raw : `https://${raw}`)
      .hostname.replace(/^www\./, '').toLowerCase();
  } catch { return ''; }
};
const NAME_STOP = new Set(['warsztat','samochodowy','serwis','auto','aso',
  'autoryzowany','mechanika','pojazdowa','sp','z','oo','s','a','i','oraz']);
// Nazwa zlozona z samych slow generycznych („Auto Serwis") tez musi
// dac sie dopasowac — wtedy zostawiamy wszystkie tokeny.
const nameTokens = (v) => {
  const all = foldPl(v).split(' ').filter((t) => t.length >= 2);
  const specific = all.filter((t) => t.length >= 3 && !NAME_STOP.has(t));
  return specific.length ? specific : all;
};
// Domena glowna strony: subdomena oddzialu (np. farbiarska.auto-blak.pl)
// i strona glowna (auto-blak.pl) to ten sam warsztat/siec. Portale
// spolecznosciowe nie licza sie jako zgodnosc strony.
const GENERIC_HOSTS = new Set(['facebook.com','instagram.com','google.com',
  'youtube.com','tiktok.com','otomoto.pl','olx.pl','allegro.pl']);
const mainDomain = (host) => {
  const labels = String(host || '').split('.').filter(Boolean);
  if (labels.length < 2) return '';
  const tail = labels.slice(-2).join('.');
  if (['com.pl','co.uk','org.pl','net.pl'].includes(tail) && labels.length >= 3)
    return labels.slice(-3).join('.');
  return tail;
};
const websiteHostsMatch = (a, b) => {
  if (!a || !b) return false;
  const da = mainDomain(a); const db = mainDomain(b);
  if (!da || GENERIC_HOSTS.has(da)) return false;
  return a === b || da === db;
};
// Literowka w dlugim tokenie (np. fsrbiarska zamiast farbiarska)
// nie moze zerwac dopasowania: odleglosc edycyjna <= 1 dla tokenow 6+.
const editDistanceAtMost1 = (a, b) => {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0; let j = 0; let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i += 1; j += 1; continue; }
    edits += 1;
    if (edits > 1) return false;
    if (a.length > b.length) i += 1;
    else if (b.length > a.length) j += 1;
    else { i += 1; j += 1; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
};
const tokenMatches = (t, got) => got.has(t) ||
  [...got].some((g) => (t.length >= 4 && g.startsWith(t)) ||
    (g.length >= 4 && t.startsWith(g)) ||
    (t.length >= 6 && g.length >= 6 && editDistanceAtMost1(t, g)));

function placeContact(place) {
  const comps = Array.isArray(place?.addressComponents)
    ? place.addressComponents : [];
  const comp = (...types) => {
    const hit = comps.find((c) =>
      Array.isArray(c?.types) && types.some((t) => c.types.includes(t)));
    return clean(hit?.longText || hit?.shortText, 120);
  };
  const route = comp('route');
  const number = comp('street_number');
  const formatted = clean(place?.formattedAddress, 240);
  const postal = comp('postal_code') ||
    (formatted.match(/\b\d{2}-\d{3}\b/)?.[0] ?? '');
  const city = comp('locality', 'postal_town', 'administrative_area_level_2');
  let address = [route, number].filter(Boolean).join(' ');
  if (!address && formatted) {
    address = formatted
      .replace(postal, '').replace(city, '')
      .replace(/,\s*,/g, ',').replace(/^[\s,]+|[\s,]+$/g, '')
      .replace(/,\s*Polska$/i, '').trim();
    if (address === formatted) address = formatted.split(',')[0].trim();
  }
  return {
    name: clean(place?.displayName?.text, 160),
    phone: clean(place?.nationalPhoneNumber || place?.internationalPhoneNumber, 40),
    website: clean(place?.websiteUri, 300),
    address: clean(address, 200),
    city,
    postalCode: /^\d{2}-\d{3}$/.test(postal) ? postal : '',
    sourceUrl: clean(place?.googleMapsUri, 500),
    businessStatus: clean(place?.businessStatus, 40),
  };
}

/** Dopasowanie kandydata Google do danych wpisanych przez użytkownika. */
export function scoreWorkshopContact(candidate, entered) {
  const wanted = nameTokens(entered.name);
  const got = new Set(nameTokens(candidate.name));
  const nameHits = wanted.filter((t) => tokenMatches(t, got)).length;
  const nameScore = wanted.length ? nameHits / wanted.length : 0;
  const phoneMatch = Boolean(digits(entered.phone)) &&
    digits(entered.phone) === digits(candidate.phone);
  const websiteMatch = websiteHostsMatch(
    hostOf(entered.website), hostOf(candidate.website));
  const enteredCity = foldPl(entered.city);
  const candidateCity = foldPl(candidate.city);
  const cityMatch = Boolean(enteredCity) && Boolean(candidateCity) &&
    (enteredCity === candidateCity ||
      candidateCity.includes(enteredCity) || enteredCity.includes(candidateCity));
  // Subdomena strony oddzialu zwykle nazywa ulice/dzielnice
  // (farbiarska.auto-blak.pl) — zgodnosc z adresem rozroznia oddzialy.
  const enteredHost = hostOf(entered.website);
  const subdomainTokens = enteredHost
    ? enteredHost.split('.').slice(0, -mainDomain(enteredHost).split('.').length)
      .flatMap((part) => foldPl(part).split(' '))
      .filter((t) => t.length >= 5 && t !== 'www')
    : [];
  const addressTokens = new Set(
    foldPl(`${candidate.address || ''} ${candidate.name || ''}`).split(' '));
  const branchMatch = subdomainTokens.some((t) => tokenMatches(t, addressTokens));
  let score = nameScore * 60 + (cityMatch ? 15 : 0) +
    (phoneMatch ? 40 : 0) + (websiteMatch ? 40 : 0) +
    (branchMatch ? 20 : 0);
  if (entered.city && candidate.city && !cityMatch && !phoneMatch && !websiteMatch)
    score -= 25;
  return { score, nameScore, phoneMatch, websiteMatch, cityMatch, branchMatch };
}

const CONTACT_FIELD_MASK = [
  'places.id', 'places.displayName', 'places.formattedAddress',
  'places.addressComponents', 'places.nationalPhoneNumber',
  'places.internationalPhoneNumber', 'places.websiteUri',
  'places.googleMapsUri', 'places.businessStatus',
  'places.primaryType', 'places.types',
].join(',');

/**
 * Szuka warsztatu/ASO po wpisanej nazwie, telefonie, stronie
 * i miejscowości. Rzuca code='bad_query' bez nazwy,
 * 'rate_limited' po limicie, 'upstream' przy błędzie Google.
 * Bez klucza configured:false. apiKey/fetchImpl/now do testów.
 */
export async function searchWorkshopContact({
  make = '', name = '', phone = '', website = '', city = '',
  kind = 'warsztat',
  apiKey = String(process.env.GOOGLE_PLACES_API_KEY || '').trim(),
  fetchImpl = fetch,
  now = new Date(),
} = {}) {
  const entered = {
    make: clean(make, 60), name: clean(name, 120),
    phone: clean(phone, 30), website: clean(website, 200),
    city: clean(city, 80),
    kind: kind === 'aso' ? 'aso' : 'warsztat',
  };
  if (!entered.name) {
    const e = new Error('bad_query');
    e.code = 'bad_query';
    throw e;
  }
  const label = entered.kind === 'aso' ? 'serwisu ASO' : 'warsztatu';
  if (!apiKey) {
    return {
      ok: true, configured: false, found: false,
      ambiguous: false, candidates: [],
      asoName: null, asoPhone: entered.phone || null,
      asoWebsite: entered.website || null, asoAddress: null,
      city: entered.city || null, postalCode: null, sourceUrl: null,
      note: `Wyszukiwanie ${label} w sieci nie jest jeszcze aktywne — brakuje klucza Google Places na serwerze. Dane możesz wpisać ręcznie.`,
    };
  }
  // Michal 2026-12-26 11:11-11:12: „Musi wyszukiwac po nazwie
  // w google”, „Jak nie jest pewna daje liste znalezionych podobnych
  // nazw do wyboru jak bylo to juz w poprzednich wersjach”.
  // Zapytanie idzie po nazwie (i miejscowosci), telefon/strona tylko
  // wzmacniaja dopasowanie; przy kilku oddzialach tej samej sieci
  // zwracamy liste kandydatow do wyboru zamiast zgadywac oddzial.
  const month = `${now.getUTCFullYear()}-${now.getUTCMonth() + 1}`;
  if (usage.month !== month) usage = { month, count: 0 };
  const searchText = async (query) => {
    if (usage.count >= MONTHLY_CAP()) {
      const e = new Error('rate_limited');
      e.code = 'rate_limited';
      throw e;
    }
    usage.count += 1;
    let res;
    try {
      res = await fetchImpl('https://places.googleapis.com/v1/places:searchText', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': apiKey,
          'X-Goog-FieldMask': CONTACT_FIELD_MASK,
        },
        body: JSON.stringify({
          textQuery: query,
          languageCode: 'pl',
          regionCode: 'PL',
          pageSize: 10,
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
    return (Array.isArray(payload?.places) ? payload.places : [])
      .map(placeContact)
      .filter((c) => c.name && c.businessStatus !== 'CLOSED_PERMANENTLY')
      .map((c) => ({ ...c, match: scoreWorkshopContact(c, entered) }))
      .sort((a, b) => b.match.score - a.match.score);
  };
  const plausible = (c) => c.match.score >= 35 &&
    (c.match.nameScore >= 0.5 || c.match.phoneMatch || c.match.websiteMatch);
  const nameQuery = [
    entered.name,
    entered.city,
    entered.kind === 'aso'
      ? `autoryzowany serwis ${entered.make}`.trim()
      : 'warsztat samochodowy',
  ].filter(Boolean).join(' ');
  let candidates = await searchText(nameQuery);
  // Nazwa w Google nic pewnego nie dala, a uzytkownik wpisal telefon
  // albo strone: drugie zapytanie po tych danych (kazdy warsztat,
  // nie tylko sieci). Bez telefonu/strony nie palimy puli Places.
  if (!candidates.some(plausible) && (entered.phone || hostOf(entered.website))) {
    const extra = await searchText([
      entered.name, entered.city, entered.phone, hostOf(entered.website),
    ].filter(Boolean).join(' '));
    const seen = new Set(candidates.map((c) =>
      `${foldPl(c.name)}|${foldPl(c.address)}|${digits(c.phone)}`));
    candidates = [...candidates,
      ...extra.filter((c) => !seen.has(
        `${foldPl(c.name)}|${foldPl(c.address)}|${digits(c.phone)}`))]
      .sort((a, b) => b.match.score - a.match.score);
  }
  const best = candidates[0];
  const second = candidates[1];
  const confident = best && plausible(best) && best.match.score >= 45 &&
    (!second || !plausible(second) || best.match.score - second.match.score >= 10);
  const candidateList = candidates.filter(plausible).slice(0, 6).map((c) => ({
    asoName: c.name,
    asoPhone: c.phone || null,
    asoWebsite: c.website || null,
    asoAddress: c.address || null,
    city: c.city || null,
    postalCode: c.postalCode || null,
    sourceUrl: c.sourceUrl || null,
  }));
  if (!confident) {
    return {
      ok: true, configured: true, found: false,
      ambiguous: candidateList.length > 0,
      candidates: candidateList,
      asoName: null, asoPhone: entered.phone || null,
      asoWebsite: entered.website || null, asoAddress: null,
      city: entered.city || null, postalCode: null, sourceUrl: null,
      attribution: 'Dane warsztatów: Google Maps',
      note: candidateList.length
        ? `Znaleźliśmy w Google podobne nazwy — wybierz z listy swój ${entered.kind === 'aso' ? 'serwis ASO' : 'warsztat'}. Danych nie zgadujemy.`
        : `Nie znaleźliśmy ${label} „${entered.name}”${entered.city ? ` w miejscowości ${entered.city}` : ''} w Google Maps. Sprawdź nazwę albo dopisz telefon lub stronę www.`,
    };
  }
  return {
    ok: true, configured: true, found: true,
    ambiguous: false, candidates: [],
    asoName: best.name,
    asoPhone: best.phone || entered.phone || null,
    asoWebsite: best.website || entered.website || null,
    asoAddress: best.address || null,
    city: best.city || entered.city || null,
    postalCode: best.postalCode || null,
    sourceUrl: best.sourceUrl || null,
    attribution: 'Dane warsztatów: Google Maps',
    note: `Znaleźliśmy ${entered.kind === 'aso' ? 'serwis ASO' : 'warsztat'} w Google po nazwie. Sprawdź adres i telefon przed zapisem.`,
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
