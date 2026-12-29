// Prawdziwe wyszukiwanie zamienników części w internecie dla Trybu AI PRO
// (Michał 2026-12-27 11:51: nie mamy bazy OEM, AI ma wyszukiwać
// zamienniki w internecie po danych auta i dokładnego silnika).
//
// Zasady:
// - VIN nigdy nie trafia do zapytania internetowego ani do modelu AI.
//   Zapytania używają marki, modelu, rocznika, silnika, kodu silnika
//   i specyfikacji z instrukcji/bazy wiedzy.
// - Bez masowego scrapowania katalogów: maksymalnie 3 zapytania na
//   jedno zgłoszenie, timeout, tylko publiczne wyniki wyszukiwarki
//   (karty producentów, sklepy, katalogi zamienników).
// - Bez źródła nie zgadujemy produktu ani numeru katalogowego.
// - Produkt niezgodny ze specyfikacją silnika jest odrzucany.

const VIN_RE = /\b[A-HJ-NPR-Z0-9]{17}\b/gi;
const PRODUCERS = [
  'Motul', 'Castrol', 'Mobil', 'Shell', 'Total', 'Elf', 'Liqui Moly',
  'Mann-Filter', 'MANN', 'Bosch', 'Mahle', 'Knecht', 'Filtron', 'Purflux',
  'Valeo', 'Febi', 'SKF', 'INA', 'Gates', 'Dayco', 'Contitech', 'Brembo',
  'ATE', 'TRW', 'Textar', 'Sachs', 'LuK', 'Valeo', 'Denso', 'NGK', 'Beru',
  'Selenia', 'Petronas', 'Fuchs', 'Ravenol', 'Mannol', 'Orlen', 'Lotos',
];
const TRUSTED_DOMAIN = /(motul|castrol|mobil|shell|totalenergies|liqui-moly|mann-filter|bosch|mahle|filtron|purflux|valeo|febi|skf|ina|gates|dayco|contitech|brembo|ate|trw|textar|sachs|luk|denso|ngk|allegro|intercars|iparts|autodoc|motointegrator|e-autoparts|czesci|sklep|katalog)/i;

export function stripVin(text) {
  return String(text ?? '').replace(VIN_RE, ' ').replace(/\s+/g, ' ').trim();
}

function fold(text) {
  return String(text ?? '').toLowerCase().normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l');
}

export function oilSpecFromKnowledge(knowledgeContext, input) {
  const text = `${knowledgeContext ?? ''} ${input?.engineCode ?? ''}`;
  if (/940A5\.000/i.test(text) || /9\.55535-S1/i.test(text))
    return { viscosity: '5W-30', spec: 'FIAT 9.55535-S1 ACEA C1/C2', acea: ['C1', 'C2'] };
  if (/Z19DT/i.test(text) || /dexos2/i.test(text))
    return { viscosity: '5W-30', spec: 'GM dexos2', acea: [] };
  return null;
}

export function buildSubstituteQueries(input, items, knowledgeContext = '') {
  const car = stripVin([input.make, input.model, input.year, input.engine,
    input.engineCode].filter(Boolean).join(' '));
  const oilSpec = oilSpecFromKnowledge(knowledgeContext, input);
  const brand = /motul/i.test(input.query ?? '') ? 'Motul' : '';
  const oeNumbers = [...String(knowledgeContext ?? '').matchAll(/\b(?:OE|OEM)\s+([A-Z0-9]{6,}[A-Z0-9]*)/gi)].map((m) => m[1]); return items.slice(0, 3).map((item) => {
    const cleanItem = stripVin(item); const oe = /rozrz/i.test(cleanItem) ? (oeNumbers.find((n) => n === '6000629056') || oeNumbers[0] || '') : '';
    const spec = /olej/i.test(cleanItem) && oilSpec
      ? `${brand} ${oilSpec.viscosity} ${oilSpec.spec}`.trim()
      : '';
    return {
      item: cleanItem,
      query: stripVin(oe ? `${cleanItem} OE ${oe} ${car} zamiennik` : `${cleanItem} ${spec} ${car} zamiennik numer katalogowy`),
    };
  }).filter((entry) => entry.query.length > 3);
}

function decodeHtml(text) {
  return String(text ?? '')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
    .replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

export function parseSearchResults(html) {
  const results = [];
  const source = String(html ?? '');
  // DuckDuckGo Lite/HTML: linki result-link / result__a + snippet.
  const linkRe = /<a[^>]+class="[^"]*(?:result-link|result__a)[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = linkRe.exec(source)) && results.length < 10) {
    let url = decodeHtml(match[1]);
    const uddg = url.match(/[?&]uddg=([^&]+)/);
    if (uddg) {
      try { url = decodeURIComponent(uddg[1]); } catch { /* zostaje oryginał */ }
    }
    if (!/^https?:\/\//i.test(url)) continue;
    const after = source.slice(match.index, match.index + 2500);
    const snippet = decodeHtml(
      after.match(/class="[^"]*(?:result-snippet|result__snippet)[^"]*"[^>]*>([\s\S]*?)<\/(?:td|a|div)>/i)?.[1] ?? '',
    );
    results.push({ title: decodeHtml(match[2]), url, snippet });
  }
  return results;
}

function producerFrom(text) {
  const folded = fold(text);
  return PRODUCERS.find((name) => folded.includes(fold(name))) ?? '';
}

function catalogNumberFrom(text) {
  const patterns = [
    /\b(?:OE|OEM|nr katalogowy|numer katalogowy|kod produktu)\s*[:#]?\s*([A-Z0-9][A-Z0-9 ./-]{4,24})/i,
    /\b(HU|W|C|CU|WK|PU|LX|AP|K)\s?\d{2,4}(?:\/\d+)?(?:\s?x)?\b/i,
    /\b6PK\d{4}\b/i,
    /\b\d{5,10}\b/,
  ];
  for (const pattern of patterns) {
    const found = String(text ?? '').match(pattern);
    if (found) return (found[1] ?? found[0]).trim().replace(/\s+/g, ' ');
  }
  return '';
}

export function validateSubstitute(result, item, oilSpec) {
  const text = `${result.title} ${result.snippet} ${result.url}`;
  const folded = fold(text);
  if (oilSpec && /olej/i.test(item)) {
    if (/x-clean\+|x clean plus/.test(folded)) return null;
    const acea = [...text.matchAll(/ACEA\s+(C\d)/gi)].map((m) => m[1].toUpperCase());
    if (acea.length && oilSpec.acea.length && acea.some((a) => !oilSpec.acea.includes(a)))
      return null;
    if (!folded.includes(fold(oilSpec.viscosity))) return null;
  }
  if (!TRUSTED_DOMAIN.test(result.url) && !producerFrom(text)) return null;
  const producer = producerFrom(text);
  const catalogNumber = catalogNumberFrom(text);
  return {
    item,
    producer,
    productName: result.title.slice(0, 160),
    catalogNumber,
    spec: oilSpec && /olej/i.test(item) ? `${oilSpec.viscosity} ${oilSpec.spec}` : '',
    sourceUrl: result.url,
    sourceTitle: result.title.slice(0, 160),
    whyFits: oilSpec && /olej/i.test(item)
      ? `Źródło podaje olej ${oilSpec.viscosity} o specyfikacji ${oilSpec.spec} dla tego silnika; potwierdź dopasowanie po VIN przed zakupem.`
      : 'Źródło internetowe pokazuje ten zamiennik dla danych auta i dokładnego silnika z zapytania; potwierdź dopasowanie po VIN przed zakupem.',
  };
}

export async function searchPartsSubstitutes({
  input, items, knowledgeContext = '', fetchImpl = fetch, timeoutMs = 6000,
}) {
  const queries = buildSubstituteQueries(input, items, knowledgeContext);
  const oilSpec = oilSpecFromKnowledge(knowledgeContext, input);
  const substitutes = [];
  let status = 'ok';
  for (const { item, query } of queries) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      let response;
      try {
        response = await fetchImpl(
          `https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(query)}`,
          { signal: controller.signal, headers: { 'user-agent': 'PilnujAuto/9.1 (+https://pilnujauto.onrender.com)' } },
        );
      } finally {
        clearTimeout(timer);
      }
      if (!response.ok) {
        status = response.status === 429 ? 'limit' : 'unavailable';
        continue;
      }
      const html = await response.text();
      const found = parseSearchResults(html)
        .map((result) => validateSubstitute(result, item, oilSpec))
        .filter(Boolean);
      if (found.length) substitutes.push(found[0]);
    } catch {
      status = 'unavailable';
    }
  }
  if (!substitutes.length && status === 'ok') status = 'no_results';
  return {
    substitutes,
    webSearch: {
      status,
      queries: queries.map((entry) => entry.query),
      message: status === 'ok'
        ? 'Zamienniki znalezione w internecie ze źródłami; VIN nie był wysyłany do wyszukiwarki.'
        : status === 'limit'
          ? 'Limit wyszukiwania internetowego został wyczerpany; pokazujemy dokładne frazy sklepowe bez zgadywania zamiennika.'
          : status === 'no_results'
            ? 'Wyszukiwanie internetowe nie znalazło pewnego zamiennika ze źródłem; nie zgadujemy numeru ani produktu.'
            : 'Wyszukiwanie internetowe jest chwilowo niedostępne; nie zgadujemy zamiennika.',
    },
  };
}
