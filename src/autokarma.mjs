// Serwerowa integracja AutoKarma.pl (Michał 2026-12-29).
// Bez nowej APK: dane trafiają do istniejącego kontekstu AI i
// /v1/knowledge. Pobieramy wyłącznie stronę dopasowanego wariantu
// pojazdu (marka/model/moc/skrzynia) i sitemapę z listą wariantów,
// z cache w pamięci. Nie kopiujemy całej bazy i nie scrapujemy
// masowo. Przy braku skrzyni/mocy albo kilku wariantach nie
// zgadujemy — zwracamy listę wariantów do wyboru.
// Źródło zawsze podajemy z linkiem do strony wariantu AutoKarma.

const BASE = 'https://autokarma.pl';
const SITEMAPS = [1, 2, 3].map(
  (n) => `${BASE}/sitemap-trims-00${n}.xml`);
const CACHE_MS = 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 6000;

let sitemapCache = { at: 0, urls: [] };
const pageCache = new Map();

export function slugify(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ł/g, 'l')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** 6MT = 6-biegowy manual, 6AT = 6-biegowy automat. */
export function normalizeGearbox(value) {
  const t = String(value || '').toUpperCase().replace(/\s+/g, ' ').trim();
  if (!t) return '';
  const code = t.match(/\b([1-9]|10)\s*(MT|AT|DCT|DSG|CVT)\b/);
  if (code) return `${code[1]}${code[2]}`;
  if (/\bCVT\b/.test(t)) return 'CVT';
  if (/\b(DSG|DCT)\b/.test(t)) {
    const gears = t.match(/\b([5-9]|10)\b/);
    return gears ? `${gears[1]}DCT` : 'DCT';
  }
  const gears = t.match(/\b([4-9]|10)\s*-?\s*BIEG/);
  if (/MANUAL|MANUEL|RĘCZ|RECZ/.test(t)) return gears ? `${gears[1]}MT` : 'MT';
  if (/AUTOMAT|AUTOMATIC|AUTO\b/.test(t)) return gears ? `${gears[1]}AT` : 'AT';
  return '';
}

export function gearboxLabel(code) {
  const m = String(code || '').match(/^([1-9]|10)(MT|AT|DCT|DSG)$/);
  if (m) {
    const kind = m[2] === 'MT' ? 'manualna'
      : m[2] === 'AT' ? 'automatyczna' : 'dwusprzęgłowa';
    return `${code} — ${kind} ${m[1]}-biegowa`;
  }
  if (code === 'CVT') return 'CVT — bezstopniowa';
  return code || '';
}

export function powerFromInput(input) {
  const direct = Number(input?.powerKm ?? input?.power ?? input?.hp);
  if (Number.isFinite(direct) && direct >= 30 && direct <= 2000)
    return Math.round(direct);
  const text = `${input?.engine || ''} ${input?.engineDescription || ''}`;
  const m = text.match(/\b(\d{2,4})\s*(KM|HP|PS)\b/i);
  if (m) return Number(m[1]);
  // Znane kody silnika Freemonta (Michał 2026-12-29):
  // 940A5.000 = 140 KM, 939B5.000 = 170 KM.
  const code = String(input?.engineCode || '').toUpperCase().replace(/\s/g, '');
  if (code === '940A5.000' || code === '940A5000') return 140;
  if (code === '939B5.000' || code === '939B5000') return 170;
  return null;
}

function stripTags(html) {
  return String(html || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchText(url, fetchImpl) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'PilnujAuto/1.0 (+https://pilnujauto.onrender.com)' },
    });
    if (!res.ok) throw new Error(`autokarma_http_${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

async function variantUrls(fetchImpl) {
  if (Date.now() - sitemapCache.at < CACHE_MS && sitemapCache.urls.length)
    return sitemapCache.urls;
  const urls = [];
  for (const map of SITEMAPS) {
    try {
      const xml = await fetchText(map, fetchImpl);
      for (const m of xml.matchAll(/<loc>(https:\/\/autokarma\.pl\/[^<]+)<\/loc>/g))
        urls.push(m[1]);
    } catch { /* jedna sitemapa mniej nie blokuje reszty */ }
  }
  if (urls.length) sitemapCache = { at: Date.now(), urls };
  return urls;
}

function variantFromUrl(url) {
  const slug = url.replace(`${BASE}/`, '').replace(/\/$/, '');
  const power = slug.match(/-(\d{2,4})-km(?:-|$)/);
  const gearbox = slug.match(/-([1-9]|10)(mt|at|dct|dsg)(?:-|$)/i) ||
    (/-cvt(?:-|$)/i.test(slug) ? [null, '', 'CVT'] : null);
  return {
    url,
    slug,
    powerKm: power ? Number(power[1]) : null,
    gearbox: gearbox
      ? `${gearbox[1]}${String(gearbox[2]).toUpperCase()}`
      : '',
  };
}

/**
 * Dopasowanie wariantu bez zgadywania.
 * Zwraca {status:'matched', variant} | {status:'ambiguous', variants}
 * | {status:'not_found'}.
 */
export function matchVariants(urls, input) {
  const prefix = `${slugify(input?.make)}-${slugify(input?.model)}-`;
  if (prefix === '--') return { status: 'not_found', variants: [] };
  let candidates = urls
    .filter((u) => u.startsWith(`${BASE}/${prefix}`))
    .map(variantFromUrl)
    .filter((v) => v.powerKm);
  if (!candidates.length) return { status: 'not_found', variants: [] };
  const power = powerFromInput(input);
  if (power) candidates = candidates.filter((v) => v.powerKm === power);
  if (!candidates.length) return { status: 'not_found', variants: [] };
  const gearbox = normalizeGearbox(input?.gearbox ?? input?.transmission);
  if (gearbox && /\d/.test(gearbox)) {
    const exact = candidates.filter((v) => v.gearbox === gearbox);
    if (exact.length === 1) return { status: 'matched', variant: exact[0] };
    if (exact.length > 1) return { status: 'ambiguous', variants: exact.slice(0, 8) };
    return { status: 'not_found', variants: candidates.slice(0, 8) };
  }
  if (gearbox === 'MT' || gearbox === 'AT' || gearbox === 'DCT') {
    const byKind = candidates.filter((v) => v.gearbox.endsWith(gearbox));
    if (byKind.length === 1) return { status: 'matched', variant: byKind[0] };
    if (byKind.length > 1) return { status: 'ambiguous', variants: byKind.slice(0, 8) };
  }
  // Bez skrzyni: jeden wariant = pewny, kilka = nie zgadujemy.
  const unique = [...new Map(candidates.map((v) => [v.url, v])).values()];
  if (unique.length === 1) return { status: 'matched', variant: unique[0] };
  return { status: 'ambiguous', variants: unique.slice(0, 8) };
}

export function parseAutokarmaPage(html, url) {
  const title = stripTags((html.match(/<title>([^<]+)<\/title>/) || [])[1] || '')
    .replace(/\s*–.*$/, '');
  // Harmonogram serwisu: osadzony JSON var MS = [...]
  let service = [];
  const ms = html.match(/var MS = (\[.*?\]);/s);
  if (ms) {
    try {
      service = JSON.parse(ms[1]).map((row) => ({
        name: String(row.name || ''),
        intervalKm: Number(row.interval_km_bmw) || null,
        intervalYears: Number(row.interval_yr_bmw) || null,
        recommendedKm: Number(row.interval_km_rec) || null,
        recommendedYears: Number(row.interval_yr_rec) || null,
        costIndependentPln: Number(row.cost_niezal) || null,
        costAsoPln: Number(row.cost_aso) || null,
      })).filter((row) => row.name);
    } catch { service = []; }
  }
  // Rozrząd z tabeli danych technicznych.
  const timing = stripTags(
    (html.match(/<td>Rozrząd<\/td><td>(.*?)<\/td>/s) || [])[1] || '');
  // Płyny: wiersze tabeli w sekcji płynów.
  const fluids = [];
  const fluidsSection = (html.match(/id="plyny"([\s\S]*?)<\/section>/) || [])[1] || '';
  for (const m of fluidsSection.matchAll(/<tr><td>([^<]+)<\/td><td>(.*?)<\/td><\/tr>/gs))
    fluids.push({ name: stripTags(m[1]), value: stripTags(m[2]) });
  const gearboxSpec = stripTags(
    (html.match(/<td>Skrzynia \/ napęd<\/td><td>(.*?)<\/td>/s) || [])[1] || '');
  // Typowe usterki: karty problem-card.
  const problems = [];
  for (const card of html.split('<div class="problem-card">').slice(1)) {
    const name = stripTags(
      (card.match(/problem-title">([\s\S]*?)<span/) || [])[1] || '');
    const mileage = stripTags(
      (card.match(/📍\s*([^<]+)/) || [])[1] || '');
    const cost = stripTags(
      (card.match(/problem-cost">[\s\S]*?<strong>([^<]+)<\/strong>/) || [])[1] || '');
    const description = stripTags(
      (card.match(/problem-desc">([\s\S]*?)<\/p>/) || [])[1] || '');
    if (name) problems.push({ name, mileage, cost, description });
  }
  return {
    source: 'AutoKarma.pl',
    sourceUrl: url,
    title,
    timing,
    gearboxSpec,
    service,
    fluids,
    problems: problems.slice(0, 10),
  };
}

export async function fetchAutokarma(input, { fetchImpl = fetch } = {}) {
  if (!input?.make || !input?.model)
    return { status: 'not_found', variants: [] };
  const urls = await variantUrls(fetchImpl);
  const match = matchVariants(urls, input);
  if (match.status !== 'matched') return match;
  const { url } = match.variant;
  const cached = pageCache.get(url);
  if (cached && Date.now() - cached.at < CACHE_MS)
    return { status: 'matched', variant: match.variant, data: cached.data };
  const html = await fetchText(url, fetchImpl);
  const data = parseAutokarmaPage(html, url);
  pageCache.set(url, { at: Date.now(), data });
  return { status: 'matched', variant: match.variant, data };
}

const fmtKm = (n) => n ? `${Number(n).toLocaleString('pl-PL')} km` : '';
const fmtYears = (n) => n === 1 ? '12 miesięcy'
  : n ? `${n} lat` : '';

export function formatAutokarmaContext(result) {
  if (!result || result.status !== 'matched' || !result.data) return '';
  const d = result.data;
  const lines = [
    `Dane wariantu z AutoKarma.pl (${d.title}` +
      `${result.variant.gearbox ? `, skrzynia ${gearboxLabel(result.variant.gearbox)}` : ''}). ` +
      `Źródło: AutoKarma.pl, ${d.sourceUrl} — gdy podajesz liczby z tego źródła, ` +
      'nazwij je danymi AutoKarma i podaj ten link. Instrukcja obsługi auta ' +
      'i baza wiedzy PilnujAuto mają pierwszeństwo przed AutoKarma przy ' +
      'rozbieżności, zwłaszcza specyfikacji oleju — oleju nie polecaj wyłącznie na podstawie AutoKarma.',
  ];
  if (d.timing) lines.push(`Rozrząd wg AutoKarma: ${d.timing}.`);
  for (const row of d.service) {
    // Świece zapłonowe w dieslu to błąd tabeli — pomijamy.
    if (/świec zapłonowych/i.test(row.name) &&
        /diesel|multijet|jtd|cdti|tdi|dci|hdi/i.test(d.title)) continue;
    const maker = [fmtKm(row.intervalKm), fmtYears(row.intervalYears)]
      .filter(Boolean).join(' lub ');
    const rec = [fmtKm(row.recommendedKm), fmtYears(row.recommendedYears)]
      .filter(Boolean).join(' lub ');
    lines.push(`${row.name}: producent ${maker || 'brak danych'}` +
      `${rec && rec !== maker ? `, zalecany ${rec}` : ''}` +
      `${row.costIndependentPln ? `, koszt niezależny ok. ${row.costIndependentPln} zł` : ''}.`);
  }
  for (const fluid of d.fluids)
    lines.push(`${fluid.name} wg AutoKarma: ${fluid.value}.`);
  if (d.problems.length) {
    lines.push('Typowe usterki tego wariantu wg AutoKarma: ' +
      d.problems.map((p) =>
        `${p.name}${p.mileage ? ` (${p.mileage} km)` : ''}` +
        `${p.cost ? `, koszt ${p.cost}` : ''}`).join('; ') + '.');
  }
  return lines.join(' ');
}

/**
 * Anonimowy wpis bazy wiedzy z dopasowanego wariantu AutoKarmy
 * (Michał 2027-01-02): same fakty o aucie — typ silnika, rodzaj
 * skrzyni, moc, rozrząd, interwały serwisu i płyny — ze źródłem
 * i linkiem. Bez VIN, rejestracji, polisy, dokumentów i danych
 * właściciela; bez opisów usterek (tylko nazwy jako fakty).
 */
export function autokarmaKnowledgeEntry(car, result) {
  if (!car?.make || !car?.model) return null;
  if (!result || result.status !== 'matched' || !result.data) return null;
  const d = result.data;
  const intervals = {};
  for (const row of d.service || []) {
    if (/świec zapłonowych/i.test(row.name) &&
        /diesel|multijet|jtd|cdti|tdi|dci|hdi/i.test(d.title)) continue;
    const maker = [fmtKm(row.intervalKm), fmtYears(row.intervalYears)]
      .filter(Boolean).join(' lub ');
    const rec = [fmtKm(row.recommendedKm), fmtYears(row.recommendedYears)]
      .filter(Boolean).join(' lub ');
    const value = [maker ? `producent ${maker}` : '',
      rec && rec !== maker ? `zalecany ${rec}` : ''].filter(Boolean).join(', ');
    if (row.name && value) intervals[row.name] = value;
  }
  const guide = {};
  if (d.timing) guide.rozrzad = { value: d.timing, source: 'AutoKarma.pl' };
  if (d.gearboxSpec)
    guide.skrzynia_naped = { value: d.gearboxSpec, source: 'AutoKarma.pl' };
  for (const fluid of d.fluids || [])
    if (fluid.name && fluid.value)
      guide[`plyn_${slugify(fluid.name)}`] =
        { value: `${fluid.name}: ${fluid.value}`, source: 'AutoKarma.pl' };
  const problems = (d.problems || []).map((p) => p.name).filter(Boolean);
  if (problems.length)
    guide.typowe_usterki =
      { value: problems.join('; '), source: 'AutoKarma.pl' };
  const engineFromTitle = String(d.title || '')
    .replace(new RegExp(`^${car.make}\\s+${car.model}\\s*`, 'i'), '').trim();
  return {
    make: car.make,
    model: car.model,
    year: Number(car.year) || null,
    engineCode: car.engineCode || '',
    engine: car.engine || engineFromTitle,
    gearbox: result.variant?.gearbox
      ? gearboxLabel(result.variant.gearbox) : (car.gearbox || ''),
    fuel: car.fuel || '',
    powerKm: result.variant?.powerKm || powerFromInput(car),
    facts: {
      intervals,
      guideData: Object.keys(guide).length ? { autokarma: guide } : {},
    },
    source: 'AutoKarma.pl',
    sourceUrl: d.sourceUrl || result.variant?.url || '',
  };
}

export function autokarmaStatus() {
  return {
    configured: true,
    source: 'autokarma.pl',
    cachedVariants: sitemapCache.urls.length,
    cachedPages: pageCache.size,
  };
}
