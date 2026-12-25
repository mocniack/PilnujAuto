// Ceny paliw (Michał 2026-12-25): maksymalne ceny CPN z obwieszczeń
// Ministerstwa Energii (gov.pl) i Monitora Polskiego (publiczne API ELI
// Sejmu), a po zakończeniu CPN tygodniowa prognoza REFLEX oznaczona jako
// prognoza. Serwer nie przechowuje danych klientów: tylko cache cen
// publicznych w RAM. Cen nigdy nie wpisujemy na stałe — brak źródła
// oznacza brak ceny, nie zgadywanie.
import zlib from 'node:zlib';

export const FUEL_KINDS = ['pb95', 'pb98', 'diesel', 'lpg'];
export const FUEL_LABELS = {
  pb95: 'benzyna 95',
  pb98: 'benzyna 98',
  diesel: 'olej napędowy',
  lpg: 'LPG',
};

const MONTHS_PL = {
  stycznia: 1, lutego: 2, marca: 3, kwietnia: 4, maja: 5, czerwca: 6,
  lipca: 7, sierpnia: 8, września: 9, października: 10, listopada: 11,
  grudnia: 12,
  sty: 1, lut: 2, mar: 3, kwi: 4, maj: 5, cze: 6, lip: 7, sie: 8,
  wrz: 9, paź: 10, lis: 11, gru: 12,
};

export function htmlToText(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&ndash;|&mdash;/gi, '–')
    .replace(/\s+/g, ' ')
    .trim();
}

const priceNum = (s) => {
  const n = Number(String(s).replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) && n > 0 && n < 30 ? Math.round(n * 100) / 100 : null;
};

const iso = (y, m, d) =>
  `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

export function addDaysIso(dateIso, days) {
  const d = new Date(`${dateIso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Data w Europe/Warsaw jako YYYY-MM-DD (ceny CPN obowiązują w Polsce). */
export function warsawToday(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Warsaw', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
}

/**
 * Artykuł gov.pl Ministerstwa Energii, np.:
 * „Maksymalne ceny paliw, które będą obowiązywać w dniach 24-28 grudnia
 * 2026 r.: benzyna 95 – 5,93 zł/l, benzyna 98 – 6,57 zł/l,
 * olej napędowy – 6,97 zł/l”.
 */
export function parseGovCpnArticle(html) {
  const text = htmlToText(html);
  const range = text.match(
    /obowiązywać w dniach\s+(\d{1,2})(?:\s+([a-ząćęłńóśźż]+))?\s*[-–]\s*(\d{1,2})\s+([a-ząćęłńóśźż]+)\s+(\d{4})/i,
  );
  const single = text.match(
    /obowiązywać\s+(?:w dniu\s+)?(\d{1,2})\s+([a-ząćęłńóśźż]+)\s+(\d{4})/i,
  );
  let from = null;
  let to = null;
  if (range) {
    const y = Number(range[5]);
    const mTo = MONTHS_PL[range[4].toLowerCase()];
    const mFrom = range[2] ? MONTHS_PL[range[2].toLowerCase()] : mTo;
    if (!mTo || !mFrom) return null;
    from = iso(mFrom > mTo ? y - 1 : y, mFrom, Number(range[1]));
    to = iso(y, mTo, Number(range[3]));
  } else if (single) {
    const m = MONTHS_PL[single[2].toLowerCase()];
    if (!m) return null;
    from = iso(Number(single[3]), m, Number(single[1]));
    to = from;
  } else {
    return null;
  }
  const grab = (re) => {
    const m = text.match(re);
    return m ? priceNum(m[1]) : null;
  };
  const prices = {
    pb95: grab(/benzyna 95\s*[–-]\s*(\d+[,.]\d{2})\s*zł\/l/i),
    pb98: grab(/benzyna 98\s*[–-]\s*(\d+[,.]\d{2})\s*zł\/l/i),
    diesel: grab(/olej napędowy\s*[–-]\s*(\d+[,.]\d{2})\s*zł\/l/i),
  };
  if (prices.pb95 == null || prices.pb98 == null || prices.diesel == null) return null;
  return { from, to, prices, source: 'gov.pl' };
}

/**
 * Tekst obwieszczenia z Monitora Polskiego: cena brutto po VAT jest
 * w punkcie b) każdego paliwa („powiększona o podatek ... wynosi
 * 5,92 zł za 1 l”). Kolejność: Pb95, Pb98, olej napędowy.
 */
export function parseMonitorPolskiText(text) {
  const clean = String(text || '').replace(/\s+/g, ' ');
  const gross = [...clean.matchAll(/powiększona o podatek[^.]*?wynosi\s+(\d+[,.]\d{2})\s*zł za 1 l/gi)]
    .map((m) => priceNum(m[1]));
  if (gross.length < 3 || gross.some((p) => p == null)) return null;
  return { pb95: gross[0], pb98: gross[1], diesel: gross[2] };
}

/** Minimalny odczyt tekstu PDF (strumienie FlateDecode, TJ/Tj, ToUnicode). */
export function extractPdfText(buffer) {
  const raw = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  const latin = raw.toString('latin1');
  // Obiekty PDF: numer -> treść (słownik + opcjonalny strumień).
  const objects = new Map();
  const objRe = /(\d+)\s+0\s+obj\b([\s\S]*?)endobj/g;
  let m;
  while ((m = objRe.exec(latin)) !== null) {
    objects.set(Number(m[1]), m[2]);
  }
  const inflateStream = (body) => {
    const start = body.indexOf('stream');
    if (start < 0) return null;
    let dataStart = start + 'stream'.length;
    if (body[dataStart] === '\r') dataStart += 1;
    if (body[dataStart] === '\n') dataStart += 1;
    const end = body.indexOf('endstream', dataStart);
    if (end < 0) return null;
    const bytes = Buffer.from(body.slice(dataStart, end).replace(/\r?\n$/, ''), 'latin1');
    try {
      return zlib.inflateSync(bytes).toString('latin1');
    } catch {
      return bytes.toString('latin1');
    }
  };
  // Mapy ToUnicode per obiekt czcionki.
  const cmapFor = (fontObjNum) => {
    const body = objects.get(fontObjNum) || '';
    const ref = body.match(/\/ToUnicode\s+(\d+)\s+0\s+R/);
    if (!ref) return null;
    const cmapText = inflateStream(objects.get(Number(ref[1])) || '');
    if (!cmapText) return null;
    const map = new Map();
    for (const range of cmapText.matchAll(/<([0-9A-Fa-f]{4})>\s*<([0-9A-Fa-f]{4})>\s*\[([^\]]*)\]/g)) {
      const startCode = parseInt(range[1], 16);
      const targets = [...range[3].matchAll(/<([0-9A-Fa-f]{4,})>/g)].map((t) => t[1]);
      targets.forEach((hex, i) => {
        map.set(startCode + i, String.fromCodePoint(parseInt(hex.slice(-4), 16)));
      });
    }
    for (const range of cmapText.matchAll(/<([0-9A-Fa-f]{4})>\s*<([0-9A-Fa-f]{4})>\s*<([0-9A-Fa-f]{4})>/g)) {
      const a = parseInt(range[1], 16);
      const b = parseInt(range[2], 16);
      const target = parseInt(range[3], 16);
      for (let code = a; code <= b && code - a < 512; code += 1) {
        if (!map.has(code)) map.set(code, String.fromCodePoint(target + (code - a)));
      }
    }
    for (const pair of cmapText.matchAll(/<([0-9A-Fa-f]{4})>\s*<([0-9A-Fa-f]{4})>(?!\s*<)/g)) {
      const code = parseInt(pair[1], 16);
      if (!map.has(code)) map.set(code, String.fromCodePoint(parseInt(pair[2], 16)));
    }
    return map;
  };
  // Zasoby czcionek /Fxx -> obiekt.
  const fontMaps = new Map();
  for (const body of objects.values()) {
    for (const ref of body.matchAll(/\/(F\w+)\s+(\d+)\s+0\s+R/g)) {
      if (!fontMaps.has(ref[1])) fontMaps.set(ref[1], cmapFor(Number(ref[2])));
    }
  }
  const decodeHex = (hex, cmap) => {
    let out = '';
    for (let i = 0; i + 4 <= hex.length; i += 4) {
      const code = parseInt(hex.slice(i, i + 4), 16);
      out += cmap?.get(code) ?? '';
    }
    return out;
  };
  const decodeLiteral = (s) =>
    s.replace(/\\([()\\])/g, '$1').replace(/\\n/g, ' ');
  const parts = [];
  for (const body of objects.values()) {
    if (!/\/Type\s*\/Page\b/.test(body) && !body.includes(' TJ') && !body.includes(' Tj')) {
      // Strumienie treści rozpoznajemy po operatorach tekstu poniżej.
    }
    const content = inflateStream(body);
    if (!content || (!content.includes(' TJ') && !content.includes(' Tj'))) continue;
    if (content.includes('begincmap')) continue;
    let cmap = null;
    const tokenRe = /\/(F\w+)\s+[\d.]+\s+Tf|\[((?:[^\[\]]|\][^T])*)\]\s*TJ|\((?:\\.|[^()\\])*\)\s*Tj|<([0-9A-Fa-f]+)>\s*Tj/g;
    let t;
    while ((t = tokenRe.exec(content)) !== null) {
      if (t[1]) {
        cmap = fontMaps.get(t[1]) ?? null;
        continue;
      }
      if (t[2] != null) {
        for (const piece of t[2].matchAll(/\((?:\\.|[^()\\])*\)|<([0-9A-Fa-f]+)>/g)) {
          parts.push(piece[1] ? decodeHex(piece[1], cmap) : decodeLiteral(piece[0].slice(1, -1)));
        }
        parts.push(' ');
        continue;
      }
      if (t[3]) parts.push(decodeHex(t[3], cmap));
      else parts.push(decodeLiteral(t[0].replace(/\s*Tj$/, '').slice(1, -1)));
      parts.push(' ');
    }
  }
  return parts.join('').replace(/\s+/g, ' ').trim();
}

/**
 * Lista wiadomości REFLEX (reflex.com.pl/app/prognozy): wpisy
 * „Maksymalne ceny paliw ciekłych ... od czwartku 24 do poniedziałku
 * 28 grudnia br.: Pb95 - 5,93 zł za 1 l; Pb98 - 6,57 zł za 1 l;
 * ON - 6,97 zł za 1 l.” oraz link do komentarza z prognozą tygodniową.
 */
export function parseReflexNews(html, yearHint) {
  const text = htmlToText(html);
  const announcements = [];
  const entryRe =
    /Maksymalne ceny paliw ciekłych na stacjach paliw od\s+(?:\p{L}+\s+)?(\d{1,2})(?:\s+(\p{L}+))?(?:\s+do\s+(?:\p{L}+\s+)?(\d{1,2})\s+(\p{L}+))?(?:\s+br\.)?\s*:\s*Pb95\s*[-–]\s*(\d+[,.]\d{2})[^;]*;\s*Pb98\s*[-–]\s*(\d+[,.]\d{2})[^;]*;\s*ON\s*[-–]\s*(\d+[,.]\d{2})/giu;
  let m;
  while ((m = entryRe.exec(text)) !== null) {
    const monthTo = m[4] ? MONTHS_PL[m[4].toLowerCase()] : null;
    const monthFrom = m[2] ? MONTHS_PL[m[2].toLowerCase()] : monthTo;
    if (!monthFrom) continue;
    const year = yearHint;
    const from = iso(monthTo && monthFrom > monthTo ? year - 1 : year, monthFrom, Number(m[1]));
    const to = m[3] && monthTo ? iso(year, monthTo, Number(m[3])) : from;
    const prices = { pb95: priceNum(m[5]), pb98: priceNum(m[6]), diesel: priceNum(m[7]) };
    if (Object.values(prices).some((p) => p == null)) continue;
    announcements.push({ from, to, prices, source: 'reflex.com.pl' });
  }
  const forecastLinks = [...String(html).matchAll(/href="(\/wiadomosci\/reflex-[^"]+)"/g)]
    .map((x) => x[1]);
  return { announcements, forecastLink: forecastLinks[0] || null };
}

/** Prognoza tygodniowa REFLEX z komentarza (średnie ceny detaliczne). */
export function parseReflexForecast(html) {
  const text = htmlToText(html);
  const head = text.match(
    /Prognoza średnich cen detalicznych na tydzień\s+\d+\s*\(\s*(\d{1,2})(?:\.(\d{1,2}))?\s*[-–]\s*(\d{1,2})\.(\d{1,2})\.(\d{4})\s*\)/i,
  );
  if (!head) return null;
  const section = text.slice(head.index, head.index + 600);
  const grab = (label) => {
    const m = section.match(new RegExp(`${label}\\s*:\\s*(\\d+[,.]\\d{2})\\s*zł/l`, 'i'));
    return m ? priceNum(m[1]) : null;
  };
  const prices = {
    pb95: grab('Benzyna bezołowiowa 95'),
    pb98: grab('Benzyna bezołowiowa 98'),
    diesel: grab('Olej napędowy'),
    lpg: grab('Autogaz'),
  };
  if (prices.pb95 == null && prices.diesel == null) return null;
  const year = Number(head[5]);
  const fromMonth = head[2] ? Number(head[2]) : Number(head[4]);
  return {
    from: iso(fromMonth > Number(head[4]) ? year - 1 : year, fromMonth, Number(head[1])),
    to: iso(year, Number(head[4]), Number(head[3])),
    prices,
    source: 'REFLEX',
    forecast: true,
  };
}

/**
 * Raport cen z obwieszczeń: cena obowiązuje od `from` do kolejnego
 * obwieszczenia (weekend/święta: ostatnia cena zostaje). Jutro znamy
 * tylko, gdy obwieszczenie obejmuje jutro albo wchodzi w życie jutro.
 */
export function buildFuelPriceReport({ announcements, forecast = null, today }) {
  const sorted = [...announcements]
    .filter((a) => a && a.from && a.prices)
    .sort((a, b) => a.from.localeCompare(b.from));
  const dedup = [];
  for (const a of sorted) {
    const prev = dedup[dedup.length - 1];
    if (prev && prev.from === a.from) dedup[dedup.length - 1] = a;
    else dedup.push(a);
  }
  const priceOn = (date) => {
    let current = null;
    for (const a of dedup) {
      if (a.from <= date) current = a;
      else break;
    }
    return current;
  };
  const tomorrow = addDaysIso(today, 1);
  const todayAnn = priceOn(today);
  const tomorrowAnn = priceOn(tomorrow);
  // CPN aktywny, gdy ostatnie obwieszczenie nie jest starsze niż tydzień
  // (przerwa świąteczna) — starsze oznacza koniec programu.
  const latest = dedup[dedup.length - 1] || null;
  const cpnActive = Boolean(
    latest && latest.from >= addDaysIso(today, -7) && (latest.to || latest.from) >= addDaysIso(today, -2),
  );
  const history = [];
  if (dedup.length) {
    const start = addDaysIso(today, -41);
    for (let d = start; d <= today; d = addDaysIso(d, 1)) {
      const ann = priceOn(d);
      if (ann) history.push({ date: d, prices: ann.prices });
    }
  }
  const diff = {};
  for (const kind of FUEL_KINDS) {
    const t = todayAnn?.prices?.[kind];
    const n = tomorrowAnn?.prices?.[kind];
    diff[kind] = t != null && n != null ? Math.round((n - t) * 100) / 100 : null;
  }
  return {
    country: 'PL',
    currency: 'PLN',
    unit: 'zł/l',
    today: todayAnn ? { date: today, prices: todayAnn.prices, from: todayAnn.from, to: todayAnn.to } : null,
    tomorrow: tomorrowAnn && tomorrowAnn !== todayAnn
      ? { date: tomorrow, prices: tomorrowAnn.prices, from: tomorrowAnn.from, to: tomorrowAnn.to }
      : tomorrowAnn
        ? { date: tomorrow, prices: tomorrowAnn.prices, from: tomorrowAnn.from, to: tomorrowAnn.to, sameAsToday: true }
        : null,
    diffTomorrow: diff,
    history,
    cpnActive,
    forecast: cpnActive ? null : forecast,
    sources: [...new Set(dedup.map((a) => a.source).filter(Boolean))],
  };
}

const ELI_SEARCH =
  'https://api.sejm.gov.pl/eli/acts/search?publisher=MP&keyword=paliwa&limit=30';
const REFLEX_FORECASTS = 'https://reflex.com.pl/app/prognozy';
const GOV_LISTINGS = [
  'https://www.gov.pl/web/energia/wiadomosci',
  'https://www.gov.pl/web/energia/aktualnosci',
];

async function fetchText(fetchFn, url, timeoutMs = 9000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetchFn(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'PilnujAuto/5.28 (+https://pilnujauto.onrender.com)' },
    });
    if (!r.ok) throw new Error(`http_${r.status}`);
    return await r.text();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchBuffer(fetchFn, url, timeoutMs = 12000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetchFn(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'PilnujAuto/5.28 (+https://pilnujauto.onrender.com)' },
    });
    if (!r.ok) throw new Error(`http_${r.status}`);
    return Buffer.from(await r.arrayBuffer());
  } finally {
    clearTimeout(timer);
  }
}

/** Obwieszczenia z Monitora Polskiego przez API ELI (historia do wykresu). */
export async function fetchMonitorPolskiAnnouncements(fetchFn, limit = 21) {
  const data = JSON.parse(await fetchText(fetchFn, ELI_SEARCH));
  const items = (data.items || [])
    .filter((i) => /maksymalnej ceny paliw/i.test(i.title || ''))
    .slice(0, limit);
  const out = [];
  for (const item of items) {
    try {
      const pdf = await fetchBuffer(
        fetchFn,
        `https://api.sejm.gov.pl/eli/acts/${item.ELI}/text.pdf`,
      );
      const prices = parseMonitorPolskiText(extractPdfText(pdf));
      if (!prices) continue;
      // Cena obowiązuje od dnia następnego po publikacji w Monitorze.
      const from = addDaysIso(item.promulgation || item.announcementDate, 1);
      out.push({ from, to: from, prices, source: 'Monitor Polski' });
    } catch {
      // Pojedyncze obwieszczenie może chwilowo nie odpowiadać.
    }
  }
  return out;
}

/** Najnowsze obwieszczenie z gov.pl (Ministerstwo Energii). */
export async function fetchGovAnnouncement(fetchFn) {
  for (const listing of GOV_LISTINGS) {
    try {
      const html = await fetchText(fetchFn, listing, 7000);
      const links = [...html.matchAll(/href="(\/web\/energia\/[^"]*(?:maksymaln[aey]-cen[aey]|maksymalne-ceny)[^"]*)"/gi)]
        .map((x) => x[1]);
      for (const link of [...new Set(links)].slice(0, 3)) {
        const article = await fetchText(fetchFn, `https://www.gov.pl${link}`, 7000);
        const parsed = parseGovCpnArticle(article);
        if (parsed) return parsed;
      }
    } catch {
      // gov.pl bywa niedostępne dla serwerów — zostaje Monitor Polski.
    }
  }
  return null;
}

let cache = { at: 0, report: null };
const CACHE_MS = 3 * 3600_000;

export async function getFuelPrices({ fetchFn = fetch, now = new Date(), force = false } = {}) {
  if (!force && cache.report && now.getTime() - cache.at < CACHE_MS) {
    return { ...cache.report, cached: true };
  }
  const today = warsawToday(now);
  const announcements = [];
  let forecast = null;
  const errors = [];
  // REFLEX: najświeższe limity CPN i link do prognozy tygodniowej.
  try {
    const html = await fetchText(fetchFn, REFLEX_FORECASTS);
    const reflex = parseReflexNews(html, Number(today.slice(0, 4)));
    announcements.push(...reflex.announcements);
    if (reflex.forecastLink) {
      try {
        const article = await fetchText(fetchFn, `https://reflex.com.pl${reflex.forecastLink}`);
        forecast = parseReflexForecast(article);
      } catch {
        errors.push('reflex_forecast');
      }
    }
  } catch {
    errors.push('reflex');
  }
  // gov.pl: obwieszczenie Ministerstwa Energii (wymagane źródło).
  try {
    const gov = await fetchGovAnnouncement(fetchFn);
    if (gov) announcements.push(gov);
  } catch {
    errors.push('gov');
  }
  // Monitor Polski: historia obwieszczeń do wykresu.
  try {
    announcements.push(...(await fetchMonitorPolskiAnnouncements(fetchFn)));
  } catch {
    errors.push('monitor_polski');
  }
  if (!announcements.length && !forecast) {
    if (cache.report) return { ...cache.report, cached: true, stale: true };
    throw new Error('fuel_prices_unavailable');
  }
  let charging = null;
  try {
    charging = await fetchChargingPrices(fetchFn);
  } catch {
    errors.push('charging');
  }
  const report = {
    ok: true,
    ...buildFuelPriceReport({ announcements, forecast, today }),
    charging,
    news: buildMarketNews({ announcements, forecast, charging, today }),
    fetchedAt: now.toISOString(),
    sourceErrors: errors,
  };
  cache = { at: now.getTime(), report };
  return report;
}

export function resetFuelPriceCache() {
  cache = { at: 0, report: null };
}

/**
 * Ceny ładowania aut elektrycznych: mediana bez abonamentu z rejestru
 * EIPA (UDT), zestawiana codziennie przez tylkoelektryki.pl — AC,
 * DC do 149 kW, HPC od 150 kW, z historią dzień po dniu do wykresu.
 */
export function parseChargingPrices(html) {
  const text = htmlToText(html);
  const head = text.match(
    /rejestru EIPA[^.]*?na\s+(\d{1,2})\s+([a-ząćęłńóśźż]+)\s+(\d{4})[^.]*?mediana ceny ładowania[^.]*?wynosi w Polsce\s+(\d+[,.]\d{2})\s*zł\/kWh na ładowarkach AC,\s*(\d+[,.]\d{2})\s*zł\/kWh na stacjach DC do 149 kW i\s+(\d+[,.]\d{2})\s*zł\/kWh na stacjach HPC/i,
  );
  if (!head) return null;
  const month = MONTHS_PL[head[2].toLowerCase()];
  if (!month) return null;
  const history = [];
  const tableStart = text.indexOf('Mediany dzień po dniu');
  if (tableStart >= 0) {
    const section = text.slice(tableStart, tableStart + 4000);
    for (const row of section.matchAll(
      /(\d{2})\.(\d{2})\.(\d{4})\s+(\d+[,.]\d{2})\s*zł\s+(\d+[,.]\d{2})\s*zł\s+(\d+[,.]\d{2})\s*zł/g,
    )) {
      history.push({
        date: iso(Number(row[3]), Number(row[2]), Number(row[1])),
        ac: priceNum(row[4]),
        dc: priceNum(row[5]),
        hpc: priceNum(row[6]),
      });
    }
    history.sort((a, b) => a.date.localeCompare(b.date));
  }
  return {
    date: iso(Number(head[3]), month, Number(head[1])),
    ac: priceNum(head[4]),
    dc: priceNum(head[5]),
    hpc: priceNum(head[6]),
    unit: 'zł/kWh',
    history,
    source: 'rejestr EIPA (UDT), zestawienie tylkoelektryki.pl',
  };
}

export async function fetchChargingPrices(fetchFn) {
  const html = await fetchText(fetchFn, 'https://tylkoelektryki.pl/ceny-ladowania');
  return parseChargingPrices(html);
}

/**
 * Aktualności z rynku paliw/energii (Michał 2026-12-25): krótkie fakty
 * z tych samych publicznych źródeł co ceny (obwieszczenia CPN, prognoza
 * REFLEX, mediany EIPA) plus znana podwyżka w Niemczech. Każda pozycja:
 * tytuł, data, źródło i link. Artykułów nie przepisujemy, cen i dat
 * nie zgadujemy — brak danych źródłowych oznacza brak pozycji.
 */
export function priceTrend(points, days = 14) {
  const sorted = [...(points || [])]
    .filter((p) => p && p.date && Number.isFinite(p.value))
    .sort((a, b) => a.date.localeCompare(b.date));
  if (sorted.length < 2) return null;
  const last = sorted[sorted.length - 1];
  const cutoff = addDaysIso(last.date, -days);
  const base = [...sorted].reverse().find((p) => p.date <= cutoff) || sorted[0];
  if (base.date === last.date) return null;
  const change = Math.round((last.value - base.value) * 100) / 100;
  return {
    direction: change > 0.02 ? 'up' : change < -0.02 ? 'down' : 'stable',
    change,
    from: base.date,
    to: last.date,
    fromValue: base.value,
    toValue: last.value,
  };
}

const fmtPln = (n) => Number(n).toFixed(2).replace('.', ',');
const trendWord = (d) => (d === 'up' ? 'rośnie' : d === 'down' ? 'spada' : 'stabilnie');

export function buildMarketNews({ announcements = [], forecast = null, charging = null, today }) {
  const news = [];
  const report = buildFuelPriceReport({ announcements, forecast, today });
  const sorted = [...announcements]
    .filter((a) => a && a.from && a.prices)
    .sort((a, b) => a.from.localeCompare(b.from));
  const latest = sorted[sorted.length - 1] || null;

  if (latest) {
    news.push({
      id: `cpn-${latest.from}`,
      date: latest.from,
      country: 'PL',
      topic: 'fuel',
      title: `Maksymalne ceny CPN od ${latest.from}${latest.to && latest.to !== latest.from ? ` do ${latest.to}` : ''}`,
      summary:
        `Benzyna 95 do ${fmtPln(latest.prices.pb95)} zł/l, benzyna 98 do ${fmtPln(latest.prices.pb98)} zł/l, ` +
        `olej napędowy do ${fmtPln(latest.prices.diesel)} zł/l.`,
      source: latest.source === 'gov.pl' ? 'Ministerstwo Energii (gov.pl)' : latest.source,
      url: latest.source === 'gov.pl'
        ? 'https://www.gov.pl/web/energia/wiadomosci'
        : 'https://reflex.com.pl/app/prognozy',
      trend: null,
    });
  }

  const diffs = ['pb95', 'pb98', 'diesel']
    .map((kind) => ({ kind, diff: report.diffTomorrow[kind] }))
    .filter((x) => x.diff != null && x.diff !== 0);
  if (report.cpnActive && report.tomorrow && !report.tomorrow.sameAsToday && diffs.length) {
    const up = diffs.some((x) => x.diff > 0);
    news.push({
      id: `cpn-jutro-${report.tomorrow.date}`,
      date: report.tomorrow.date,
      country: 'PL',
      topic: 'fuel',
      title: up ? 'Jutro maksymalne ceny CPN rosną' : 'Jutro maksymalne ceny CPN spadają',
      summary: diffs
        .map((x) => `${FUEL_LABELS[x.kind]} ${x.diff > 0 ? '+' : ''}${Math.round(x.diff * 100)} gr/l`)
        .join(', ') + '.',
      source: 'obwieszczenia Ministerstwa Energii (CPN)',
      url: 'https://www.gov.pl/web/energia/wiadomosci',
      trend: up ? 'up' : 'down',
    });
  }

  const trendParts = [];
  let mainTrend = null;
  for (const kind of ['diesel', 'pb95']) {
    const points = report.history
      .filter((h) => h.prices[kind] != null)
      .map((h) => ({ date: h.date, value: h.prices[kind] }));
    const trend = priceTrend(points, 14);
    if (!trend) continue;
    if (kind === 'diesel') mainTrend = trend.direction;
    trendParts.push(
      `${FUEL_LABELS[kind]}: ${trendWord(trend.direction)} ` +
      `(${trend.change > 0 ? '+' : ''}${Math.round(trend.change * 100)} gr/l od ${trend.from})`,
    );
  }
  if (trendParts.length) {
    news.push({
      id: `trend-cpn-${today}`,
      date: today,
      country: 'PL',
      topic: 'fuel',
      title: 'Trend maksymalnych cen CPN (14 dni)',
      summary: trendParts.join('; ') + '.',
      source: 'obwieszczenia CPN, obliczenie PilnujAuto',
      url: 'https://reflex.com.pl/app/prognozy',
      trend: mainTrend,
    });
  }

  if (forecast && forecast.prices) {
    const parts = ['pb95', 'diesel', 'lpg']
      .filter((kind) => forecast.prices[kind] != null)
      .map((kind) => `${FUEL_LABELS[kind]} ok. ${fmtPln(forecast.prices[kind])} zł/l`);
    if (parts.length) {
      news.push({
        id: `prognoza-reflex-${forecast.from}`,
        date: forecast.from,
        country: 'PL',
        topic: 'fuel',
        title: `Prognoza cen paliw REFLEX na ${forecast.from} – ${forecast.to}`,
        summary: parts.join(', ') + '. To prognoza średnich cen, nie pewnik.',
        source: 'REFLEX',
        url: 'https://reflex.com.pl/app/prognozy',
        trend: null,
      });
    }
  }

  if (!report.cpnActive && latest) {
    news.push({
      id: `cpn-koniec-${today}`,
      date: today,
      country: 'PL',
      topic: 'fuel',
      title: 'Pakiet CPN nie obowiązuje',
      summary:
        'Ostatnie obwieszczenie maksymalnych cen jest już nieaktualne. ' +
        'Pokazujemy tygodniową prognozę REFLEX oznaczoną jako prognoza.',
      source: 'Ministerstwo Energii (gov.pl)',
      url: 'https://www.gov.pl/web/energia/wiadomosci',
      trend: null,
    });
  } else if (report.cpnActive && today <= '2026-12-31') {
    news.push({
      id: 'cpn-do-2026-12-31',
      date: today,
      country: 'PL',
      topic: 'fuel',
      title: 'Pakiet CPN obowiązuje do 31 grudnia 2026',
      summary:
        'Maksymalne ceny paliw są obwieszczane na kolejne dni. ' +
        'Czy pakiet zostanie przedłużony, nie wiadomo — śledzimy obwieszczenia.',
      source: 'Ministerstwo Energii (gov.pl)',
      url: 'https://www.gov.pl/web/energia/wiadomosci',
      trend: null,
    });
  }

  if (charging && charging.date) {
    news.push({
      id: `eipa-${charging.date}`,
      date: charging.date,
      country: 'PL',
      topic: 'energy',
      title: 'Ceny ładowania aut elektrycznych (mediany)',
      summary:
        `Bez abonamentu: AC ${fmtPln(charging.ac)} zł/kWh, DC ${fmtPln(charging.dc)} zł/kWh, ` +
        `HPC ${fmtPln(charging.hpc)} zł/kWh.`,
      source: charging.source || 'rejestr EIPA (UDT)',
      url: 'https://tylkoelektryki.pl/ceny-ladowania',
      trend: null,
    });
    const dcTrend = priceTrend(
      (charging.history || []).map((h) => ({ date: h.date, value: h.dc })), 14,
    );
    if (dcTrend) {
      news.push({
        id: `trend-eipa-${charging.date}`,
        date: charging.date,
        country: 'PL',
        topic: 'energy',
        title: 'Trend cen ładowania DC (14 dni)',
        summary:
          `Mediana DC ${trendWord(dcTrend.direction)}: z ${fmtPln(dcTrend.fromValue)} ` +
          `do ${fmtPln(dcTrend.toValue)} zł/kWh od ${dcTrend.from}.`,
        source: 'rejestr EIPA (UDT), obliczenie PilnujAuto',
        url: 'https://tylkoelektryki.pl/ceny-ladowania',
        trend: dcTrend.direction,
      });
    }
  }

  // Niemcy: znana, datowana podwyżka — koniec ulgi podatkowej.
  if (today >= '2026-12-01' && today <= '2027-01-15') {
    news.push({
      id: 'de-podwyzka-2027-01-01',
      date: '2027-01-01',
      country: 'DE',
      topic: 'fuel',
      title: 'Niemcy: od 1 stycznia 2027 paliwo droższe o ok. 16,7 centa/l',
      summary:
        'Kończy się ulga podatkowa na benzynę i diesla (14,04 centa/l bez VAT). ' +
        'Zatankuj do pełna przed końcem roku.',
      source: 'spritfuchs24.de',
      url: 'https://spritfuchs24.de/en/spritpreise-2027',
      trend: 'up',
    });
  }

  return news
    .sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id))
    .slice(0, 8);
}
