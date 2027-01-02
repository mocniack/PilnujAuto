// PilnujAuto — serwer odczytu zdjęć BEZ przechowywania danych.
// - brak bazy danych, brak zapisu na dysk, zdjęcie tylko w RAM na czas zapytania
// - logi bez treści: tylko typ skanu, status, czas i rozmiar w KB
// - klucz AI tylko w zmiennych środowiskowych serwera
import http from 'node:http';
import crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { SCAN_TYPES, buildPrompt } from './prompts.mjs';
import { validateResult } from './validate.mjs';
import { getFuelPrices } from './fuelPrices.mjs'; import { getTariff } from './tariff.mjs';
import { getGermanStations, tankerkoenigConfigured } from './tankerkoenig.mjs';
import { planRoute, tomtomConfigured } from './tomtomRoute.mjs';
import { fetchGoogleWorkshops, fetchGoogleWorkshopMap, searchWorkshopContact, googlePlacesConfigured } from './googleWorkshops.mjs';
import { knowledgeBase, formatKnowledgeContext } from './knowledgeBase.mjs';
import { createKnowledgeDriveSync } from './knowledgeDrive.mjs';
import { loadProGuides } from './proGuides.mjs';
import { generateEngineGuide, generateEngineGuides } from './engineGuides.mjs';
import { authorAuth, AUTHOR_PASSWORD_MIN } from './authorAuth.mjs';
import { searchPartsSubstitutes } from './partsWebSearch.mjs';
import { fetchAutokarma, formatAutokarmaContext, autokarmaStatus, autokarmaKnowledgeEntry } from './autokarma.mjs';
import { validateContactPayload, isHoneypotFilled, createContactMailer } from './contactBrevo.mjs';
import { aiTaskPolicy, aiCacheKey, aiCacheGet, aiCacheSet, dedupeInFlight,
  withUserSlot, withAiQueue, recordAiUsage, aiUsageSummary, aiUsageRecent,
  estimateTokens, trimContextForQuestion, capKnowledgeContext,
  aiTestModeRequested, mockResultFor } from './aiBudget.mjs';

const PORT = Number(process.env.PORT || 8080);
const MAX_BODY = Number(process.env.MAX_BODY_BYTES || 8 * 1024 * 1024);
const RATE_LIMIT = Number(process.env.RATE_LIMIT_PER_HOUR || 60);
const APP_TOKEN = process.env.APP_TOKEN || '';
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';
// Modele 2.5 są wycofane dla nowych projektów Gemini API (od 2026-12-01
// gemini-2.5-flash zwraca nowym użytkownikom 404 „no longer available to
// new users”, a gemini-2.5-flash-lite wymaga wcześniejszego użycia 2.5).
// Klucz Michała powstał w nowym projekcie AI Studio, więc stare nazwy
// dawały ai_http_404 mimo poprawnego tokenu. Aktualne zamienniki Google:
// lekki gemini-3.5-flash-lite, mocny gemini-3.8-flash. Stare wartości
// w zmiennych środowiskowych mapujemy na zamienniki, żeby zapomniany
// wpis w panelu hostingu nie psuł skanów po wdrożeniu.
const RETIRED_MODELS = new Map([
  ['gemini-2.5-flash', 'gemini-3.8-flash'],
  ['gemini-2.5-flash-lite', 'gemini-3.5-flash-lite'],
  ['gemini-2.5-pro', 'gemini-3.8-flash'],
  ['gemini-2.0-flash', 'gemini-3.5-flash-lite'],
  ['gemini-2.0-flash-lite', 'gemini-3.5-flash-lite'],
]);
const resolveModel = (value, fallback) => {
  const name = String(value || '').trim().replace(/^models\//, '');
  if (!name) return fallback;
  return RETIRED_MODELS.get(name) || name;
};
const GEMINI_MODEL = resolveModel(process.env.GEMINI_MODEL, 'gemini-3.5-flash-lite');
// Dokumenty z drobnymi numerami (dowód, polisy) czyta mocniejszy model:
// lekki model gubił VIN/tablicę z obróconego zdjęcia dowodu i zwracał je
// jako niepewne/null, mimo poprawnego tokenu i połączenia.
const GEMINI_MODEL_STRONG = resolveModel(process.env.GEMINI_MODEL_STRONG, 'gemini-3.8-flash');
const STRONG_TYPES = new Set(['registration', 'policy', 'culprit-policy', 'policy-terms', 'vehicle-history']);
const modelFor = (type) => (STRONG_TYPES.has(type) ? GEMINI_MODEL_STRONG : GEMINI_MODEL);
// Główne AI: Google Gemini (decyzja Michała 2026-12-25 „To zmien na
// Gemini”) — darmowa pula Cloudflare 10 000 neuronów/dobę dla całej
// aplikacji wyczerpywała się przy testowaniu i nie starczyłaby dla
// 14 testerów. Cloudflare Workers AI zostaje zapasem przy limicie/
// błędzie Gemini. Bez klucza Gemini serwer działa jak dotąd na samym
// Cloudflare. PDF-y czyta tylko Gemini (modele wizyjne Cloudflare nie
// przyjmują PDF). Lekki model wizyjny Llama 3.2 11B zużywa wielokrotnie
// mniej neuronów niż mocny Qwen 3.8 27B, więc Qwen czyta tylko
// dokumenty z drobnymi numerami, a Llama resztę skanów zapasowych.
const CLOUDFLARE_ACCOUNT_ID = String(process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
const CLOUDFLARE_API_TOKEN = String(process.env.CLOUDFLARE_API_TOKEN || process.env.CLOUDFLARE_AUTH_TOKEN || '').trim();
const CLOUDFLARE_MODEL = String(process.env.CLOUDFLARE_MODEL || '@cf/meta/llama-3.2-11b-vision-instruct').trim();
const CLOUDFLARE_MODEL_STRONG = String(process.env.CLOUDFLARE_MODEL_STRONG || '@cf/qwen/qwen3.8-27b').trim();
// Rozmowa bota diagnozy: lekki model tekstowy zamiast mocnego Qwen.
// Qwen 27B z reasoningiem przy długim prompcie rozmowy przekraczał
// timeout 45 s (AbortError) albo zwracał ucięty JSON (ai_bad_json) —
// żywe testy /v1/diagnosis-chat 2026-12-24, APK spadała do offline.
// Llama 3.1 8B Instruct to model tekstowy Cloudflare do dialogu.
const CLOUDFLARE_MODEL_CHAT = String(process.env.CLOUDFLARE_MODEL_CHAT || '@cf/meta/llama-3.1-8b-instruct').trim();
// Model wizyjny zapasowy na wypadek limitu 429: kosztorys estimate już
// idzie na lekkiej Llamie 11B (nie jest w STRONG_TYPES), ale przy
// wyczerpanej dziennej puli neuronów / rate limicie ponawiamy na
// innym aktualnym modelu wizyjnym zamiast od razu zwracać 502.
// Poprzedni model zapasowy Cloudflare wycofał 2026-11-20 (410
// deprecated, żywy test 2026-12-25). Llama 4 Scout przyjmuje ten sam
// format messages z image_url co Llama 3.2 Vision, więc zapas działa
// bez osobnego formatu zapytania.
const resolveCfModel = (value, fallback) => String(value || '').trim() || fallback;
const CLOUDFLARE_MODEL_LIGHT = resolveCfModel(process.env.CLOUDFLARE_MODEL_LIGHT, '@cf/meta/llama-4-scout-17b-16e-instruct');
const cloudflareConfigured = () => Boolean(CLOUDFLARE_ACCOUNT_ID && CLOUDFLARE_API_TOKEN);
const geminiConfigured = () => Boolean(GEMINI_API_KEY);
// Groq jako trzecia, darmowa pula AI (Michał 2026-12-25 „Mozna dodac?”):
// plan Free bez karty, modele openai/gpt-oss-120b, openai/gpt-oss-20b
// i qwen/qwen3.8-27b po 10 zapytań/min i 100/dobę, 8000 tokenów/min
// i 200 000/dobę na model; limit na poziomie organizacji, drugi klucz
// puli nie dokłada. Qwen 3.8 27B jest multimodalny (tekst + zdjęcie,
// JSON mode), więc Groq zapasuje też skany; PDF nadal tylko Gemini.
// Klucz wyłącznie ze zmiennej GROQ_API_KEY na Renderze; bez klucza
// serwer działa jak dotąd (Gemini główne, Cloudflare zapas).
const GROQ_API_KEY = String(process.env.GROQ_API_KEY || '').trim();
const GROQ_MODEL = String(process.env.GROQ_MODEL || 'openai/gpt-oss-20b').trim();
const GROQ_MODEL_STRONG = String(process.env.GROQ_MODEL_STRONG || 'openai/gpt-oss-120b').trim();
const GROQ_MODEL_VISION = String(process.env.GROQ_MODEL_VISION || 'qwen/qwen3.8-27b').trim();
const groqConfigured = () => Boolean(GROQ_API_KEY);
// Czat bot na darmowym DeepSeek (Michał 2026-12-27 00:08: „zmien
// czat bot na darmowego deepseek”). Oficjalne API DeepSeek nie ma
// darmowego poziomu (płatne tokeny z przedpłaconego salda), a model
// DeepSeek na Cloudflare wymaga planu płatnego, więc darmową trasą
// jest Vaaya: model deepseek/deepseek-v4.1-flash:free, endpoint
// zgodny z OpenAI, 200 000 tokenów dziennie bez karty. Klucz
// wymaga konta Vaaya połączonego z kontem GitHub Michała i jest
// ustawiany wyłącznie jako zmienna środowiskowa na Renderze
// (DEEPSEEK_API_KEY albo VAAYA_API_KEY) — nigdy w kodzie ani
// w czacie. Bez klucza czat działa jak dotąd na zapasie
// Gemini/Groq/Cloudflare; z kluczem DeepSeek odpowiada pierwszy,
// a zapas przejmuje rozmowę przy jego limicie albo błędzie.
const DEEPSEEK_API_KEY = String(process.env.DEEPSEEK_API_KEY || process.env.VAAYA_API_KEY || '').trim();
const DEEPSEEK_BASE_URL = String(process.env.DEEPSEEK_BASE_URL || 'https://vaaya.ai/api/llm/v1').trim().replace(/\/+$/, '');
const DEEPSEEK_MODEL = String(process.env.DEEPSEEK_MODEL || 'deepseek/deepseek-v4.1-flash:free').trim();
const deepseekConfigured = () => Boolean(DEEPSEEK_API_KEY);
const cloudflareModelFor = (type) => (STRONG_TYPES.has(type) ? CLOUDFLARE_MODEL_STRONG : CLOUDFLARE_MODEL);
// Gemini główne tylko z ustawionym kluczem; bez klucza głównym zostaje
// Cloudflare, jak przed przełączeniem (2026-12-25).
const primaryProvider = () => (geminiConfigured() ? 'gemini' : 'cloudflare');
const fallbackProvider = () => (geminiConfigured() && cloudflareConfigured()
  ? 'cloudflare' : (groqConfigured() ? 'groq' : null));
// Gdyby wybrany model był niedostępny dla klucza (404), próbujemy drugi
// aktualny model zamiast od razu spadać na offline OCR w APK.
const modelsFor = (type) => [...new Set([modelFor(type), GEMINI_MODEL, GEMINI_MODEL_STRONG])];
const MOCK = process.env.MOCK_AI === '1';
const CONSENT_VERSION = '2026-12-20';

// Strona wizytówka jest serwowana z tego samego procesu co API, żeby adres
// Rendera nie kończył się błędem 404. Lista jest zamknięta: serwer nigdy nie
// udostępnia plików spoza site/ ani ścieżek podanych przez użytkownika.
const STATIC_FILES = new Map([
  ['/', { file: 'index.html', type: 'text/html; charset=utf-8', cache: 'no-cache' }],
  ['/index.html', { file: 'index.html', type: 'text/html; charset=utf-8', cache: 'no-cache' }],
  ['/prywatnosc.html', { file: 'prywatnosc.html', type: 'text/html; charset=utf-8', cache: 'no-cache' }],
  ['/instrukcja-obslugi-apk.pdf', { file: 'instrukcja-obslugi-apk.pdf', type: 'application/pdf', cache: 'public, max-age=3600' }],
  ['/robots.txt', { file: 'robots.txt', type: 'text/plain; charset=utf-8', cache: 'public, max-age=3600' }],
  ['/assets/logo.png', { file: 'assets/logo.png', type: 'image/png', cache: 'public, max-age=86400' }],
  ['/assets/logo-jasne.png', { file: 'assets/logo-jasne.png', type: 'image/png', cache: 'public, max-age=86400' }],
  ['/assets/ikona.png', { file: 'assets/ikona.png', type: 'image/png', cache: 'public, max-age=86400' }],
  ['/favicon.ico', { file: 'assets/ikona.png', type: 'image/png', cache: 'public, max-age=86400' }],
  ['/assets/auto-plachta.jpg', { file: 'assets/auto-plachta.jpg', type: 'image/jpeg', cache: 'public, max-age=86400' }],
  ['/assets/ekran-start.jpg', { file: 'assets/ekran-start.jpg', type: 'image/jpeg', cache: 'public, max-age=86400' }],
  ['/assets/ekran-warsztat.jpg', { file: 'assets/ekran-warsztat.jpg', type: 'image/jpeg', cache: 'public, max-age=86400' }],
  ['/assets/ikona-start.jpg', { file: 'assets/ikona-start.jpg', type: 'image/jpeg', cache: 'public, max-age=86400' }],
  ['/assets/ikona-terminy.jpg', { file: 'assets/ikona-terminy.jpg', type: 'image/jpeg', cache: 'public, max-age=86400' }],
  ['/assets/ikona-agent.jpg', { file: 'assets/ikona-agent.jpg', type: 'image/jpeg', cache: 'public, max-age=86400' }],
  ['/assets/ikona-czesci.jpg', { file: 'assets/ikona-czesci.jpg', type: 'image/jpeg', cache: 'public, max-age=86400' }],
  ['/assets/ikona-warsztat.jpg', { file: 'assets/ikona-warsztat.jpg', type: 'image/jpeg', cache: 'public, max-age=86400' }],
  ['/assets/cennik-pakiety.jpg', { file: 'assets/cennik-pakiety.jpg', type: 'image/jpeg', cache: 'public, max-age=86400' }],
  ['/assets/android-auto-w-planach.webp', { file: 'assets/android-auto-w-planach.webp', type: 'image/webp', cache: 'public, max-age=86400' }],
]);
const staticCache = new Map();

async function loadStaticFile(entry) {
  if (!staticCache.has(entry.file)) {
    const url = new URL(`../site/${entry.file}`, import.meta.url);
    staticCache.set(entry.file, await readFile(url));
  }
  return staticCache.get(entry.file);
}

// Limity per instalacja i per IP (skrót), osobno dla tanich odczytów
// i kosztownych wywołań AI (Michał 2026-12-25: wspólny limit 30/h na
// WSZYSTKIE endpointy odcinał aplikację po intensywnym użytkowaniu —
// katalogowe zużycie, ceny, instrukcje i asystent AI przestawały się
// pobierać z błędem 401). Odczyty (baza wiedzy, ceny paliw, instrukcje,
// status autora) mają wysoki limit, AI (skan, diagnoza, części, VIN)
// niższy, zapisy pośredni. Przekroczenie limitu to 429, nie 401.
const BUCKET_LIMITS = {
  read: {
    install: Number(process.env.INSTALL_READ_RATE_LIMIT_PER_HOUR || 600),
    ip: Number(process.env.READ_RATE_LIMIT_PER_HOUR || 1200),
  },
  ai: {
    install: Number(process.env.INSTALL_AI_RATE_LIMIT_PER_HOUR || 120),
    ip: Number(process.env.AI_RATE_LIMIT_PER_HOUR || RATE_LIMIT * 4),
  },
  write: {
    install: Number(process.env.INSTALL_WRITE_RATE_LIMIT_PER_HOUR || 120),
    ip: Number(process.env.WRITE_RATE_LIMIT_PER_HOUR || RATE_LIMIT * 4),
  },
  // Publiczny formularz kontaktowy strony: niski limit per IP,
  // osobny od aplikacji, żeby spam z formularza nie odcinał APK.
  contact: {
    install: 5,
    ip: Number(process.env.CONTACT_RATE_LIMIT_PER_HOUR || 5),
  },
};
// Licznik limitów tylko w RAM: klucz = kubełek + skrót IP/instalacji.
const hits = new Map();
function overLimit(map, key, limit) {
  const now = Date.now();
  const list = (map.get(key) || []).filter((t) => now - t < 3600_000);
  list.push(now);
  map.set(key, list);
  if (map.size > 10000) map.clear();
  return list.length > limit;
}
function rateLimited(req, bucket = 'ai') {
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  const key = `${bucket}:` + crypto.createHash('sha256').update(ip + (process.env.RATE_SALT || '')).digest('hex').slice(0, 16);
  return overLimit(hits, key, BUCKET_LIMITS[bucket].ip);
}

// Odczyt bez tokenu użytkownika (5.0, jak prototyp): APK wysyła anonimowy
// identyfikator instalacji; serwer limituje per instalacja i per IP (skrót),
// wymaga zgody i nie przechowuje zdjęć. APP_TOKEN nadal działa dla starych
// wersji. Produkcja: docelowo Play Integrity zamiast samego identyfikatora.
const installHits = new Map();
// 'ok' | 'unauthorized' (zły identyfikator) | 'rate_limited' (limit kubełka)
function installAuthorized(req, bucket = 'ai') {
  const id = String(req.headers['x-pilnujauto-install'] || '');
  if (!/^[A-Za-z0-9-]{16,80}$/.test(id)) return 'unauthorized';
  const key = `${bucket}:` + crypto.createHash('sha256').update(id).digest('hex').slice(0, 16);
  return overLimit(installHits, key, BUCKET_LIMITS[bucket].install)
    ? 'rate_limited'
    : 'ok';
}
function scanAuthorized(req, bucket = 'ai') {
  if (!APP_TOKEN) return 'ok';
  if (req.headers.authorization === `Bearer ${APP_TOKEN}`) return 'ok';
  return installAuthorized(req, bucket);
}
// Strażnik endpointu: null = wolno, inaczej {status, error} do odesłania.
function authError(req, bucket = 'ai') {
  const auth = scanAuthorized(req, bucket);
  if (auth === 'unauthorized') return { status: 401, error: 'unauthorized' };
  if (auth === 'rate_limited' || rateLimited(req, bucket))
    return { status: 429, error: 'rate_limited' };
  return null;
}

// Skrót instalacji do deduplikacji/kolejki AI (jedno zapytanie w toku
// na użytkownika i funkcję) — bez zapisywania identyfikatora.
function installKey(req, task) {
  const id = String(req.headers['x-pilnujauto-install'] || '');
  if (!id) return '';
  return task + ':' + crypto.createHash('sha256').update(id).digest('hex').slice(0, 16);
}

// APK działa w WebView z origin file:// (Origin: null), więc fetch
// z nagłówkiem Authorization wywołuje preflight OPTIONS. Bez CORS
// przeglądarka blokowała każdy skan i APK cicho spadał na offline OCR.
// Autoryzacja jest tokenem Bearer (bez cookies), więc ACAO * jest tu
// bezpieczne — token nadal jest wymagany do każdego skanu.
const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-PilnujAuto-Install, X-PilnujAuto-App, X-PilnujAuto-Ai-Test',
  'Access-Control-Max-Age': '86400',
};

function send(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'none'",
    ...CORS_HEADERS,
  });
  res.end(body);
}

// Komunikat błędu dostawcy AI bez klucza i bez treści zdjęcia — do
// diagnostyki w APK (np. „model … is no longer available to new users”).
// Na wszelki wypadek wycinamy też cokolwiek wyglądającego na token/klucz,
// gdyby dostawca odbił go w komunikacie błędu.
function cleanAiDetail(value) {
  const msg = String(value || '')
    .replace(/Bearer\s+\S+/gi, 'Bearer …')
    .replace(/\b(?:sk|AIza)[A-Za-z0-9_\-]{8,}\b/g, '…');
  return msg.replace(/[^\p{L}\p{N} .,:;()/_+\-]/gu, '').slice(0, 200) || undefined;
}
async function aiErrorDetail(r) {
  try {
    const data = await r.json();
    return cleanAiDetail(data?.error?.message || data?.errors?.[0]?.message || data?.message || '');
  } catch { return undefined; }
}

// Model czasem owija JSON w ```json ... ```, dopisuje wstęp/zakończenie
// albo (modele rozumujące, np. Qwen) dokleja blok <think>…</think> mimo
// prośby o sam JSON. Wyciągamy kompletne, zbilansowane obiekty {...}
// (z poszanowaniem stringów i escape'ów, więc klamry w treści notes nie
// psują cięcia) i wybieramy ten z największą liczbą pól — wstępny
// przykład formatu w prozie nie może wygrać z właściwą odpowiedzią.
// Obiektu uciętego (brak domknięcia) NIE domykamy sami: to byłoby
// zgadywanie danych, zamiast tego wywołujący ponawia zapytanie.
function balancedObjectEnd(s, start) {
  let depth = 0;
  let inString = false;
  for (let i = start; i < s.length; i += 1) {
    const ch = s[i];
    if (inString) {
      if (ch === '\\') i += 1;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

// Jedyna dopuszczalna „naprawa” składni: przecinki wiszące przed } lub ]
// (częsty błąd modeli). Wartości nie ruszamy. String-aware, żeby nie
// zmieniać treści pól zawierających sekwencję ,} .
function stripTrailingCommas(s) {
  let out = '';
  let inString = false;
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (inString) {
      out += ch;
      if (ch === '\\') { out += s[i + 1] || ''; i += 1; }
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') { inString = true; out += ch; continue; }
    if (ch === ',') {
      let j = i + 1;
      while (j < s.length && /\s/.test(s[j])) j += 1;
      if (s[j] === '}' || s[j] === ']') continue;
    }
    out += ch;
  }
  return out;
}

function tryParseObject(candidate) {
  for (const variant of [candidate, stripTrailingCommas(candidate),
    stripTrailingCommas(candidate.replace(/[“”„]/g, '"'))]) {
    try {
      const parsed = JSON.parse(variant);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
      // Podwójnie zakodowany JSON: model zwraca string z obiektem w środku.
      if (typeof parsed === 'string' && parsed.includes('{')) return parseAiJson(parsed);
    } catch { /* kolejny wariant */ }
  }
  return null;
}

export function parseAiJson(text) {
  if (text && typeof text === 'object' && !Array.isArray(text)) return text;
  const cleaned = String(text || '')
    .replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, ' ')
    .replace(/```(?:json)?/gi, ' ')
    .trim();
  const whole = tryParseObject(cleaned);
  if (whole) return whole;
  const candidates = [];
  for (let i = 0; i < cleaned.length; i += 1) {
    if (cleaned[i] !== '{') continue;
    const end = balancedObjectEnd(cleaned, i);
    if (end < 0) continue;
    const parsed = tryParseObject(cleaned.slice(i, end + 1));
    if (parsed) {
      candidates.push({ parsed, length: end - i + 1 });
      i = end; // zagnieżdżone obiekty należą do tego kandydata
    }
  }
  if (candidates.length) {
    candidates.sort((a, b) =>
      (Object.keys(b.parsed).length - Object.keys(a.parsed).length) || (b.length - a.length));
    return candidates[0].parsed;
  }
  throw new Error('ai_bad_json');
}

async function callGeminiOnce(model, type, mimeType, imageBase64, context = '') {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 45_000);
  try {
    const r = await fetch(url, {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': GEMINI_API_KEY },
      body: JSON.stringify({
        contents: [{ parts: [
          { text: buildPrompt(type, context) },
          { inline_data: { mime_type: mimeType, data: imageBase64 } },
        ] }],
        // Bez temperature/topP/topK: modele Gemini 3.x je ignorują
        // (wycofane), a przyszłe generacje mają je odrzucać błędem 400.
        generationConfig: { responseMimeType: 'application/json',
          maxOutputTokens: aiTaskPolicy('scan').maxTokens },
      }),
    });
    if (!r.ok) {
      const err = new Error('ai_http_' + r.status);
      err.status = r.status;
      err.retryAfterSec = Number(r.headers?.get('retry-after')) || undefined;
      err.detail = await aiErrorDetail(r);
      throw err;
    }
    const data = await r.json();
    const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
    return { result: parseAiJson(text),
      usage: { tokensIn: data?.usageMetadata?.promptTokenCount,
        tokensOut: data?.usageMetadata?.candidatesTokenCount } };
  } finally {
    clearTimeout(timer);
  }
}

// Quota Gemini jest per model: 2026-12-25 mocny gemini-3.8-flash
// wyczerpał dzienny limit (429 „exceeded your current quota”), a lekki
// gemini-3.5-flash-lite działał dalej — kosztorys z opisu (mocny model)
// padał komunikatem o przeciążeniu, mimo że AI było dostępne. Przy
// 404/429/503 i złym JSON próbujemy więc drugi model Gemini, zanim
// zejdziemy na zapas Cloudflare (którego dzienna pula neuronów też
// bywa wyczerpana). Inne błędy (klucz, sieć) zwracamy od razu.
const geminiModelFallback = (e) =>
  [404, 429, 503].includes(e?.status) || e?.message === 'ai_bad_json';

async function callGemini(type, mimeType, imageBase64, context = '') {
  let firstError;
  for (const model of modelsFor(type)) {
    try {
      const { result, usage } = await callGeminiOnce(model, type, mimeType, imageBase64, context);
      return { result, model, usage };
    } catch (e) {
      if (!firstError) firstError = e;
      if (!geminiModelFallback(e)) throw e;
    }
  }
  throw firstError;
}

// Cloudflare Workers AI (REST /ai/run/{model}). Zdjęcie idzie jako data URI
// w treści wiadomości, tylko w pamięci tego zapytania — serwer niczego nie
// zapisuje, a Cloudflare deklaruje brak retencji danych inferencji.
async function cloudflareRequest(model, body, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(CLOUDFLARE_ACCOUNT_ID)}/ai/run/${model}`,
      {
        method: 'POST',
        signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${CLOUDFLARE_API_TOKEN}` },
        body: JSON.stringify(body),
      },
    );
    if (!r.ok) {
      const err = new Error('ai_http_' + r.status);
      err.status = r.status;
      err.detail = await aiErrorDetail(r);
      throw err;
    }
    const data = await r.json().catch(() => null);
    if (data?.success === false) {
      const err = new Error('ai_http_' + (data?.errors?.[0]?.code || 'cf'));
      err.detail = cleanAiDetail(data?.errors?.[0]?.message || '');
      throw err;
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

// Pierwsze użycie modelu Llama na koncie Cloudflare wymaga zgody na
// licencję Meta: Cloudflare odrzuca zapytanie błędem o „agree”/licencji,
// dopóki konto nie wyśle promptu „agree” do tego modelu. Michał wyraźnie
// zgodził się na licencję Meta 2026-12-21, więc przy takim błędzie serwer
// raz wysyła „agree” na jego koncie i ponawia właściwe zapytanie — bez
// tego każdy skan zapasowy padał na limicie. Inne błędy
// (limit neuronów, zły token, sieć) nie wysyłają „agree”. Format zgody
// wg dokumentacji Cloudflare Workers AI: {"prompt":"agree"} — format
// messages model wizyjny odrzuca błędem 403 Model Agreement.
const isLicenseError = (e) => /agree|licen[cs]e/i.test(`${e?.message || ''} ${e?.detail || ''}`);
async function cloudflareWithAgree(model, run) {
  try {
    return await run();
  } catch (e) {
    if (!isLicenseError(e)) throw e;
    await cloudflareRequest(model, { prompt: 'agree' }, 20_000);
    return run();
  }
}

// Format odpowiedzi Workers AI zależy od modelu: Llama zwraca
// result.response (string), Qwen format OpenAI-compat
// result.choices[0].message.content (string albo tablica części),
// a rozumowanie osobno w message.reasoning_content. Pusty content przy
// niepustym reasoning_content znaczy zwykle ucięte myślenie — wtedy
// parseAiJson rzuca ai_bad_json i zapytanie jest ponawiane, zamiast
// wyciągać dane z roboczego toku rozumowania modelu.
function cloudflareResponseText(data) {
  const result = data?.result ?? data ?? {};
  if (result.response && typeof result.response === 'object') return result.response;
  if (typeof result.response === 'string' && result.response.trim()) return result.response;
  const message = result.choices?.[0]?.message ?? data?.choices?.[0]?.message ?? {};
  const content = message.content;
  if (typeof content === 'string' && content.trim()) return content;
  if (Array.isArray(content)) {
    const joined = content.map((part) => part?.text || '').join('');
    if (joined.trim()) return joined;
  }
  if (typeof result.output_text === 'string' && result.output_text.trim()) return result.output_text;
  if (typeof result.text === 'string' && result.text.trim()) return result.text;
  return '';
}

export async function callCloudflare(type, mimeType, imageBase64, context = '', deps = {}) {
  if (context && typeof context === 'object') { deps = context; context = ''; }
  const sleep = deps.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const primaryModel = cloudflareModelFor(type);
  // Kolejność prób: model właściwy dla typu, przy 429/503 ponowienie
  // po backoffie na lżejszym modelu wizyjnym (tańsze neurony), a dla
  // typów mocnych najpierw lekka Llama 11B. Dopiero wyczerpanie prób
  // zwraca błąd — APK pokazuje wtedy prosty komunikat o przeciążeniu.
  const models = [...new Set([primaryModel, CLOUDFLARE_MODEL, CLOUDFLARE_MODEL_LIGHT]
    .map((m) => resolveCfModel(m, m)))];
  let firstError;
  for (let i = 0; i < models.length; i += 1) {
    const model = models[i];
    try {
      return await callCloudflareModel(model, type, mimeType, imageBase64, context);
    } catch (e) {
      if (!firstError) firstError = e;
      const status = e?.status || Number(String(e?.message || '').replace('ai_http_', '')) || 0;
      // 429/503 = limit/przeciążenie, 404/410 = model niedostępny albo
      // wycofany: w obu wypadkach próbujemy kolejny model. Inne błędy
      // (400, token, sieć) zwracamy od razu.
      if (![429, 503, 404, 410].includes(status)) throw e;
      if (i < models.length - 1) await sleep(2000 * (i + 1));
    }
  }
  // Wszystkie modele padły: pokazujemy pierwotną przyczynę (np. 429
  // limitu), nie błąd modelu zapasowego, który ją maskował (410 wycofanego modelu).
  throw firstError;
}

async function callCloudflareModel(model, type, mimeType, imageBase64, context = '') {
  const isQwen = /qwen/i.test(model);
  const attempt = async (strictJsonRetry) => {
    const prompt = buildPrompt(type, context) + (strictJsonRetry
      ? '\nPOPRZEDNIA ODPOWIEDŹ NIE BYŁA POPRAWNYM JSON. Zwróć WYŁĄCZNIE jeden kompletny obiekt JSON: bez <think>, bez markdown, bez komentarza przed i po. Zacznij od znaku { i skończ na znaku }. Nie zgaduj danych — pola nieczytelne nadal null i uncertain.'
      : '');
    const data = await cloudflareRequest(model, {
      messages: [{ role: 'user', content: [
        { type: 'text', text: prompt },
        { type: 'image_url', image_url: { url: `data:${mimeType};base64,${imageBase64}` } },
      ] }],
      temperature: 0,
      // Qwen 3.8 ma domyślnie reasoning xhigh: przy max_tokens 1500
      // myślenie zjadało cały limit i JSON wracał ucięty (ai_bad_json
      // przy skanie dowodu 2026-12-21). Do odczytu dokumentu wystarcza
      // low (none Qwen odrzuca błędem 400), a limit podnosimy, żeby
      // kompletny obiekt zmieścił się po rozumowaniu.
      ...(isQwen ? { reasoning_effort: 'low' } : {}),
      max_tokens: isQwen ? (strictJsonRetry ? 4000 : 3000) : (type === 'estimate' ? 1200 : 1500),
    }, 45_000);
    return { result: parseAiJson(cloudflareResponseText(data)), model,
      usage: { tokensIn: data?.result?.usage?.prompt_tokens ?? data?.usage?.prompt_tokens,
        tokensOut: data?.result?.usage?.completion_tokens ?? data?.usage?.completion_tokens } };
  };
  return cloudflareWithAgree(model, async () => {
    try {
      return await attempt(false);
    } catch (e) {
      // Tylko zły format odpowiedzi uzasadnia ponowienie na Cloudflare;
      // limit/token/sieć obsługuje zapas w callAi.
      if (e?.message !== 'ai_bad_json') throw e;
      return attempt(true);
    }
  });
}

// Groq API zgodne z OpenAI: POST /openai/v1/chat/completions, Bearer
// GROQ_API_KEY. Zdjęcie/prompt tylko w pamięci tego zapytania.
async function groqRequest(model, messages, timeoutMs, maxTokens) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST', signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${GROQ_API_KEY}` },
      body: JSON.stringify({ model, messages, temperature: 0,
        max_completion_tokens: maxTokens,
        response_format: { type: 'json_object' } }),
    });
    if (!r.ok) {
      const err = new Error('ai_http_' + r.status);
      err.status = r.status;
      err.retryAfterSec = Number(r.headers?.get('retry-after')) || undefined;
      err.detail = await aiErrorDetail(r);
      throw err;
    }
    const data = await r.json().catch(() => null);
    const text = data?.choices?.[0]?.message?.content || '';
    return { result: parseAiJson(text),
      usage: { tokensIn: data?.usage?.prompt_tokens,
        tokensOut: data?.usage?.completion_tokens } };
  } finally { clearTimeout(timer); }
}

// DeepSeek przez darmową trasę Vaaya (API zgodne z OpenAI):
// POST {DEEPSEEK_BASE_URL}/chat/completions, Bearer klucz z Rendera.
// Bez response_format — darmowa trasa może go nie przyjmować;
// prompt i tak żąda wyłącznie JSON, a parseAiJson czyści odpowiedź.
export async function callDeepSeekText(prompt, timeoutMs = 45_000, maxTokens = 2000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(`${DEEPSEEK_BASE_URL}/chat/completions`, {
      method: 'POST', signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${DEEPSEEK_API_KEY}` },
      body: JSON.stringify({ model: DEEPSEEK_MODEL,
        messages: [{ role: 'user', content: prompt }],
        temperature: 0, max_tokens: maxTokens }),
    });
    if (!r.ok) {
      const err = new Error('ai_http_' + r.status);
      err.status = r.status;
      err.detail = await aiErrorDetail(r);
      throw err;
    }
    const data = await r.json().catch(() => null);
    const content = data?.choices?.[0]?.message?.content;
    const text = Array.isArray(content)
      ? content.map((part) => part?.text || '').join('')
      : String(content || '');
    return { result: parseAiJson(text), model: DEEPSEEK_MODEL, provider: 'deepseek',
      usage: { tokensIn: data?.usage?.prompt_tokens,
        tokensOut: data?.usage?.completion_tokens } };
  } finally { clearTimeout(timer); }
}

export async function callGroq(type, mimeType, imageBase64, context = '') {
  const attempt = (strict) => groqRequest(GROQ_MODEL_VISION, [{ role: 'user', content: [
    { type: 'text', text: buildPrompt(type, context) + (strict
      ? '\nPOPRZEDNIA ODPOWIEDŹ NIE BYŁA POPRAWNYM JSON. Zwróć WYŁĄCZNIE jeden kompletny obiekt JSON, bez markdown i komentarza. Nie zgaduj danych — pola nieczytelne null i uncertain.'
      : '') },
    { type: 'image_url', image_url: { url: `data:${mimeType};base64,${imageBase64}` } },
  ] }], 45_000, 3000);
  try {
    const { result, usage } = await attempt(false);
    return { result, model: GROQ_MODEL_VISION, usage };
  } catch (e) {
    if (e?.message !== 'ai_bad_json') throw e;
    const { result, usage } = await attempt(true);
    return { result, model: GROQ_MODEL_VISION, usage };
  }
}

// Główny odczyt: Gemini (decyzja Michała 2026-12-25). Cloudflare jako
// zapas przy dowolnym błędzie Gemini (limit 429, 503, zły JSON,
// timeout, zły klucz). PDF czyta tylko Gemini — modele wizyjne
// Cloudflare nie przyjmują PDF, więc dla PDF zapasu nie ma. Bez klucza
// Gemini głównym zostaje Cloudflare, jak przed przełączeniem; bez
// Cloudflare działa samo Gemini.
export async function callAi(type, mimeType, imageBase64, context = '', deps = {}) {
  if (context && typeof context === 'object') { deps = context; context = ''; }
  // Deduplikacja identycznego skanu w toku (podwójne kliknięcie) —
  // bez cache po zakończeniu: serwer nie przechowuje dokumentów.
  const dedupeKey = 'scan:' + aiCacheKey(type,
    crypto.createHash('sha256').update(imageBase64).digest('hex') + context);
  const run = () => withAiQueue(
    () => callAiInner(type, mimeType, imageBase64, context, deps), { task: 'scan' });
  return withUserSlot(deps.userKey || '', () =>
    deps.callGemini || deps.callCloudflare || deps.callGroq
      ? run() : dedupeInFlight(dedupeKey, run));
}

async function callAiInner(type, mimeType, imageBase64, context = '', deps = {}) {
  if (context && typeof context === 'object') { deps = context; context = ''; }
  const useCloudflare = deps.cloudflareConfigured ?? cloudflareConfigured();
  const geminiReady = deps.geminiConfigured ?? geminiConfigured();
  const useGroq = deps.groqConfigured ?? groqConfigured();
  const runners = {
    gemini: deps.callGemini || callGemini,
    cloudflare: deps.callCloudflare || callCloudflare,
    groq: deps.callGroq || callGroq,
  };
  const order = [];
  if (geminiReady) order.push('gemini');
  if (useCloudflare && mimeType !== 'application/pdf') order.push('cloudflare');
  if (useGroq && mimeType !== 'application/pdf') order.push('groq');
  if (!order.length) order.push('gemini'); // brak konfiguracji: błąd jak dotąd
  let primaryError = null;
  for (const provider of order) {
    const startedAt = Date.now();
    try {
      const { result, model, usage } = await runners[provider](type, mimeType, imageBase64, context);
      recordAiUsage({ task: `scan:${type}`, provider, model, result: 'ok',
        tokensIn: usage?.tokensIn ?? estimateTokens(buildPrompt(type, context)),
        tokensOut: usage?.tokensOut ?? estimateTokens(JSON.stringify(result)),
        tokensEstimated: !(usage?.tokensIn || usage?.tokensOut),
        ms: Date.now() - startedAt });
      if (!primaryError) return { result, model, provider };
      return { result, model, provider, fallbackFrom: order[0],
        fallbackError: primaryError.code,
        [`${order[0]}Error`]: primaryError.code,
        [`${order[0]}Detail`]: primaryError.detail };
    } catch (e) {
      const code = String(e?.message || 'ai_error');
      recordAiUsage({ task: `scan:${type}`, provider, result: code,
        ms: Date.now() - startedAt });
      const detail = cleanAiDetail(e?.detail);
      // Błąd każdego dostawcy logujemy (kod + komunikat, bez kluczy
      // i bez zdjęcia) — inaczej w logach Rendera widać tylko błąd
      // zapasu i nie da się diagnozować głównego AI.
      console.error(JSON.stringify({ t: new Date().toISOString(), path: '/v1/scan', type,
        provider, [`${provider}Error`]: code, [`${provider}Detail`]: detail }));
      if (!primaryError) primaryError = { code, detail, error: e };
      if (provider !== order[order.length - 1]) continue;
      // Wszystkie AI padły: APK ma pokazać kod głównego dostawcy, nie
      // zapasu (błąd zapasu maskował prawdziwą przyczynę). Kody idą
      // osobno jako geminiError/cloudflareError/groqError.
      const err = primaryError.error;
      err[`${order[0]}Error`] = primaryError.code;
      err[`${order[0]}Detail`] = primaryError.detail;
      err[`${provider}Error`] = code;
      err[`${provider}Detail`] = detail;
      throw err;
    }
  }
  throw primaryError.error;
}

// Głęboki test klucza Gemini bez zdjęcia i bez danych klienta: samo
// „klucz ustawiony” nie znaczy, że działa (billing, quota, model).

// Dekodowanie VIN tekstowym AI (przygotowane 2026-12-24, do wdrożenia
// po decyzji Michała): ta sama ścieżka co prototyp — marka, model, rok
// i warianty silnika dla aut europejskich, których NHTSA nie zna.
// VIN tylko w RAM tego zapytania, nie logujemy go ani nie przechowujemy.
const VIN_WMI_MAKES = {
  WVW: 'Volkswagen', WV1: 'Volkswagen', WV2: 'Volkswagen', WVG: 'Volkswagen',
  WAU: 'Audi', WA1: 'Audi', TMB: 'Škoda', TMP: 'Škoda', VSS: 'Seat', VSX: 'Seat',
  VF1: 'Renault', VF3: 'Peugeot', VF7: 'Citroën', VF6: 'Renault', VF8: 'Renault',
  VR7: 'Peugeot', VR3: 'Peugeot', W0L: 'Opel', W0V: 'Opel', WOL: 'Opel',
  ZFA: 'Fiat', ZAR: 'Alfa Romeo', ZLA: 'Lancia', WBA: 'BMW', WBS: 'BMW',
  WDB: 'Mercedes-Benz', WDD: 'Mercedes-Benz', WDC: 'Mercedes-Benz', YV1: 'Volvo',
  WF0: 'Ford', WF1: 'Ford', SB1: 'Toyota', JTD: 'Toyota', JHM: 'Honda',
  JN1: 'Nissan', SJN: 'Nissan', KMH: 'Hyundai', KNA: 'Kia', U5Y: 'Kia',
  TMA: 'Hyundai', WP0: 'Porsche', SAJ: 'Jaguar', SAL: 'Land Rover',
  UU1: 'Dacia', VNE: 'Dacia', KL1: 'Chevrolet',
};
// Modele o jednoznacznej marce: AI potrafiło zwrócić Opel Leon
// (zgłoszenie Michała 2026-12-26) — model innej marki odrzucamy
// deterministycznie, razem z wariantami silnika dla tego modelu.
const VIN_MODEL_MAKES = {
  leon: ['Seat', 'Cupra'], ibiza: ['Seat'], arona: ['Seat'], ateca: ['Seat', 'Cupra'],
  tarraco: ['Seat'], toledo: ['Seat'], exeo: ['Seat'], alhambra: ['Seat'],
  mii: ['Seat'], formentor: ['Cupra'], born: ['Cupra'], tavascan: ['Cupra'],
  terramar: ['Cupra'], golf: ['Volkswagen'], polo: ['Volkswagen'],
  passat: ['Volkswagen'], tiguan: ['Volkswagen'], touran: ['Volkswagen'],
  sharan: ['Volkswagen'], arteon: ['Volkswagen'], jetta: ['Volkswagen'],
  caddy: ['Volkswagen'], transporter: ['Volkswagen'],
  fabia: ['Škoda'], octavia: ['Škoda'], superb: ['Škoda'], kodiaq: ['Škoda'],
  karoq: ['Škoda'], scala: ['Škoda'], kamiq: ['Škoda'], enyaq: ['Škoda'],
  rapid: ['Škoda'], yeti: ['Škoda'], citigo: ['Škoda'],
  a1: ['Audi'], a3: ['Audi'], a4: ['Audi'], a5: ['Audi'], a6: ['Audi'],
  a8: ['Audi'], q2: ['Audi'], q3: ['Audi'], q5: ['Audi'], q7: ['Audi'], tt: ['Audi'],
  vectra: ['Opel'], astra: ['Opel'], corsa: ['Opel'], insignia: ['Opel'],
  zafira: ['Opel'], mokka: ['Opel'], meriva: ['Opel'], antara: ['Opel'],
  adam: ['Opel'], karl: ['Opel'], crossland: ['Opel'], grandland: ['Opel'],
  combo: ['Opel'], vivaro: ['Opel'], movano: ['Opel'], agila: ['Opel'],
  signum: ['Opel'], omega: ['Opel'], tigra: ['Opel'], frontera: ['Opel'],
  freemont: ['Fiat'], panda: ['Fiat'], punto: ['Fiat'], tipo: ['Fiat'],
  doblo: ['Fiat'], ducato: ['Fiat'], '500': ['Fiat'],
  clio: ['Renault'], captur: ['Renault'], megane: ['Renault'],
  kadjar: ['Renault'], arkana: ['Renault'], austral: ['Renault'],
  espace: ['Renault'], koleos: ['Renault'], scenic: ['Renault'],
  corolla: ['Toyota'], yaris: ['Toyota'], avensis: ['Toyota'],
  auris: ['Toyota'], rav4: ['Toyota'], camry: ['Toyota'],
  focus: ['Ford'], fiesta: ['Ford'], mondeo: ['Ford'], kuga: ['Ford'],
  '308': ['Peugeot'], '208': ['Peugeot'], '508': ['Peugeot'],
  c3: ['Citroën'], c4: ['Citroën'], c5: ['Citroën'],
  duster: ['Dacia'], sandero: ['Dacia'], logan: ['Dacia'],
  civic: ['Honda'], accord: ['Honda'], qashqai: ['Nissan'],
  i30: ['Hyundai'], tucson: ['Hyundai'], ceed: ['Kia'], sportage: ['Kia'],
};
const VIN_VAG_MAKES = new Set(['Volkswagen', 'Audi', 'Škoda', 'Seat', 'Cupra']);
function vinNormMake(v) {
  const t = String(v ?? '').trim().toLowerCase();
  if (t === 'skoda') return 'Škoda';
  if (t === 'citroen') return 'Citroën';
  if (t === 'seat') return 'Seat';
  return String(v ?? '').trim();
}
const VIN_OPEL_MODEL_CODES = {
  AHL: 'Astra', AHM: 'Zafira', JBF: 'Vectra', MAF: 'Agila', SCL: 'Corsa',
  SDL: 'Corsa', TGF: 'Astra', TGM: 'Zafira', VBF: 'Omega', XCE: 'Meriva',
  XCF: 'Combo', XCR: 'Tigra', ZCF: 'Vectra', SBL: 'Corsa',
};
const VIN_OPEL_NEWER_CODES = {
  F: 'Agila', G: 'Insignia', J: 'Mokka', L: 'Antara', M: 'Movano',
  R: 'Astra', S: 'Meriva', V: 'Combo', W: 'Cascada',
};
export function vinOpelModel(vin) {
  const clean = String(vin ?? '').trim().toUpperCase();
  if (!/^(W0L|W0V|WOL)/.test(clean) || clean.length !== 17) return null;
  return clean[3] === '0'
    ? VIN_OPEL_MODEL_CODES[clean.slice(4, 7)] || null
    : VIN_OPEL_NEWER_CODES[clean[3]] || null;
}
// Deterministyczne dekodowanie struktury VIN (bez AI): marka z WMI,
// model z kodu typu (Opel/VAG/Renault), rok z 10. znaku. Rozpoznanie
// auta NIE moze zalezec od AI — gdy AI padnie (limit/timeout), serwer
// wczesniej zwracal 502 i APK pokazywala tylko marke i rok, bez modelu
// (zgloszenie Michala 2026-12-26 16:54: Opel 2006, brak modelu).
const VIN_VAG_MODEL_CODES = {
  Seat: { '6J': 'Ibiza', '6F': 'Ibiza', KJ: 'Ibiza/Arona', KL: 'Leon',
    '1P': 'Leon', KH: 'Ateca', KN: 'Tarraco', '7N': 'Alhambra',
    AA: 'Mii', '5F': 'Leon', NH: 'Toledo', KG: 'Toledo', '3R': 'Exeo' },
  Cupra: { KM: 'Formentor', KL: 'Leon', KH: 'Ateca', K1: 'Born',
    KR: 'Tavascan', '57': 'Terramar' },
  'Škoda': { PJ: 'Fabia', NJ: 'Fabia', '5J': 'Fabia', '6Y': 'Fabia',
    NX: 'Octavia', '5E': 'Octavia', NE: 'Octavia', '1Z': 'Octavia',
    '1U': 'Octavia', NS: 'Kodiaq', PS: 'Kodiaq', NU: 'Karoq',
    NW: 'Scala/Kamiq', NN: 'Scala', NY: 'Enyaq/Elroq',
    '3V': 'Superb', '3T': 'Superb', '3U': 'Superb', NZ: 'Superb',
    NH: 'Rapid', NG: 'Rapid', '5L': 'Yeti', AA: 'Citigo' },
  Volkswagen: { CD: 'Golf', AU: 'Golf', '5K': 'Golf', '1K': 'Golf',
    '1J': 'Golf', AW: 'Polo', '6R': 'Polo', '6C': 'Polo', '9N': 'Polo',
    '3G': 'Passat', '3C': 'Passat', '3B': 'Passat', AD: 'Tiguan',
    '5N': 'Tiguan', A1: 'T-Roc', C1: 'T-Cross', AA: 'Up!',
    '2K': 'Caddy', SK: 'Caddy', SB: 'Caddy', '7H': 'Transporter',
    '7E': 'Transporter', '7J': 'Transporter', E1: 'ID.3', E2: 'ID.4',
    BU: 'Jetta', '5M': 'Golf Plus', '1T': 'Touran', '5T': 'Touran',
    '7N': 'Sharan', '3H': 'Arteon', '3D': 'Phaeton' },
  Audi: { GY: 'A3', '8V': 'A3', '8P': 'A3', '8W': 'A4', '8K': 'A4',
    '4K': 'A6', '4G': 'A6', F3: 'Q3', '8U': 'Q3', FY: 'Q5',
    '8R': 'Q5', '4M': 'Q7', '4L': 'Q7', GA: 'Q2', F2: 'A1',
    '8X': 'A1', '8S': 'TT', '8J': 'TT', '4N': 'A8', '4H': 'A8',
    F5: 'A5', '8T': 'A5' },
};
const VIN_RENAULT_MODEL_CODES = {
  RJA: 'Clio', RJB: 'Captur', RJL: 'Arkana', RFB: 'Megane',
  RCB: 'Megane E-Tech', RFE: 'Kadjar', RHN: 'Austral',
  RFC: 'Espace', RZG: 'Koleos',
};
const VIN_YEAR_CODE_MAKES = new Set([
  'Volkswagen', 'Audi', 'Škoda', 'Seat', 'Cupra', 'Opel', 'Fiat', 'BMW',
  'Mercedes-Benz', 'Volvo', 'Toyota', 'Honda', 'Nissan', 'Hyundai',
  'Kia', 'Porsche', 'Jaguar', 'Land Rover', 'Alfa Romeo', 'Dacia',
]);
export function vinStructureDecode(vin) {
  const clean = String(vin ?? '').trim().toUpperCase();
  if (clean.length !== 17) return { make: null, model: null, year: null };
  let make = VIN_WMI_MAKES[clean.slice(0, 3)] || null;
  let model = null;
  const typeCode = clean.slice(6, 8);
  // KL/KH nosza i Seat, i Cupra — marke zmienia tylko kod wylacznie
  // Cupry (KM/K1/KR/57), inaczej Seat Leon robilby sie Cupra.
  if (make === 'Seat' && ['KM', 'K1', 'KR', '57'].includes(typeCode)) {
    make = 'Cupra';
    model = VIN_VAG_MODEL_CODES.Cupra[typeCode];
  } else if (make && VIN_VAG_MODEL_CODES[make]?.[typeCode]) {
    model = VIN_VAG_MODEL_CODES[make][typeCode];
    if (make === 'Seat' && typeCode === '5F')
      model = /[0-9]/.test(clean[10]) ? 'Ateca' : 'Leon';
  } else if (make === 'Renault') {
    model = VIN_RENAULT_MODEL_CODES[clean.slice(3, 6)] || null;
  } else if (make === 'Opel') {
    model = vinOpelModel(clean);
  }
  let year = null;
  if (make && VIN_YEAR_CODE_MAKES.has(make)) {
    const idx = 'ABCDEFGHJKLMNPRSTVWXY123456789'.indexOf(clean[9]);
    if (idx >= 0) {
      year = (/[A-Z]/.test(clean[6]) ? 2010 : 1980) + idx;
      if (year > new Date().getFullYear() + 1) year -= 30;
    }
  }
  return { make, model, year };
}
export function vinPrompt(vin, known = {}) {
  const wmiMake = VIN_WMI_MAKES[String(vin).slice(0, 3).toUpperCase()] || null;
  const knownMake = vinNormMake(known.make) || null;
  const knownModel = String(known.model ?? '').trim().slice(0, 60) || null;
  const opelModel = vinOpelModel(vin);
  return `Zdekoduj numer VIN europejskiego auta: ${vin}. ` +
    (wmiMake ? `Pierwsze 3 znaki VIN (WMI) oznaczają markę ${wmiMake} — marka jest pewna, nie zmieniaj jej. ` : '') +
    (opelModel && !knownModel
      ? `Znaki modelu w VIN Opla oznaczają model ${opelModel} — to jest pewne, zwróć dokładnie ten model. `
      : '') +
    (knownModel
      ? `Dane z dowodu rejestracyjnego (kod Aztec) są pewniejsze niż dekodowanie VIN: marka ${knownMake || wmiMake || 'nieznana'}, model ${knownModel}. ` +
        'NIE zmieniaj marki ani modelu — zwróć je dokładnie tak, a jedynie uzupełnij rok i warianty silnika tego modelu. '
      : 'Model musi należeć do tej marki (np. Leon to Seat/Cupra, nigdy Opel; Vectra to Opel). ' +
        'Jeśli modelu nie da się pewnie ustalić z VIN, daj model null zamiast zgadywać. ') +
    'Grupa VW (VW/Audi/Skoda/SEAT/Cupra): znaki 7-8 to kod typu/modelu ' +
    '(np. KM=Cupra Formentor, KN=SEAT Tarraco, KL=Leon, PJ=Fabia, NX=Octavia, CD=Golf), ' +
    'znak 10 to rok modelowy (T=2026, S=2025, R=2024). Renault: model w znakach 4-6, rok niekodowany. ' +
    'Warianty silnika muszą pasować do marki, modelu i rocznika; oznaczenia TSI/TDI/eTSI występują tylko w grupie VW, CDTI tylko w Oplu. ' +
    'Podaj tylko warianty, które na pewno występowały w tym modelu — niepewny wariant pomiń, lista ma być bez pomyłek. ' +
    'Zwróć WYŁĄCZNIE JSON: {"make":string|null,"model":string|null,"year":number|null,' +
    '"engineVariants":[{"engine":string,"fuel":string}],"uncertain":[string]}. ' +
    'Warianty silnika to lista możliwości tego modelu i rocznika do wyboru przez użytkownika. ' +
    'Nie zgaduj: czego VIN nie koduje, daj null i wpisz nazwę pola do uncertain.';
}
// Abort timeoutu fetch ma name=AbortError i komunikat „This operation
// was aborted” — bez normalizacji nie był rozpoznawany jako błąd do
// ponowienia i endpoint padał po pierwszej próbie (2026-12-24).
function normalizeAiError(e) {
  if (e?.name === 'AbortError' || /aborted/i.test(String(e?.message || ''))) {
    const err = new Error('ai_timeout'); err.cause = e; return err;
  }
  return e;
}
async function callAiTextOnce(prompt, strong = false, attempt = 0, opts = {}) {
  const timeoutMs = opts.timeoutMs ?? 45_000;
  const strict = attempt > 0
    ? '\nPOPRZEDNIA ODPOWIEDŹ NIE BYŁA POPRAWNYM JSON. Zwróć WYŁĄCZNIE jeden kompletny, poprawny obiekt JSON: bez markdown, bez <think>, bez komentarza przed i po. Zacznij od znaku { i skończ na znaku }. Wszystkie stringi w podwójnych cudzysłowach, bez przecinka po ostatnim elemencie.'
    : '\nZwróć WYŁĄCZNIE poprawny JSON, bez markdown i bez komentarza.';
  // Główne Gemini, zapas Cloudflare (2026-12-25); bez klucza Gemini
  // głównym zostaje Cloudflare. opts.provider wymusza dostawcę
  // (ścieżka zapasu w callAiText).
  const provider = opts.provider || primaryProvider();
  if (provider === 'deepseek') {
    return callDeepSeekText(prompt + strict, timeoutMs,
      (opts.maxTokens ?? (strong ? 3500 : 2000)) + attempt * (opts.maxTokensStep ?? 1000));
  }
  if (provider === 'groq') {
    const models = [...new Set(strong
      ? [GROQ_MODEL_STRONG, GROQ_MODEL]
      : [GROQ_MODEL, GROQ_MODEL_STRONG])];
    let firstError;
    for (const model of models) {
      try {
        const { result, usage } = await groqRequest(model,
          [{ role: 'user', content: prompt + strict }], timeoutMs,
          (opts.maxTokens ?? (strong ? 3000 : 1500)) + attempt * (opts.maxTokensStep ?? 1500));
        return { result, model, provider: 'groq', usage };
      } catch (e) {
        const err = normalizeAiError(e);
        if (!firstError) firstError = err;
        if (![404, 429, 503].includes(err?.status) && err?.message !== 'ai_bad_json') throw err;
      }
    }
    throw firstError;
  }
  if (provider === 'cloudflare') {
    const model = opts.cloudflareModel || (strong ? CLOUDFLARE_MODEL_STRONG : CLOUDFLARE_MODEL);
    const isQwen = /qwen/i.test(model);
    const data = await cloudflareWithAgree(model, () => cloudflareRequest(model, {
      messages: [{ role: 'user', content: prompt + strict }],
      temperature: 0,
      ...(isQwen ? { reasoning_effort: 'low' } : {}),
      // Kolejne próby dostają większy limit: ucięty JSON (myślenie Qwen
      // zjadło limit) był przyczyną ai_bad_json w /v1/parts 2026-12-24.
      max_tokens: (opts.maxTokens ?? (strong ? 3000 : 1500)) + attempt * (opts.maxTokensStep ?? 1500),
    }, timeoutMs)).catch((e) => { throw normalizeAiError(e); });
    return { result: parseAiJson(cloudflareResponseText(data)), model, provider: 'cloudflare',
      usage: { tokensIn: data?.result?.usage?.prompt_tokens ?? data?.usage?.prompt_tokens,
        tokensOut: data?.result?.usage?.completion_tokens ?? data?.usage?.completion_tokens } };
  }
  // Mocny model najpierw (kosztorys, części), przy wyczerpanej quocie
  // mocnego (429 per model, 2026-12-25) lekki — i odwrotnie dla
  // ścieżek lekkich. Dopiero padnięcie obu modeli idzie na Cloudflare.
  const models = [...new Set(strong
    ? [GEMINI_MODEL_STRONG, GEMINI_MODEL]
    : [GEMINI_MODEL, GEMINI_MODEL_STRONG])];
  let firstError;
  for (const model of models) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST', signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': GEMINI_API_KEY },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt + strict }] }],
          generationConfig: { responseMimeType: 'application/json',
            maxOutputTokens: (opts.maxTokens ?? (strong ? 3000 : 1500)) +
              attempt * (opts.maxTokensStep ?? 1000) },
        }),
      });
      if (!r.ok) {
        const e = new Error('ai_http_' + r.status);
        e.status = r.status;
        e.retryAfterSec = Number(r.headers?.get('retry-after')) || undefined;
        e.detail = await aiErrorDetail(r);
        throw e;
      }
      const data = await r.json();
      const text = data?.candidates?.[0]?.content?.parts?.map((x) => x.text || '').join('') || '';
      return { result: parseAiJson(text), model, provider: 'gemini',
        usage: { tokensIn: data?.usageMetadata?.promptTokenCount,
          tokensOut: data?.usageMetadata?.candidatesTokenCount } };
    } catch (e) {
      const err = normalizeAiError(e);
      if (!firstError) firstError = err;
      if (!geminiModelFallback(err)) throw err;
    } finally { clearTimeout(timer); }
  }
  throw firstError;
}

// Tekstowe AI z ponowieniami: model czasem zwraca zły/ucięty JSON
// (ai_bad_json) — /v1/parts padał wtedy 502 zamiast ponowić, a APK
// spadała do lokalnego zgadywania (zgłoszenie Michała 2026-12-24).
// Do 3 prób z ostrzejszym promptem na głównym Gemini; po wyczerpaniu
// prób albo przy limicie/błędzie klucza zapasowy Cloudflare. Bez
// klucza Gemini głównym jest Cloudflare, jak przed przełączeniem
// (2026-12-25). deps tylko do testów.
export async function callAiText(prompt, strong = false, deps = {}) {
  const opts = deps.opts || {};
  const task = opts.task || 'text';
  const policy = aiTaskPolicy(task);
  const effectiveStrong = opts.strong ?? strong;
  const effectiveOpts = { ...opts, task,
    maxTokens: opts.maxTokens ?? policy.maxTokens };
  const testDeps = Boolean(deps.callOnce || deps.callGeminiText ||
    deps.callCloudflareText || deps.callGroqText || deps.callDeepSeekText);
  const cacheable = policy.cacheable && !opts.noCache && !testDeps;
  const key = aiCacheKey(task, prompt, effectiveStrong);
  if (cacheable) {
    const hit = aiCacheGet(key);
    if (hit) {
      recordAiUsage({ task, provider: 'cache', model: hit.model || '',
        result: 'ok', cacheHit: true });
      return { ...hit, cached: true };
    }
  }
  const run = async () => {
    const out = await withAiQueue(
      () => callAiTextInner(prompt, effectiveStrong,
        { ...deps, opts: effectiveOpts }), { task });
    if (cacheable) aiCacheSet(key, out);
    return out;
  };
  return withUserSlot(opts.userKey || '', () =>
    testDeps || task === 'vin' ? run() : dedupeInFlight(key, run));
}

async function callAiTextInner(prompt, strong = false, deps = {}) {
  const opts = deps.opts || {};
  let attempts = deps.attempts ?? opts.attempts ?? 3;
  let waitedForMinuteLimit = false;
  // Budżet czasu całego zapytania: pojedynczy timeout może być dłuższy
  // (rozmowa 60 s), ale suma prób nie może wisieć w nieskończoność —
  // APK ma własny timeout i ponowienie, użytkownik nie może czekać minut.
  const deadline = opts.deadlineMs ? Date.now() + opts.deadlineMs : null;
  const geminiReady = deps.geminiConfigured ?? geminiConfigured();
  const useCloudflare = deps.cloudflareConfigured ?? cloudflareConfigured();
  const useGroq = deps.groqConfigured ?? groqConfigured();
  const useDeepSeek = deps.deepseekConfigured ?? deepseekConfigured();
  // deps.callOnce (testy): jedna ścieżka bez zapasu, jak dotąd.
  const configured = { gemini: geminiReady, cloudflare: useCloudflare, groq: useGroq, deepseek: useDeepSeek };
  const order = deps.callOnce ? [null]
    : (opts.providerOrder
      ? opts.providerOrder.filter((provider) => configured[provider])
      : [...(geminiReady ? ['gemini'] : []), ...(useCloudflare ? ['cloudflare'] : []),
        ...(useGroq ? ['groq'] : [])]);
  if (!order.length) order.push('gemini'); // brak konfiguracji: błąd jak dotąd
  const onceFor = (provider) => (provider === 'gemini' && deps.callGeminiText)
    || (provider === 'cloudflare' && deps.callCloudflareText)
    || (provider === 'groq' && deps.callGroqText)
    || (provider === 'deepseek' && deps.callDeepSeekText)
    || deps.callOnce || callAiTextOnce;
  let primaryError = null;
  for (const provider of order) {
    const once = onceFor(provider);
    let lastError;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const remaining = deadline ? deadline - Date.now() : null;
      if (remaining !== null && remaining < 5_000 && lastError) break;
      const startedAt = Date.now();
      try {
        const out = await once(prompt, strong, attempt, {
          ...opts,
          ...(provider ? { provider } : {}),
          timeoutMs: remaining !== null
            ? Math.min(opts.timeoutMs ?? 45_000, Math.max(5_000, remaining))
            : opts.timeoutMs,
        });
        recordAiUsage({ task: opts.task || 'text',
          provider: out.provider || provider || 'unknown', model: out.model || '',
          result: 'ok',
          tokensIn: out.usage?.tokensIn ?? estimateTokens(prompt),
          tokensOut: out.usage?.tokensOut ?? estimateTokens(JSON.stringify(out.result)),
          tokensEstimated: !(out.usage?.tokensIn || out.usage?.tokensOut),
          ms: Date.now() - startedAt });
        if (!primaryError) return out;
        return { ...out, fallbackFrom: order[0], fallbackError: primaryError.code,
          [`${order[0]}Error`]: primaryError.code };
      } catch (e) {
        lastError = normalizeAiError(e);
        recordAiUsage({ task: opts.task || 'text',
          provider: provider || 'unknown',
          result: String(lastError?.message || 'ai_error'),
          ms: Date.now() - startedAt });
        // Kolejka zamiast błędu przy limicie minutowym: gdy nie ma
        // już kolejnego dostawcy, czekamy raz (Retry-After, maks.
        // 15 s, w budżecie deadline) i ponawiamy tego samego —
        // zamiast od razu zwracać błąd. Limit dzienny obsługuje
        // przejście na kolejnego dostawcę w pętli order.
        if ((lastError?.status === 429 || lastError?.message === 'ai_http_429') &&
            provider === order[order.length - 1] && !waitedForMinuteLimit) {
          const waitMs = Math.min(15, Math.max(1,
            Number(lastError.retryAfterSec) || 5)) * 1000;
          const remainingMs = deadline ? deadline - Date.now() : waitMs + 5000;
          if (remainingMs > waitMs + 5000) {
            waitedForMinuteLimit = true;
            attempts += 1;
            await new Promise((r) => setTimeout(r, waitMs));
            continue;
          }
        }
        const retryable = lastError?.message === 'ai_bad_json' ||
          lastError?.message === 'ai_timeout' ||
          /^ai_http_5\d\d$/.test(String(lastError?.message || ''));
        // Limit 429, zły klucz i inne błędy bez ponowienia na tym
        // dostawcy idą od razu na zapas, zamiast zwracać błąd.
        if (!retryable) break;
      }
    }
    if (!primaryError) {
      primaryError = { code: String(lastError?.message || 'ai_error'), error: lastError };
    }
    if (provider !== order[order.length - 1]) continue;
    // Wszystkie AI padły: kod głównego dostawcy, kody osobno.
    const err = primaryError.error;
    err[`${order[0]}Error`] = primaryError.code;
    err[`${provider}Error`] = String(lastError?.message || 'ai_error');
    throw err;
  }
  throw primaryError.error;
}
export function validateVinResult(raw, vin = '', known = {}) {
  const clean = (v, max) => {
    const t = String(v ?? '').trim().slice(0, max);
    return t && !/^(null|unknown|brak)$/i.test(t) ? t : null;
  };
  const year = Number(raw?.year);
  const uncertain = Array.isArray(raw?.uncertain)
    ? raw.uncertain.map((x) => String(x).slice(0, 40)) : [];
  // Kod Aztec / dowód rejestracyjny jest pewniejszy niż serwer VIN
  // (Michał 2026-12-26): znana marka/model z dowodu wygrywają zawsze.
  const knownMake = vinNormMake(known.make) || null;
  const knownModel = clean(known.model, 60);
  const wmiMake = VIN_WMI_MAKES[String(vin).slice(0, 3).toUpperCase()] || null;
  let make = knownMake || wmiMake || vinNormMake(clean(raw?.make, 40)) || null;
  // Sam VIN Opla koduje model (ZCF = Vectra) — deterministyczny kod
  // wygrywa z AI, dowód/Aztec wygrywa ze wszystkim.
  const structure = vinStructureDecode(vin);
  let model = knownModel || structure.model || clean(raw?.model, 60);
  let variants = Array.isArray(raw?.engineVariants) ? raw.engineVariants.slice(0, 12)
    .map((v) => ({ engine: clean(v?.engine, 60), fuel: clean(v?.fuel, 30) }))
    .filter((v) => v.engine) : [];
  // Model znany jako model innej marki (Opel Leon) = zgadywanie AI:
  // odrzucamy model i warianty silnika policzone dla tego modelu.
  if (model && !knownModel && make) {
    const allowed = VIN_MODEL_MAKES[model.toLowerCase().split(/[\s/]/)[0]];
    if (allowed && !allowed.includes(make)) {
      model = null;
      variants = [];
      if (!uncertain.includes('model')) uncertain.push('model');
    }
  }
  // Oznaczenia silników jednoznacznej marki (TSI/TDI grupa VW,
  // CDTI Opel, dCi/TCe Renault...) — wariant z cudzym oznaczeniem
  // to silnik innego auta, odrzucamy (Michał 2026-12-26: wersje
  // silnika do wyboru tak jak teraz, tylko bez pomyłek).
  const designationMakes = [
    [/\b(e?TSI|TDI)\b/i, [...VIN_VAG_MAKES]],
    [/\bCDTI\b/i, ['Opel']],
    [/\b(dCi|TCe)\b/i, ['Renault', 'Dacia']],
    [/\b(HDi|BlueHDi|PureTech)\b/i, ['Peugeot', 'Citroën']],
    [/\bMultiJet\b/i, ['Fiat', 'Alfa Romeo', 'Lancia']],
    [/\bEcoBoost\b/i, ['Ford']],
    [/\bCRDi\b/i, ['Hyundai', 'Kia']],
  ];
  if (make)
    variants = variants.filter((v) => designationMakes.every(
      ([re, makes]) => !re.test(v.engine) || makes.includes(make)));
  if (!model) variants = knownModel ? variants : [];
  return {
    make,
    model,
    year: Number.isFinite(year) && year >= 1980 && year <= new Date().getFullYear() + 1 ? year : structure.year,
    engineVariants: variants,
    uncertain,
  };
}


// Asystent doboru części (APK 5.9, jak prototyp): interpretacja objawów
// serwerowym AI, bo lokalna lista regexów w APK przepisywała opis objawów
// jako nazwę części (zgłoszenie Michała 2026-12-24). VIN NIE trafia do AI —
// dopasowanie po VIN zostaje lokalnie w APK. Nic nie przechowujemy.
const SYMPTOM_WORDS = /drgani|wibracj|stukot|stuka|stuki|cichnie|piszcz|hucz|szarp|wibruj|grzechocz|trzeszcz|skrzypi|hałas|halas|nierównomiern|nierownomiern|praca silnika|\bobroty\b|\bobr\b|dymi|cieknie|wycieka|gaśnie|gasnie|nie odpala|nie kręci|nie kreci|przegrzewa|świeci się kontrolka|swieci sie kontrolka|szarpie|faluje|traci moc|brak mocy/i;
export function isSymptomPartName(name) {
  const t = String(name || '').trim();
  if (!t) return true;
  if (SYMPTOM_WORDS.test(t)) return true;
  // Nazwa części to 1-6 słów, nie zdanie z przecinkami.
  if (t.includes(',') || t.split(/\s+/).length > 6) return true;
  return false;
}
export function partsPrompt(input) {
  if (!input.knowledgeContext) input = { ...input, knowledgeContext: knowledgeContextFor(input) };
  const car = [input.make, input.model, input.year, input.engine,
    input.engineCode ? `kod silnika ${input.engineCode}` : '',
    input.fuel, input.gearbox].filter(Boolean).join(' ');
  return 'Jesteś doświadczonym mechanikiem samochodowym. Użytkownik opisuje objawy usterki albo nazwę części, ' +
    `a Ty dobierasz konkretną część do auta: ${car || 'auto nieznane'}. ` +
    `Wpis użytkownika: „${input.query}”. ` +
    'Zinterpretuj objawy jak mechanik: np. drgania na postoju i stukot cichnący po wciśnięciu sprzęgła w dieslu ' +
    'to koło dwumasowe; stuki na nierównościach to wahacz/łącznik stabilizatora; huczenie rosnące z prędkością ' +
    'to łożysko koła; strzelanie przy skręcie to przegub napędowy. ' +
    'Zwróć WYŁĄCZNIE JSON: {"partName":string|null,"interpretation":string,"whyThisPart":string,' +
    '"companionParts":[string],"fitWarnings":[string],"checkBeforeBuy":[string],"avoid":[string],' +
    '"question":string|null,"questionOptions":[string],"uncertain":boolean}. ' +
    'partName to KONKRETNA polska nazwa części katalogowej (np. „Koło dwumasowe”), NIGDY opis objawów ani zdanie. ' +
    'companionParts to elementy zwykle dokupywane razem przy tej wymianie (dla koła dwumasowego: zestaw sprzęgła, ' +
    'wysprzęglik, śruby koła zamachowego, uszczelniacz wału korbowego). fitWarnings: dopasowanie do tego auta ' +
    '(kod silnika, skrzynia, strona lewa/prawa, oś, warianty). checkBeforeBuy: checklista przed zakupem, ' +
    'w tym potwierdzenie dopasowania po VIN u sprzedawcy. avoid: czego unikać przy zakupie. ' +
    'question tylko gdy trzeba strony albo osi, z questionOptions. ' +
    'NIE podawaj numerów OEM ani katalogowych — nie zgadujesz ich. ' +
    'Objawy niejednoznaczne (np. nierównomierna praca silnika diesla przy 1000 obr — wtryskiwacze, EGR, ' +
    'przepływomierz, filtr paliwa albo koło dwumasowe) NIE zgaduj jednej części: ustaw uncertain:true, partName:null, ' +
    'w interpretation wymień prawdopodobne przyczyny, a w question zadaj jedno pytanie doprecyzowujące ' +
    '(np. czy tylko na zimnym, czy dymi/szarpie, czy świeci kontrolka) z 3-4 krótkimi opcjami w questionOptions. ' +
    'Jeśli objawów nie da się jednoznacznie przypisać do jednej części, ustaw uncertain:true, partName:null ' +
    'i zadaj w question jedno pytanie doprecyzowujące z opcjami — nie zgaduj części. ' +
    (input.knowledgeContext ? `${input.knowledgeContext} ` + KNOWLEDGE_RULE : '') +
    (assistantFullKnowledge(input) ? '' : FREE_KNOWLEDGE_RULE) +
    'Wszystkie teksty po polsku, zwracaj się do użytkownika na „Ty”, krótko i konkretnie. ' + AI_ANSWER_FORMAT_RULE +
    'Pytanie o konstrukcję nadwozia (np. czy tylne błotniki można odkręcić) to nie dobór części ani zgodność produktu: odpowiedz wprost regułą konstrukcji nadwozia, bez werdyktu produktu. ' + BODY_TERMINOLOGY_RULE +
    'Pytanie o zgodność konkretnego produktu: interpretation zaczyna się bezpośrednim werdyktem („Nie zalewaj tego oleju” albo „Ten produkt pasuje”), potem powód i wymagana specyfikacja; nie udawaj diagnozy ani zestawu, gdy użytkownik pyta tylko o zgodność.';
}
export function validatePartsResult(raw) {
  const clean = (v, max) => {
    const t = String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, max);
    return t && !/^(null|unknown|brak)$/i.test(t) ? t : null;
  };
  const list = (v, maxItems, maxLen) => (Array.isArray(v) ? v : [])
    .map((x) => clean(x, maxLen)).filter(Boolean).slice(0, maxItems);
  let partName = clean(raw?.partName, 80);
  // Twarda walidacja: objaw albo zdanie jako część = odrzucamy wynik
  // jako niepewny, zamiast budować z niego frazy sklepowe w APK.
  const rejected = partName !== null && isSymptomPartName(partName);
  if (rejected) partName = null;
  const uncertain = raw?.uncertain === true || partName === null;
  const companionParts = list(raw?.companionParts, 8, 80)
    .filter((x) => !isSymptomPartName(x))
    .map((x) => x.replace(/^(zestaw)\s+\1\s+/i, '$1 '))
    .filter((x, i, all) => all.indexOf(x) === i && x.toLowerCase() !== String(partName || '').toLowerCase());
  return {
    partName,
    interpretation: fixBodyTerminology(sanitizeAiAnswerText(clean(raw?.interpretation, 400) || '')),
    whyThisPart: fixBodyTerminology(sanitizeAiAnswerText(clean(raw?.whyThisPart, 400) || '')),
    companionParts: uncertain ? [] : companionParts,
    fitWarnings: list(raw?.fitWarnings, 6, 240),
    checkBeforeBuy: list(raw?.checkBeforeBuy, 8, 240),
    avoid: list(raw?.avoid, 6, 240),
    question: clean(raw?.question, 240) || (uncertain
      ? 'Doprecyzuj objawy: kiedy występują i co jeszcze się dzieje?'
      : null),
    questionOptions: (() => {
      const opts = list(raw?.questionOptions, 4, 40);
      return uncertain && opts.length === 0
        ? ['Tylko na zimnym silniku', 'Na ciepłym też', 'Dymi albo szarpie', 'Świeci kontrolka silnika']
        : opts;
    })(),
    uncertain,
  };
}


// Kosztorys EXPERT z opisu usterki (Michał 2026-12-25): panel
// kosztorysu działa nie tylko ze zdjęć, ale i z opisu — np. głośne
// koło dwumasowe ma dać kosztorys naprawy z wyceną części i
// robocizny. Opis i dane auta (bez VIN i tablicy) idą do tekstowego
// AI, wynik walidujemy tą samą walidacją co kosztorys ze zdjęć
// (validateResult 'estimate': widełki węższe niż 2×, pewność z
// powodem). Nic nie przechowujemy, opisu nie logujemy.
export function sanitizeEstimateTextInput(payload) {
  const clean = (v, max) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, max);
  const year = Number(payload?.year);
  const mileage = Number(payload?.mileageKm);
  return {
    description: String(payload?.description ?? '').trim().slice(0, 2000),
    make: clean(payload?.make, 40),
    model: clean(payload?.model, 60),
    year: Number.isFinite(year) && year >= 1950 && year <= 2100 ? Math.round(year) : '',
    engine: clean(payload?.engine, 80),
    engineCode: clean(payload?.engineCode, 30),
    fuel: clean(payload?.fuel, 30),
    gearbox: clean(payload?.gearbox, 40),
    mileageKm: Number.isFinite(mileage) && mileage > 0 && mileage <= 3000000
      ? Math.round(mileage) : '',
    photoCount: Math.min(4, Math.max(0, Math.round(Number(payload?.photoCount) || 0))),
    proUnlocked: payload?.proUnlocked === true,
    expertUnlocked: payload?.expertUnlocked === true,
  };
}
export function estimateTextPrompt(input) {
  if (!input.knowledgeContext) input = { ...input, knowledgeContext: knowledgeContextFor(input) };
  const car = [input.make, input.model, input.year, input.engine,
    input.engineCode ? `kod silnika ${input.engineCode}` : '',
    input.fuel, input.gearbox ? `skrzynia ${input.gearbox}` : '',
    input.mileageKm ? `przebieg ${input.mileageKm} km` : '']
    .filter(Boolean).join(' ');
  return 'Jesteś doświadczonym mechanikiem i kosztorysantem niezależnego warsztatu w Polsce. ' +
    `Ułóż orientacyjny kosztorys naprawy auta: ${car || 'auto nieznane'} ` +
    'wyłącznie na podstawie opisu usterki użytkownika' +
    (input.photoCount > 0
      ? ' (zdjęcia uszkodzeń są wyceniane osobno — nie dubluj pozycji widocznych tylko na zdjęciach, licz naprawę z opisu)'
      : '') +
    `. Opis usterki: „${input.description}”. ` +
    'Zinterpretuj objawy jak mechanik: np. głośne koło dwumasowe / stukot na postoju cichnący po wciśnięciu sprzęgła w dieslu ' +
    'to wymiana koła dwumasowego wraz z zestawem sprzęgła, wysprzęglikiem, śrubami koła zamachowego i uszczelniaczem wału korbowego; ' +
    'stuki na nierównościach to wahacz/łącznik stabilizatora; huczenie rosnące z prędkością to łożysko koła. ' +
    'Dopasuj części i czasy do tego konkretnego auta i silnika (kod silnika rozstrzyga wariant — inny silnik to inne części i ceny). ' +
    'Zwróć WYŁĄCZNIE JSON: {"operations":[{"part":string,"side":string,"action":"wymiana"|"naprawa"|"lakierowanie",' +
    '"name":string,"hours":number,"partsPln":number,"paintPln":number,"totalLowPln":number,"totalHighPln":number,' +
    '"confidence":"wysoka"|"srednia"|"niska","confidenceReason":string}],"summary":string,"uncertain":[string],"notes":[string]}. ' +
    'Każda pozycja to wytypowana część albo operacja: part = nazwa elementu po polsku, side = lewa/prawa z perspektywy kierowcy ' +
    '(przy niepewności puste), name = krótka nazwa pozycji. Elementy dokupywane razem przy tej naprawie (np. przy kole dwumasowym ' +
    'zestaw sprzęgła, wysprzęglik, śruby, uszczelniacz) wypisz jako osobne pozycje z ceną części i hours 0, żeby robocizny nie liczyć dwa razy; ' +
    'cały czas robocizny wpisz przy głównej operacji. ' +
    'Ceny: hours = czas robocizny w roboczogodzinach, partsPln = orientacyjna cena części netto w zł (0 przy samej robociźnie), ' +
    'paintPln = koszt lakierowania netto w zł (0, gdy elementu się nie lakieruje — przy usterkach mechanicznych zawsze 0). ' +
    'Ceny typowe dla niezależnego warsztatu w Polsce, części zamienniki dobrej jakości, bez danych Audatex i bez numerów części/OEM — numerów nigdy nie wymyślaj. ' +
    'Widełki i pewność przy każdej pozycji: totalLowPln i totalHighPln = przedział ceny całej pozycji netto w zł ' +
    '(część + robocizna przy stawce 150 zł/rbh + lakierowanie), góra przedziału mniej niż 2× dół, suma pozycji wewnątrz przedziału. ' +
    'confidence: wysoka (usterka jednoznaczna z opisu), srednia, niska (objawy niejednoznaczne albo możliwa przyczyna ukryta). ' +
    'confidenceReason = krótki powód po polsku, np. „objawy typowe dla koła dwumasowego” albo ' +
    '„przyczyna niepewna — do potwierdzenia na oględzinach”. ' +
    BODY_TERMINOLOGY_RULE + AI_ANSWER_FORMAT_RULE + 'W kosztorysie część „nadkole” oznacza wyłącznie wewnętrzną osłonę (bez lakierowania), a „błotnik” element zewnętrzny z podziałem przód/tył i lewa/prawa strona; cen i robocizny błotnika i nadkola nie mieszaj w jednej pozycji. ' +
    'Objawy niejednoznaczne: licz najbardziej prawdopodobną naprawę, ale confidence niska i w summary wymień inne możliwe przyczyny ' +
    'oraz co warsztat ma sprawdzić przed wymianą części. Ukrytych uszkodzeń nie zgaduj jako pewnych. ' +
    'Gdy opis jest pusty, niezrozumiały albo nie dotyczy naprawy auta, operations = [] i summary prosi o doprecyzowanie objawów. ' +
    'summary: 1-2 zdania po polsku, co liczysz i że kosztorys jest orientacyjny, ostateczna cena po oględzinach. ' +
    (input.knowledgeContext ? `${input.knowledgeContext} ` + KNOWLEDGE_RULE : '') +
    'Pisz poprawną polszczyzną, zwracaj się do użytkownika na „Ty”.';
}
export async function handleEstimateText(input, deps = {}) {
  input.knowledgeContext = deps.mock ? knowledgeContextFor(input) : await knowledgeContextForAsync(input);
  const runAiText = deps.callAiText || callAiText;
  const { result: raw, model, provider } = deps.mock
    ? { result: mockResultFor('estimate-text'), model: 'mock', provider: 'mock' }
    : await runAiText(estimateTextPrompt(input), true,
        { opts: { task: 'estimate-text', userKey: deps.userKey || '' } });
  return { result: validateResult('estimate', raw), model, provider };
}

// Rozmowa bota DIAGNOZA AI (APK 5.11): bot odpowiada na DOWOLNE
// dodatkowe pytania użytkownika w kontekście auta, zdjęć, oceny i
// historii rozmowy. Wcześniej każda odpowiedź użytkownika ponownie
// uruchamiała ocenę usterki, a lokalna reguła szkody zwracała tę samą
// formułkę o mStłuczce — także na prośbę o kosztorys (zgłoszenie
// Michała 2026-12-24). VIN NIE trafia do AI. Nic nie przechowujemy.
const DIAGNOSIS_CHAT_ACTIONS = new Set(['none', 'kosztorys', 'warsztat', 'czesci', 'zdjecia']);
const foldPlText = (v) => String(v ?? '').toLowerCase()
  .replace(/ą/g, 'a').replace(/ć/g, 'c').replace(/ę/g, 'e').replace(/ł/g, 'l')
  .replace(/ń/g, 'n').replace(/ó/g, 'o').replace(/ś/g, 's')
  .replace(/ź/g, 'z').replace(/ż/g, 'z');
export function diagnosisChatIntent(text) {
  const q = foldPlText(text);
  if (/kosztorys|wycen/.test(q)) return 'kosztorys';
  if (/ile.*(koszt|zapla)|koszt.*napraw|cena napraw/.test(q)) return 'koszt';
  if (/czy moge.*(jechac|jezdzic)|mozna.*jechac|nadaje sie do jazdy/.test(q)) return 'jazda';
  if (/co.*(powiedziec|mowic).*warszta|jak.*rozmawiac.*warszta/.test(q)) return 'warsztat-tekst';
  if (/umow.*warszta|warszta|mechanik|blacharz|lakiernik/.test(q)) return 'warsztat';
  if (/kup.*czesci|czesci|zamow.*czesc/.test(q)) return 'czesci';
  if (/zdjec|foto/.test(q)) return 'zdjecia';
  if (/mstluczk|oswiadczen|sprawc|policj/.test(q)) return 'szkoda-formalnosci';
  if (/ubezpiecz|polisa|odszkodowan|ac\b|oc\b/.test(q)) return 'ubezpieczenie';
  return 'pytanie';
}

// Połączenie asystentów AI z bazą wiedzy o aucie (Michał
// 2026-12-27 00:50): każdy czat panelu, DIAGNOZA AI, asystent
// części i kosztorys dostają wpis bazy wiedzy dla tego auta.
// Dokładny kod silnika ma pierwszeństwo i dane innego silnika
// nigdy nie wchodzą do promptu (Z19DT ≠ Z19DTH); bez kodu silnika
// tylko wpis bez kodu albo dokładny model. Brak wpisu = pusty
// kontekst i asystent mówi wprost, że danych nie ma, nie zgaduje.
// Asystenci AI tylko w PRO (Michał 2026-12-27 01:11 pełna wiedza
// tylko PRO, 01:17 informacja o podstawowych danych w darmowej,
// 01:18 „A moze w ogole zrobic aystentow tylko w wersji pro?”).
// PRO = baza wiedzy o modelu i silniku, dane auta zapisane
// w aplikacji, fragmenty instrukcji i historia rozmowy. Darmowa
// wersja ma tylko podstawowe dane i podstawę panelu, bez
// asystenta — inaczej darmowy asystent zastępowałby płatne
// instrukcje PRO. Flaga proUnlocked przychodzi
// z aplikacji (tryb autora dziś, subskrypcja Play Billing docelowo),
// tak jak expertUnlocked; serwer na jej podstawie obcina kontekst.
export function assistantFullKnowledge(input) {
  return input?.proUnlocked === true || input?.expertUnlocked === true;
}
const FREE_KNOWLEDGE_RULE =
  'Asystenci w wersji darmowej mają tylko podstawowe dane: odpowiadaj tylko ogólnie i krótko, bez dokładnych liczb dla tego silnika (norma i lepkość oleju, interwały, pojemności, momenty dokręcania, ciśnienia) ' +
  'i bez instrukcji krok po kroku pod konkretny model. Dokładne dane pod konkretny silnik, bazę wiedzy PilnujAuto, dane auta zapisane w aplikacji i fragmenty instrukcji obsługi ma asystent w PilnujAuto PRO — ' +
  'powiedz to wprost i skieruj użytkownika do darmowej instrukcji obsługi zapisanej przy aucie albo do PRO. Nie zgaduj liczb. ';
export function knowledgeContextFor(input) {
  if (!assistantFullKnowledge(input)) return '';
  if (!input?.make || !input?.model) return '';
  const car = { make: input.make, model: input.model,
    year: Number(input.year) || null, engineCode: input.engineCode || '' };
  const entry = car.engineCode
    ? knowledgeBase.findExactEngine(car)
    : knowledgeBase.find(car);
  return formatKnowledgeContext(entry);
}
/**
 * Dopisuje do bazy wiedzy same anonimowe fakty z dopasowanego
 * wariantu AutoKarmy (Michał 2027-01-02): typ silnika, rodzaj
 * skrzyni, moc, interwały, płyny. Bez VIN, rejestracji, polisy,
 * dokumentów i danych właściciela — wpis buduje biała lista pól
 * autokarmaKnowledgeEntry + normalizeEntry. Ten sam wariant nie
 * dopisuje się w kółko: gdy wpis z tego źródła już jest, pomijamy.
 */
export function contributeAutokarmaFacts(car, result) {
  try {
    const entry = autokarmaKnowledgeEntry(car, result);
    if (!entry) return null;
    const existing = knowledgeBase.find({
      make: entry.make, model: entry.model, year: entry.year,
      engineCode: entry.engineCode, gearbox: entry.gearbox,
    });
    if (existing && existing.sourceUrl === entry.sourceUrl &&
        existing.gearbox === entry.gearbox) return existing;
    return knowledgeBase.contribute(entry);
  } catch { return null; }
}

export async function knowledgeContextForAsync(input) {
  const base = knowledgeContextFor(input);
  if (!assistantFullKnowledge(input) || !input?.make || !input?.model)
    return base;
  try {
    const result = await fetchAutokarma(input);
    contributeAutokarmaFacts(input, result);
    const ak = formatAutokarmaContext(result);
    // Krótki kontekst: tylko potrzebny fragment bazy wiedzy
    // i AutoKarma, nie całość przy każdym pytaniu.
    return capKnowledgeContext([base, ak].filter(Boolean).join(' '));
  } catch { return capKnowledgeContext(base); }
}
const BODY_RULE = 'Konstrukcja nadwozia: przednie błotniki zwykle przykręcane, tylne zwykle zintegrowane z nadwoziem i spawane; wymiana tylnego to wycięcie i wspawanie reperaturki rantu albo poszycia boku. Bez źródła dla konkretnego modelu nie twierdź demontowalności tylnego błotnika. Opel Vectra C kombi i Fiat Freemont: przednie przykręcane, tylne zintegrowane (Freemont zgrzewane/klejone). Wyjątek ze źródłem: Saturn S-Series 1997–2002 (SC1/SC2, SL/SL1/SL2, SW2 do 2001) ma przykręcane tylne błotniki — polimerowe poszycie na stalowej ramie przestrzennej, panel można odkręcić bez cięcia i spawania (źródło: go-parts.com). Wyjątek dotyczy tylko tego modelu i roczników, nie innych aut. ';
const KNOWLEDGE_RULE = BODY_RULE +
  'Korzystaj z bazy wiedzy PilnujAuto o tym aucie, jeśli jest podana: liczby z bazy (olej, interwały, płyny, ciśnienie) podawaj wprost i powołuj się na bazę wiedzy; ' +
  'danych spoza bazy i danych panelu nie zgaduj. ';

export const AI_ANSWER_FORMAT_RULE =
  'Format odpowiedzi dostosowany do okna aplikacji PilnujAuto: pierwsza linia to krótki, bezpośredni werdykt albo odpowiedź na pytanie użytkownika (np. „Nie zalewaj tego oleju”, „Ten produkt pasuje”, „Możesz jechać do warsztatu”), potem powód w 1-2 zdaniach, potem następny krok. ' +
  'Tłumaczenie o VIN, instrukcji obsługi, bazie wiedzy i źródłach może być na końcu, krótko — aplikacja pokaże je drobną czcionką w szarej ramce pod wyraźną odpowiedzią. ' +
  'Nigdy nie zaczynaj od „Asystent AI rozumie”, nie pisz ściany tekstu, nie podawaj w tekście numeru VIN, tablicy rejestracyjnej ani telefonu. Pisz personalnie, prosto, poprawną polszczyzną, na „Ty”. ';
export function sanitizeAiAnswerText(text) {
  return String(text ?? '')
    .replace(/^\s*Asystent AI rozumie:\s*/i, '')
    .replace(/\b[A-HJ-NPR-Z0-9]{17}\b/g, '')
    .replace(/\b(?:\+48[\s-]?)?(?:\d{3}[\s-]){2}\d{3}\b/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

export const BODY_TERMINOLOGY_RULE = 'Terminologia nadwozia: błotnik to zewnętrzny element karoserii nad kołem (przedni albo tylny, lewy albo prawy) i to jego rant koroduje; nadkole to wewnętrzna, zazwyczaj plastikowa osłona pod błotnikiem i nie jest punktem kontroli korozji. Korozję przy kołach zawsze przypisuj rantowi błotnika i nie zgaduj strony ani osi. Konstrukcja nadwozia: przednie błotniki zwykle przykręcane, tylne zwykle zintegrowane z nadwoziem i spawane; bez źródła dla konkretnego modelu nie twierdź demontowalności tylnego błotnika. Opel Vectra C kombi i Fiat Freemont: przednie przykręcane, tylne zintegrowane (Freemont zgrzewane/klejone). Wyjątek ze źródłem: Saturn S-Series 1997–2002 (SC1/SC2, SL/SL1/SL2, SW2 do 2001) ma przykręcane tylne błotniki — polimerowe poszycie na stalowej ramie przestrzennej, panel można odkręcić bez cięcia i spawania (źródło: go-parts.com). Wyjątek dotyczy tylko tego modelu i roczników, nie innych aut. ';
export function fixBodyTerminology(text) {
  return String(text ?? '')
    .replace(/korozj\w*\s+(?:rant\w*\s+)?nadkol\w*/gi, 'korozja rantu błotnika')
    .replace(/skorodowan\w*\s+nadkol\w*/gi, 'skorodowany rant błotnika')
    .replace(/rdz\w*\s+na\s+nadkol\w*/gi, 'rdza na rancie błotnika')
    .replace(/rant\w*\s+nadkol\w*/gi, 'rant błotnika')
    .replace(/nadkol\w*\s+bez\s+mocnej\s+korozji/gi, 'ranty błotników bez mocnej korozji')
    .replace(/[^.!?]*(?:tyln\w*\s+błotnik\w*[^.!?]*(?:demontowaln\w*|odkręc\w*|bez cięcia|śrub\w*|klips\w*|zdjąć|zdejm\w*|przykręcan\w*)|(?:demontowaln\w*|śrub\w*|klips\w*)[^.!?]*tyln\w*\s+błotnik\w*)[^.!?]*[.!?]/gi,
      (m) => /Saturn S-Series 1997/i.test(m) ? m : 'Tylne błotniki są zintegrowane z nadwoziem i spawane albo zgrzewane, więc nie odkręca się ich na śrubach ani klipsach; wymiana oznacza wycięcie i wspawanie reperaturki rantu błotnika albo poszycia boku.');
}

/** Pytanie o konstrukcję nadwozia to nie dobór części (Michał
 * 2026-12-27 18:56, Freemont): deterministyczna odpowiedź dla
 * wszystkich aut, bez AI i bez werdyktu produktu. */
export function isBodyConstructionQuestion(query) {
  const f = foldPlText(query);
  return /blotnik/.test(f) &&
    /(odkrec|demont|zdjac|zdejm|przykrecon|przykreca|srub|klips|spawan|zgrzew|ciec|wycin|bez ciecia|zintegrowan)/.test(f);
}
export function bodyConstructionAnswer(query) {
  const f = foldPlText(query);
  if (/tyln/.test(f))
    return 'Zwykle nie. W większości aut tylne błotniki są zintegrowane z nadwoziem i spawane albo zgrzewane, więc wymiana oznacza wycięcie i wspawanie reperaturki rantu błotnika albo poszycia boku. Niektóre auta mają demontowalne tylne błotniki, ale to wyjątek tylko ze źródłem dla dokładnego modelu — bez takiego źródła sprawdź dokumentację nadwozia tego modelu i nie zakładaj śrub ani klipsów. Przykład wyjątku ze źródłem: Saturn S-Series 1997–2002 ma przykręcane tylne błotniki z polimerowego poszycia na stalowej ramie przestrzennej (go-parts.com) — tylko ten model i roczniki. Przykręcane są zwykle błotniki przednie.';
  if (/przedn/.test(f))
    return 'Przednie błotniki są zwykle przykręcane i demontowalne. Tylne błotniki są zintegrowane z nadwoziem i spawane, więc ich wymiana oznacza wycięcie i wspawanie reperaturki albo poszycia boku.';
  return 'Przednie błotniki są zwykle przykręcane i demontowalne, a tylne są zintegrowane z nadwoziem i spawane. Wymiana tylnego błotnika oznacza wycięcie i wspawanie reperaturki rantu błotnika albo poszycia boku, nie odkręcenie.';
}

export function sanitizeDiagnosisChatInput(payload) {
  const cleanIn = (v, max) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, max);
  const historyLimit = cleanIn(payload?.panel, 40) === 'sprzedaz' ? 1600 : 600;
  const history = (Array.isArray(payload?.history) ? payload.history : [])
    .slice(-16)
    .map((t) => ({
      role: t?.role === 'assistant' ? 'assistant' : 'user',
      text: cleanIn(t?.text, historyLimit),
    }))
    .filter((t) => t.text);
  const a = payload?.assessment ?? {};
  return {
    history,
    category: cleanIn(payload?.category, 60),
    // Asystent AI PRO w panelu (Michał 2026-12-25): panel i jego
    // zadanie trafiają do promptu, żeby AI odpowiadała w kontekście
    // panelu (Terminy, Koszty podróży, Warsztat, Szkoda…).
    panel: cleanIn(payload?.panel, 40),
    panelLabel: cleanIn(payload?.panelLabel, 80),
    panelTask: cleanIn(payload?.panelTask, 800),
    // Dane panelu z telefonu (Michał 2026-12-25: asystent Historii
    // pojazdu ma analizować CAŁY zapisany raport — liczbę rejestracji,
    // zmiany właścicieli, odczyty licznika — a nie twierdzić, że ich
    // nie ma, bo wcześniej dostawał tylko nazwę panelu). Bez VIN
    // i tablicy: aplikacja ich tu nie wkłada, a serwer wycina ciągi
    // wyglądające na VIN, gdyby trafiły do kontekstu.
    // Kontekst zachowuje podziały linii (fragmenty instrukcji,
    // raport historii): sklejanie białych znaków robiło z niego
    // jeden ciąg i asystent odpowiadał ścianą tekstu (zrzuty
    // Michała 2026-12-27 00:11 po naciśnięciu instrukcji).
    panelContext: String(payload?.panelContext ?? '')
      .replace(/\r\n?/g, '\n')
      .split('\n').map((line) => line.replace(/[ \t]+/g, ' ').trim()).join('\n')
      .replace(/\n{3,}/g, '\n\n').trim().slice(0, 12000)
      .replace(/\b[A-HJ-NPR-Z0-9]{17}\b/g, '[VIN]'),
    symptom: cleanIn(payload?.symptom, 600),
    make: cleanIn(payload?.make, 40), model: cleanIn(payload?.model, 60),
    year: Number.isFinite(Number(payload?.year)) && payload?.year ? Number(payload.year) : '',
    engine: cleanIn(payload?.engine, 60), engineCode: cleanIn(payload?.engineCode, 30),
    fuel: cleanIn(payload?.fuel, 30),
    photoCount: Math.max(0, Math.min(6, Math.floor(Number(payload?.photoCount) || 0))),
    expertUnlocked: payload?.expertUnlocked === true,
    proUnlocked: payload?.proUnlocked === true || payload?.expertUnlocked === true,
    assessment: {
      summary: cleanIn(a.summary, 600), likelyCause: cleanIn(a.likelyCause, 400),
      urgency: cleanIn(a.urgency, 40), canDrive: cleanIn(a.canDrive, 40),
    },
  };
}
function diagnosisKosztorysReply(input, repeated) {
  const photos = input.photoCount > 0
    ? `Masz już dodane ${input.photoCount}/6 zdjęć uszkodzeń — przeniosę je do kosztorysu razem z opisem usterki, nie dodawaj ich od nowa. `
    : 'Opis usterki z tej diagnozy skopiuje się sam do panelu kosztorysu, zdjęcia też przeniosę. ';
  if (input.expertUnlocked) {
    return (repeated ? 'Tak, kosztorys zrobisz od razu tutaj. ' : 'Jasne, przechodzimy do kosztorysu. ') +
      photos + 'Dotknij przycisk „Stwórz kosztorys z tej diagnozy” poniżej, a opis usterki skopiuje się sam do panelu kosztorysu i aplikacja ułoży operacje, czasy, części i robociznę w kosztorys z PDF.';
  }
  return (repeated ? 'Kosztorys nadal jest w pakiecie PRO + EXPERT. ' : 'Kosztorys naprawy robi moduł EXPERT. ') +
    photos + 'Jest dostępny w pakiecie PRO + EXPERT za 19,99 zł/mies. w trybie PROFESJONALNYM — dotknij przycisk poniżej, żeby zobaczyć pakiet.';
}
export function fallbackDiagnosisChatReply(input) {
  const lastUser = [...input.history].reverse().find((t) => t.role === 'user')?.text || '';
  const intent = diagnosisChatIntent(lastUser);
  const prevBot = [...input.history].reverse().find((t) => t.role === 'assistant')?.text || '';
  const askedBefore = input.history.filter((t) => t.role === 'user' &&
    diagnosisChatIntent(t.text) === intent).length > 1;
  let reply; let action = 'none';
  if (intent === 'kosztorys') { reply = diagnosisKosztorysReply(input, askedBefore); action = 'kosztorys'; }
  else if (intent === 'koszt') {
    reply = 'Dokładnej kwoty nie zgadnę bez zakresu naprawy — zależy od uszkodzonych elementów, cen części, lakierowania i stawki roboczogodziny. ' +
      (input.expertUnlocked
        ? 'Policzysz ją od razu w kosztorysie EXPERT z opisu usterki albo zdjęć, a warsztat potwierdzi po oględzinach.'
        : 'Kosztorys EXPERT w pakiecie PRO + EXPERT (19,99 zł/mies.) policzy ją z opisu usterki albo zdjęć; warsztat potwierdzi kwotę po oględzinach.');
    action = 'kosztorys';
  } else if (intent === 'jazda') {
    const cd = input.assessment.canDrive;
    reply = cd === 'nie' ? 'Nie jedź dalej tym autem — wezwij pomoc drogową albo warsztat.'
      : cd === 'ostroznie' ? 'Możesz jechać ostrożnie, prosto do warsztatu. Unikaj długich tras i obserwuj, czy objaw się nasila.'
      : cd === 'tak' ? 'Możesz jeździć, ale nie odkładaj sprawy — umów warsztat w najbliższych dniach.'
      : 'Na podstawie samej oceny nie mam pewności, czy auto nadaje się do jazdy — zachowaj ostrożność, a przy wątpliwościach co do hamulców, kierownicy, świateł albo wycieków nie jedź i wezwij pomoc.';
  } else if (intent === 'warsztat-tekst') {
    reply = 'W warsztacie powiedz wprost: co się stało, co jest uszkodzone i poproś o diagnostykę z wyceną przed naprawą. ' +
      (input.assessment.likelyCause ? `Z oceny: ${input.assessment.likelyCause} ` : '') +
      (input.photoCount > 0 ? `Pokaż też ${input.photoCount} zdjęć uszkodzeń z aplikacji. ` : '') +
      'Gotowy opis zgłoszenia masz pod oceną — wyślesz go przyciskiem umawiania warsztatu.';
    action = 'warsztat';
  } else if (intent === 'warsztat') {
    reply = 'Warsztat umówisz przyciskiem pod oceną — tytuł i czysty opis objawów wpiszą się same, bez cytowania naszej rozmowy. Sprawdź opis przed wysłaniem i wybierz przypomnienie o wizycie.';
    action = 'warsztat';
  } else if (intent === 'czesci') {
    reply = 'Części dobierze asystent części po danych Twojego auta i kodzie silnika — dotknij „Kup części” pod oceną. Numerów części nie zgadujemy; dopasowanie potwierdzisz po VIN u sprzedawcy.';
    action = 'czesci';
  } else if (intent === 'zdjecia') {
    reply = input.photoCount > 0
      ? `Masz już dodane ${input.photoCount}/6 zdjęć — nie musisz robić ich od nowa. Możesz dodać kolejne z aparatu albo galerii, jeśli chcesz pokazać inny element.`
      : 'Dodaj zdjęcia uszkodzeń przyciskiem aparatu albo z galerii (maksymalnie 6, z galerii kilka naraz), a ocenię je razem z opisem.';
    action = 'zdjecia';
  } else if (intent === 'szkoda-formalnosci') {
    reply = 'Przy kolizji z innym autem spisz oświadczenie sprawcy — najszybciej w mStłuczce w mObywatelu, jeśli oboje macie aplikację i zgadzacie się co do sprawcy; inaczej na papierze. Przy rannych dzwoń pod 112 i wzywaj policję.';
  } else if (intent === 'ubezpieczenie') {
    reply = 'Szkodę zgłoś z OC sprawcy albo własnego AC — dane polisy sprawdzisz w dziale Polisa OC/AC. Kosztorys EXPERT pomoże Ci zweryfikować, czy odszkodowanie ubezpieczyciela wystarczy na naprawę.';
    action = 'kosztorys';
  } else {
    reply = 'Tryb offline: pełne odpowiedzi na dodatkowe pytania wymagają połączenia z serwerem AI. ' +
      (input.assessment.summary ? `Z dotychczasowej oceny: ${input.assessment.summary} ` : '') +
      'Możesz też od razu umówić warsztat z gotowym opisem albo wykonać kosztorys z opisu usterki.';
  }
  if (reply.trim() === prevBot.trim()) {
    reply = `Dopowiem wprost: ${reply}`;
  }
  return { reply, action, question: null };
}
export function diagnosisChatPrompt(input) {
  if (!input.knowledgeContext) input = { ...input, knowledgeContext: knowledgeContextFor(input) };
  const car = [input.make, input.model, input.year, input.engine,
    input.engineCode ? `kod silnika ${input.engineCode}` : '', input.fuel]
    .filter(Boolean).join(' ');
  // Krótki prompt: długi (16 tur historii + pełna ocena) powodował
  // timeouty i ucięty JSON na żywo 2026-12-24. Wystarcza 8 ostatnich
  // tur; odpowiedź ograniczamy do 600 znaków.
  const history = input.history.slice(-8)
    .map((t) => `${t.role === 'user' ? 'Użytkownik' : 'Bot'}: ${t.text.slice(0, 300)}`).join('\n');
  if (input.panel) {
    // Panel ma własny prompt BEZ formułek diagnozy (kosztorys,
    // canDrive, zdjęcia uszkodzeń) — wcześniej przeciekały do
    // asystenta panelu i AI pisała o kosztorysie w panelu
    // instrukcji, łamaną polszczyzną (zrzut Michała 2026-12-26).
    const manualNote = input.panel === 'instrukcja-obslugi'
      ? 'W danych panelu masz fragmenty instrukcji obsługi zapisanej przy aucie z linka użytkownika — odpowiadaj NA ICH PODSTAWIE i powołaj się na instrukcję (np. „Według instrukcji obsługi…”). ' +
        'Na pytanie o poziom oleju odpowiedz w sekcjach: „Gdzie sprawdzić:”, „Jak sprawdzić krok po kroku:” (ponumerowane kroki, każdy w osobnej linii), „Właściwy olej:” (lepkość i norma z instrukcji) i na końcu „Źródło: instrukcja obsługi zapisana przy aucie”. ' +
        'Jeśli fragmentów instrukcji brakuje albo nie zawierają odpowiedzi, powiedz to wprost po polsku i nie zgaduj danych. '
      : '';
    const freePanel = !assistantFullKnowledge(input);
    return `Jesteś asystentem AI ${freePanel ? 'w wersji darmowej (wiedza ogólna, obcięta)' : 'PRO (pełna wiedza)'} w panelu „${input.panelLabel || input.panel}” aplikacji PilnujAuto. ` +
      `Zadanie w tym panelu: ${input.panelTask || 'pomóż właścicielowi auta w zakresie tego panelu.'} ` +
      'Odpowiadaj wyłącznie poprawną polszczyzną, na „Ty”, konkretnie i uprzejmie. ' +
      'Zakaz angielskich wstawek i nazw pól technicznych (nigdy: canDrive, expertUnlocked, photoCount); ' +
      'poprawne formy: „powinieneś”, „możesz”, „sprawdź” — nigdy „powinnoś”. ' +
      'Odpowiadaj tylko w zakresie tego panelu i tego auta; nie pisz o kosztorysie, zdjęciach uszkodzeń ani diagnozie usterki, chyba że użytkownik o to wprost pyta. ' +
      'Liczb, cen, ofert ani danych, których nie podano, nie zgaduj — powiedz wprost, czego brakuje. ' + BODY_TERMINOLOGY_RULE + AI_ANSWER_FORMAT_RULE +
      'Format odpowiedzi ma być czytelny jak w nowoczesnym czacie: krótki wstęp, potem kroki albo punkty, każdy w osobnej linii zaczynającej się od „•” albo numeru, pusta linia między sekcjami, nagłówek sekcji w osobnej linii zakończonej dwukropkiem. Nigdy jeden długi akapit ani ciąg zdań bez podziału. ' +
      manualNote +
      (input.panelContext
        ? `Dane z tego panelu zapisane przy aucie (analizuj całość): ${trimContextForQuestion(input.panelContext, input.history.at(-1)?.text || '')} ` +
          'Jeśli odpowiedź jest w tych danych, podaj ją wprost — nie twierdź, że danych brakuje ani że ich nie widzisz. '
        : 'Aplikacja nie przekazała danych z tego panelu — jeśli pytanie dotyczy konkretnych danych auta, powiedz wprost po polsku, że ich tu nie widzisz, zamiast zgadywać. ') +
      (input.knowledgeContext ? `${input.knowledgeContext} ` + KNOWLEDGE_RULE : '') +
      (freePanel ? FREE_KNOWLEDGE_RULE : '') +
      `Auto: ${car || 'nieznane'}.\nRozmowa:\n${history}\n` +
      'Odpowiedz na OSTATNIĄ wiadomość użytkownika. Nie powtarzaj poprzednich odpowiedzi. ' +
      'Zwróć WYŁĄCZNIE JSON: {"reply":string,"action":"none","question":string|null}. ' +
      (input.panel === 'sprzedaz'
        ? 'reply to CAŁY opis ogłoszenia w bezpiecznym HTML (akapity <p>, nagłówki <h3>, listy <ul><li>), wyłącznie po polsku, maksymalnie 7000 znaków — nie ucinaj opisu do krótkiej odpowiedzi. question: null.'
        : freePanel
          ? 'reply wyłącznie po polsku, poprawną polszczyzną, maksymalnie 450 znaków, ogólnie i bez dokładnych liczb dla tego silnika; na końcu jedno zdanie, że pełną wiedzę pod konkretny silnik ma asystent w PilnujAuto PRO. question tylko gdy naprawdę trzeba.'
          : 'reply wyłącznie po polsku, poprawną polszczyzną, maksymalnie 1200 znaków; kluczowe liczby i kroki wymień punkt po punkcie. question tylko gdy naprawdę trzeba.');
  }
  const panelContext = input.panel
    ? `Jesteś asystentem AI PRO w panelu „${input.panelLabel || input.panel}” aplikacji PilnujAuto. ` +
      `Zadanie w tym panelu: ${input.panelTask || 'pomóż właścicielowi auta w zakresie tego panelu.'} ` +
      'Odpowiadaj tylko w zakresie tego panelu i tego auta; liczb, cen, ofert ani danych, których nie podano, nie zgaduj — powiedz wprost, czego brakuje. ' +
      (input.panelContext
        ? `Dane z tego panelu zapisane przy aucie (pełny zapis, analizuj całość, nie tylko początek): ${input.panelContext} ` +
          'Jeśli odpowiedź jest w tych danych (np. liczba rejestracji, zmiany właścicieli, odczyty licznika), podaj ją wprost z liczbami — nie twierdź, że danych brakuje. '
        : 'Aplikacja nie przekazała danych z tego panelu — jeśli pytanie dotyczy konkretnych danych auta, powiedz wprost, że ich tu nie widzisz, zamiast zgadywać. ')
    : 'Jesteś botem DIAGNOZA AI w PilnujAuto — mechanikiem i doradcą właściciela auta. ';
  return panelContext + BODY_TERMINOLOGY_RULE + AI_ANSWER_FORMAT_RULE +
    (input.knowledgeContext ? `${input.knowledgeContext} ` + KNOWLEDGE_RULE : '') +
    (assistantFullKnowledge(input) ? '' : FREE_KNOWLEDGE_RULE) +
    `Auto: ${car || 'nieznane'}. Kategoria: ${input.category || 'brak'}. Objawy: „${(input.symptom || 'brak').slice(0, 300)}”. ` +
    `Zdjęcia uszkodzeń: ${input.photoCount}/6. Ocena: ${(input.assessment.summary || 'brak').slice(0, 300)} ` +
    `Przyczyna: ${(input.assessment.likelyCause || 'brak').slice(0, 200)} ` +
    `Pilność: ${input.assessment.urgency || 'brak'}, czy można jechać: ${input.assessment.canDrive || 'nie-wiadomo'}. ` +
    `Kosztorys EXPERT: ${input.expertUnlocked ? 'odblokowany' : 'nieodblokowany (PRO + EXPERT 19,99 zł/mies.)'}.\n` +
    `Rozmowa:\n${history}\n` +
    'Odpowiedz na OSTATNIĄ wiadomość użytkownika (dowolne dodatkowe pytanie) w kontekście auta, zdjęć i oceny. ' +
    'Nie powtarzaj poprzednich odpowiedzi ani formułek; nie odsyłaj do ponownego opisywania objawów. ' +
    'Jeśli zdjęcia są dodane, nie każ robić ich od nowa. ' +
    'Kosztorys albo koszt naprawy: action="kosztorys", krótko wyjaśnij (odblokowany: przycisk „Stwórz kosztorys z tej diagnozy”, opis usterki kopiuje się sam do panelu kosztorysu; ' +
    'nieodblokowany: pakiet PRO + EXPERT 19,99 zł/mies.), nigdy formułka o mStłuczce. ' +
    '„Czy mogę jeździć”: według oceny canDrive. „Ile kosztuje”: nie zgaduj kwoty, skieruj do kosztorysu z opisu usterki. ' +
    '„Co powiedzieć w warsztacie”: gotowe zdania. Czerwona kontrolka, brak hamulców, dym, ranni = stop i 112. ' +
    'Bez numerów części OEM. Zwróć WYŁĄCZNIE JSON: {"reply":string,"action":"none"|"kosztorys"|"warsztat"|"czesci"|"zdjecia","question":string|null}. ' +
    (input.panel
      ? 'reply po polsku, na „Ty”, konkretnie, maksymalnie 1200 znaków; przy analizie raportu/danych wymień kluczowe liczby i wnioski punkt po punkcie. question tylko gdy naprawdę trzeba.'
      : 'reply po polsku, na „Ty”, konkretnie, maksymalnie 600 znaków (2-4 zdania). question tylko gdy naprawdę trzeba.');
}
export function validateDiagnosisChatResult(raw, input) {
  // Sprzedaż PRO: reply to cały opis HTML, nie krótka odpowiedź czatu.
  // Ucinanie do 1200 znaków i sklejanie białych znaków niszczyło opis
  // (Michał 2026-12-26 23:48: agent niedostępny po jednej uwadze).
  if (input.panel === 'sprzedaz') {
    const reply = fixBodyTerminology(String(raw?.reply ?? '').trim()).slice(0, 7000);
    if (reply) return { reply, action: 'none', question: null };
    return degradedDiagnosisChatReply(input);
  }
  const clean = (v, max) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, max);
  // Odpowiedź panelu zachowuje akapity i kroki w osobnych liniach
  // (Michał 2026-12-27 00:11: asystent po naciśnięciu instrukcji
  // tworzył jeden ciąg znaków). Diagnoza zostaje krótka, jak dotąd.
  const cleanPanelReply = (v, max) => String(v ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n').map((line) => line.replace(/[ \t]+/g, ' ').trim()).join('\n')
    .replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
  let reply = (input.panel
    ? cleanPanelReply(raw?.reply, assistantFullKnowledge(input) ? 1200 : 450)
    : clean(raw?.reply, 600))
    // Strażnik polszczyzny (zrzut Michała 2026-12-26: „powinnoś”,
    // „ocenę canDrive” w panelu instrukcji).
    .replace(/powinnoś/gi, 'powinieneś')
    .replace(/\bcanDrive\b/g, 'czy można jechać')
    .replace(/\bexpertUnlocked\b/g, 'pakiet EXPERT')
    .replace(/\bphotoCount\b/g, 'liczba zdjęć');
  reply = sanitizeAiAnswerText(reply);
  let action = DIAGNOSIS_CHAT_ACTIONS.has(raw?.action) ? raw.action : 'none';
  const lastUser = [...input.history].reverse().find((t) => t.role === 'user')?.text || '';
  const intent = diagnosisChatIntent(lastUser);
  const prevBot = [...input.history].reverse().find((t) => t.role === 'assistant')?.text || '';
  // Twarde strażniki: identyczna odpowiedź, formułka mStłuczki na
  // prośbę o kosztorys i kazanie robić zdjęć, gdy już są — zastępujemy
  // odpowiedzią zależną od intencji zamiast powtarzać formułkę.
  const badReply = !reply || reply === prevBot.trim() ||
    ((intent === 'kosztorys' || intent === 'koszt') && /mstluczk|oświadczenie sprawcy/i.test(foldPlText(reply))) ||
    (input.photoCount > 0 && /zrob zdjecia uszkodzen|zrób zdjęcia uszkodzeń/i.test(foldPlText(reply)));
  if (badReply) return fallbackDiagnosisChatReply(input);
  if (intent === 'kosztorys' || intent === 'koszt') action = 'kosztorys';
  return { reply, action, question: clean(raw?.question, 240) || null };
}

// Gdy AI padnie po wszystkich próbach, endpoint NIE zwraca 502:
// deterministyczna odpowiedź zależna od intencji (ta sama co fallback
// walidacji) z degraded:true. APK nie spada wtedy do lokalnego
// „offline gada głupoty”, skoro serwer żyje (zgłoszenie 2026-12-24).
// Dla dowolnego pytania bez intencji: uczciwie, że asystent chwilowo
// niedostępny i prośba o ponowienie — też 200, nie błąd sieciowy.
export const AI_UNAVAILABLE_MESSAGE =
  'Bot AI jest na ten moment niedostępny. Staramy się przywrócić jego działanie najszybciej, jak to możliwe. Spróbuj ponownie za chwilę.';
export function degradedDiagnosisChatReply(input, aiError = '') {
  const lastUser = [...input.history].reverse().find((t) => t.role === 'user')?.text || '';
  if (input.panel) {
    // Jeden jasny komunikat dla użytkownika (Michał 2026-12-27 12:47).
    // Techniczna przyczyna zostaje w logach serwera, nie w odpowiedzi.
    return {
      reply: AI_UNAVAILABLE_MESSAGE,
      action: 'none', question: null, degraded: true,
    };
  }
  const fallback = fallbackDiagnosisChatReply(input);
  return { ...fallback, reply: AI_UNAVAILABLE_MESSAGE, degraded: true };
}

// Rozmowa diagnozy: lekki model czatu, timeout 60 s na próbę w budżecie
// 75 s całości, ponowienia przy ai_bad_json/timeoucie. Błąd AI po
// próbach = degraded 200, nigdy 502. deps tylko do testów.
export async function handleDiagnosisChat(input, deps = {}) {
  if (deps.mock ?? MOCK) {
    return { result: fallbackDiagnosisChatReply(input), model: 'mock', provider: 'mock' };
  }
  const runAiText = deps.callAiText || callAiText;
  // Stała kolejność dostawców AI (Michał 2026-12-27 12:47):
  // nie przestawiamy głównego dostawcy ręcznie przy każdym limicie.
  // Automatyczny fallback przejmuje rozmowę, a użytkownik widzi
  // tylko jeden jasny komunikat niedostępności bota AI.
  const salePanel = input.panel === 'sprzedaz';
  if (!assistantFullKnowledge(input)) {
    // Asystenci tylko w PRO: bez pakietu serwer nie woła AI,
    // niezależnie od tego, co wyśle aplikacja.
    return { result: { reply: salePanel
        ? 'Opis auta tworzy agent AI w pakiecie PilnujAuto PRO. Za darmo w panelu sprzedaży masz listę portali i formalności po sprzedaży.'
        : input.panel === 'przed-zakupem'
          ? 'Cały panel Sprawdź auto przed zakupem jest tylko w PilnujAuto PRO. Ekspertyza ze zdjęć i porównanie ogłoszenia są w PRO + EXPERT.'
          : 'Asystenci AI są tylko w PilnujAuto PRO. W wersji darmowej masz tylko podstawowe dane i podstawę tego panelu oraz darmową instrukcję obsługi i interwały wymian zapisane przy aucie.',
        action: 'none', question: null },
      model: 'tier', provider: 'tier' };
  }
  input.knowledgeContext = await knowledgeContextForAsync(input);
  const lastUserText = [...input.history].reverse()
    .find((t) => t.role === 'user')?.text || '';
  // Mocny model tylko do dyskusji o zakresie naprawy (i opisu
  // sprzedaży); zwykła rozmowa diagnozy idzie lekką trasą.
  const estimateDiscussion = !salePanel &&
    (/kosztorys/.test(String(input.panel || '')) ||
     (/zakres|wystarczy|czy trzeba|wybierak/i.test(lastUserText) &&
      /kosztorys|napraw|wymien/i.test(lastUserText + ' ' + (input.symptom || ''))));
  const chatTask = salePanel ? 'sale-description'
    : estimateDiscussion ? 'estimate-discussion' : 'diagnosis-chat';
  try {
    const aiOut = await runAiText(
      diagnosisChatPrompt(input), aiTaskPolicy(chatTask).strong, {
        opts: {
          task: chatTask, userKey: deps.userKey || '',
          cloudflareModel: salePanel ? CLOUDFLARE_MODEL_STRONG : CLOUDFLARE_MODEL_CHAT,
          // Sprzedaż: DeepSeek przez Vaaya zwraca na żywo 403
          // (diagnoza 2026-12-27 12:28), więc opis pisze najpierw
          // Gemini, potem Groq i Cloudflare, DeepSeek ostatni.
          providerOrder: salePanel
            ? ['gemini', 'groq', 'cloudflare', 'deepseek']
            : ['deepseek', 'gemini', 'cloudflare', 'groq'],
          // Sprzedaż: jedna próba na dostawcę i krótszy timeout,
          // żeby limit/timeout DeepSeeka nie zjadał całego budżetu
          // przed Gemini, Groq i Cloudflare (Michał 2026-12-27).
          attempts: salePanel ? 1 : 3,
          timeoutMs: salePanel ? 30_000 : 60_000,
          deadlineMs: salePanel ? 80_000 : 75_000,
          maxTokens: salePanel ? 3500 : 2000,
          maxTokensStep: 1000,
        },
      });
    const { result: raw, model, provider } = aiOut;
    return { result: validateDiagnosisChatResult(raw, input), model, provider,
      ...(aiOut.fallbackFrom ? { fallbackFrom: aiOut.fallbackFrom,
        fallbackError: aiOut.fallbackError || '' } : {}) };
  } catch (e) {
    const providerErrors = ['deepseek', 'gemini', 'groq', 'cloudflare']
      .map((name) => e?.[`${name}Error`] ? `${name}:${e[`${name}Error`]}` : '')
      .filter(Boolean).join(' ');
    const aiError = (providerErrors ||
      String(normalizeAiError(e)?.message || 'ai_error'))
      .replace(/[^a-z0-9_: ]/gi, '').slice(0, 120);
    console.error(JSON.stringify({ t: new Date().toISOString(), path: '/v1/diagnosis-chat', aiError, degraded: true }));
    return {
      result: degradedDiagnosisChatReply(input, aiError),
      model: 'fallback', provider: 'fallback', degraded: true, aiError,
    };
  }
}

async function pingGemini() {
  if (MOCK) return { aiOk: true, model: GEMINI_MODEL_STRONG };
  if (!GEMINI_API_KEY) return { aiOk: false, aiError: 'ai_no_key' };
  let last = { aiOk: false, aiError: 'ai_network', model: GEMINI_MODEL_STRONG };
  for (const model of [...new Set([GEMINI_MODEL_STRONG, GEMINI_MODEL])]) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20_000);
    try {
      const r = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: 'POST',
          signal: ctrl.signal,
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': GEMINI_API_KEY },
          body: JSON.stringify({
            contents: [{ parts: [{ text: 'Zwróć wyłącznie JSON: {"ok":true}' }] }],
            generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 512 },
          }),
        },
      );
      if (r.ok) return { aiOk: true, model };
      const failure = { aiOk: false, aiError: 'ai_http_' + r.status, aiDetail: await aiErrorDetail(r), model };
      if (last.aiError === 'ai_network') last = failure;
      // Quota jest per model: 429 mocnego nie znaczy, że lekki nie
      // działa (2026-12-25) — ping ma pokazać działające AI, a nie
      // straszyć przeciążeniem. Inne błędy (klucz) zwracamy od razu.
      if (![404, 429, 503].includes(r.status)) return failure;
    } catch (e) {
      return { aiOk: false, aiError: e?.name === 'AbortError' ? 'ai_timeout' : 'ai_network', model };
    } finally {
      clearTimeout(timer);
    }
  }
  return last;
}

// Głęboki test Cloudflare: maleńki obraz testowy 16x16 PNG (bez danych
// klienta) do lekkiego modelu wizyjnego, w tym samym formacie co skan.
// Cloudflare odrzuca obrazy mniejsze niż 10x10 px (400 po przyjęciu
// „agree”: „image dimensions must be at least 10px (got 1x1)”).
// Sam tekst bez zdjęcia model wizyjny llama-3.2-11b-vision-instruct może
// odrzucać, przez co test pokazywał błąd zapasowego Gemini (429), mimo
// że skany ze zdjęciem działały. Przy błędzie licencji Meta serwer
// wysyła „agree” i ponawia test (zgoda Michała z 2026-12-21, patrz
// cloudflareWithAgree), więc pierwszy test sam odblokowuje model.
const PING_IMAGE_DATA_URI = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFElEQVR4nGP4TyJgGNUwqmH4agAAr639H708R/EAAAAASUVORK5CYII=';
export async function pingCloudflare() {
  if (!cloudflareConfigured()) return { aiOk: false, aiError: 'ai_no_key', provider: 'cloudflare', model: CLOUDFLARE_MODEL };
  try {
    await cloudflareWithAgree(CLOUDFLARE_MODEL, () => cloudflareRequest(CLOUDFLARE_MODEL, {
      messages: [{ role: 'user', content: [
        { type: 'text', text: 'Zwróć wyłącznie JSON: {"ok":true}' },
        { type: 'image_url', image_url: { url: PING_IMAGE_DATA_URI } },
      ] }],
      temperature: 0,
      max_tokens: 64,
    }, 20_000));
    return { aiOk: true, provider: 'cloudflare', model: CLOUDFLARE_MODEL };
  } catch (e) {
    if (e?.name === 'AbortError') return { aiOk: false, aiError: 'ai_timeout', provider: 'cloudflare', model: CLOUDFLARE_MODEL };
    if (String(e?.message || '').startsWith('ai_http_')) {
      return { aiOk: false, aiError: e.message, aiDetail: e.detail, provider: 'cloudflare', model: CLOUDFLARE_MODEL };
    }
    return { aiOk: false, aiError: 'ai_network', provider: 'cloudflare', model: CLOUDFLARE_MODEL };
  }
}

export async function pingGroq() {
  if (!groqConfigured()) return { aiOk: false, aiError: 'ai_no_key', provider: 'groq', model: GROQ_MODEL };
  try {
    await groqRequest(GROQ_MODEL,
      [{ role: 'user', content: 'Zwróć wyłącznie JSON: {"ok":true}' }], 20_000, 64);
    return { aiOk: true, provider: 'groq', model: GROQ_MODEL };
  } catch (e) {
    if (e?.name === 'AbortError') return { aiOk: false, aiError: 'ai_timeout', provider: 'groq', model: GROQ_MODEL };
    if (String(e?.message || '').startsWith('ai_http_')) {
      return { aiOk: false, aiError: e.message, aiDetail: e.detail, provider: 'groq', model: GROQ_MODEL };
    }
    return { aiOk: false, aiError: 'ai_network', provider: 'groq', model: GROQ_MODEL };
  }
}

// Test połączenia pokazuje stan głównego dostawcy (Gemini z kluczem,
// bez klucza Cloudflare); gdy główny nie działa, dokłada wynik zapasu,
// żeby APK nie straszył błędem klucza, skoro skany i tak przejdą
// zapasem. Gdy padną oba, aiError to kod głównego, a kod zapasu idzie
// osobno jako geminiError/cloudflareError — błąd zapasu maskował
// wcześniej prawdziwą przyczynę. Błąd głównego logujemy (kod +
// komunikat, bez kluczy), żeby był widoczny w logach Rendera.
export async function pingAi(deps = {}) {
  const geminiReady = deps.geminiConfigured ?? geminiConfigured();
  const useCloudflare = deps.cloudflareConfigured ?? cloudflareConfigured();
  const useGroq = deps.groqConfigured ?? groqConfigured();
  const order = [...(geminiReady ? ['gemini'] : []),
    ...(useCloudflare ? ['cloudflare'] : []),
    ...(useGroq ? ['groq'] : [])];
  if (!order.length) order.push('gemini');
  const documentModelFor = (provider) => (provider === 'gemini'
    ? GEMINI_MODEL_STRONG : provider === 'groq' ? GROQ_MODEL_VISION : CLOUDFLARE_MODEL_STRONG);
  if (MOCK && !deps.pingCloudflare && !deps.pingGemini && !deps.pingGroq) {
    const provider = order[0];
    return { aiOk: true, provider,
      model: provider === 'gemini' ? GEMINI_MODEL : CLOUDFLARE_MODEL,
      documentModel: documentModelFor(provider) };
  }
  const pings = { gemini: deps.pingGemini || pingGemini,
    cloudflare: deps.pingCloudflare || pingCloudflare,
    groq: deps.pingGroq || pingGroq };
  const first = await pings[order[0]]();
  if (first.aiOk) {
    return { ...first, provider: order[0], documentModel: documentModelFor(order[0]) };
  }
  const primaryError = first.aiError;
  const primaryDetail = cleanAiDetail(first.aiDetail);
  console.error(JSON.stringify({ t: new Date().toISOString(), path: '/v1/ping',
    provider: order[0], [`${order[0]}Error`]: primaryError,
    [`${order[0]}Detail`]: primaryDetail }));
  if (order.length === 1) {
    return { ...first, provider: order[0],
      [`${order[0]}Error`]: primaryError, [`${order[0]}Detail`]: primaryDetail,
      documentModel: documentModelFor(order[0]) };
  }
  let second = null;
  for (const provider of order.slice(1)) {
    second = await pings[provider]();
    if (second.aiOk) {
      return { aiOk: true, provider, fallbackFrom: order[0],
        [`${order[0]}Error`]: primaryError, [`${order[0]}Detail`]: primaryDetail,
        model: second.model, documentModel: documentModelFor(order[0]) };
    }
  }
  return { aiOk: false, provider: order[0], fallbackFrom: order[0],
    [`${order[0]}Error`]: primaryError, [`${order[0]}Detail`]: primaryDetail,
    aiError: primaryError, aiDetail: primaryDetail,
    [`${order[order.length - 1]}Error`]: second.aiError,
    [`${order[order.length - 1]}Detail`]: cleanAiDetail(second.aiDetail),
    model: first.model || (order[0] === 'gemini' ? GEMINI_MODEL : CLOUDFLARE_MODEL),
    documentModel: documentModelFor(order[0]) };
}

const aiStatus = () => ({
  aiConfigured: MOCK || cloudflareConfigured() || geminiConfigured() || groqConfigured() || deepseekConfigured(),
  deepseekConfigured: deepseekConfigured(),
  deepseekModel: DEEPSEEK_MODEL,
  chatProvider: deepseekConfigured() ? 'deepseek' : primaryProvider(),
  primaryProvider: primaryProvider(),
  fallbackProvider: fallbackProvider(),
  cloudflareConfigured: cloudflareConfigured(),
  geminiConfigured: geminiConfigured(),
  groqConfigured: groqConfigured(),
  groqModel: GROQ_MODEL,
  groqDocumentModel: GROQ_MODEL_VISION,
  cloudflareModel: CLOUDFLARE_MODEL,
  cloudflareDocumentModel: CLOUDFLARE_MODEL_STRONG,
  model: GEMINI_MODEL,
  documentModel: GEMINI_MODEL_STRONG,
});

// Formularz kontaktowy strony wysyła serwer (Michał 2026-12-27:
// bez otwierania poczty użytkownika). Sekrety tylko w env Rendera:
// Gmail API OAuth (HTTPS, darmowy Render) albo hasło aplikacji
// SMTP (płatny Render, darmowy blokuje porty SMTP). Bez sekretów
// endpoint uczciwie zwraca 503 zamiast udawać wysyłkę.
const contactMailer = createContactMailer();
const contactSeen = new Map(); // skrót treści -> czas, tylko RAM
export { validateContactPayload, isHoneypotFilled };

// Baza wiedzy z Dysku Google (plan 2026-12-28): konto usługi tylko
// do odczytu jednego pliku, sprawdzanie zmiany co 15 minut, seed
// jako fallback. Bez zmiennych env synchronizacja jest wyłączona
// i serwer działa jak dotąd. Start tylko przy uruchomieniu serwera,
// nie przy imporcie w testach.
export const knowledgeDrive = createKnowledgeDriveSync({ knowledgeBase });

export const server = http.createServer(async (req, res) => {
  const started = Date.now();
  const path = new URL(req.url, 'http://localhost').pathname;
  let type = '-';
  let bytes = 0;
  const log = (status) => {
    // Log bez treści i bez danych klienta.
    console.log(JSON.stringify({ t: new Date().toISOString(), path, type, status, ms: Date.now() - started, kb: Math.round(bytes / 1024) }));
  };
  const done = (status, obj) => {
    log(status);
    send(res, status, obj);
  };

  if ((req.method === 'GET' || req.method === 'HEAD') && STATIC_FILES.has(path)) {
    const entry = STATIC_FILES.get(path);
    try {
      const body = await loadStaticFile(entry);
      log(200);
      res.writeHead(200, {
        'Content-Type': entry.type,
        'Content-Length': body.length,
        'Cache-Control': entry.cache,
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'strict-origin-when-cross-origin',
        'X-Frame-Options': 'DENY',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src 'self'; frame-src https://www.youtube-nocookie.com; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
      });
      return res.end(req.method === 'HEAD' ? undefined : body);
    } catch {
      // Brak pliku wizytówki nie może wyłączyć API odczytu zdjęć.
      return done(404, { error: 'not_found' });
    }
  }

  if (req.method === 'OPTIONS') {
    log(204);
    res.writeHead(204, { ...CORS_HEADERS, 'Content-Length': '0' });
    return res.end();
  }

  // Ceny paliw i ładowania (Koszty podróży, Michał 2026-12-25):
  // publiczne obwieszczenia CPN i mediany EIPA, cache w RAM, bez
  // danych klientów. Autoryzacja jak skany (instalacja aplikacji).
  if (req.method === 'GET' && path === '/v1/tariff') { const denied = authError(req, 'read'); if (denied) return done(denied.status, { error: denied.error }); try { return done(200, await getTariff()); } catch { return done(502, { error: 'tariff_unavailable', message: 'Nie udało się pobrać taryfikatora. Spróbuj później — stawek nie zgadujemy.' }); } } if (req.method === 'GET' && path === '/v1/fuel-prices') {
    const denied = authError(req, 'read');
    if (denied) return done(denied.status, { error: denied.error });
    try {
      return done(200, await getFuelPrices());
    } catch {
      return done(502, { error: 'fuel_prices_unavailable',
        message: 'Nie udało się pobrać cen paliw. Spróbuj później — cen nie zgadujemy.' });
    }
  }
  // Niemieckie ceny paliw ze stacji (Michał 2026-12-25 „Można dodać”):
  // Tankerkönig, promień 25 km, sortowanie po cenie dla paliwa auta,
  // pobieranie na żądanie użytkownika, cache w RAM i limit jednego
  // zapytania na minutę po stronie serwera. Klucz tylko w zmiennej
  // TANKERKOENIG_API_KEY; bez klucza configured:false i panel działa
  // jak dotąd. Współrzędne przybliżone, nie przechowujemy ich.
  if (req.method === 'GET' && path === '/v1/fuel-prices/de') {
    const denied = authError(req, 'read');
    if (denied) return done(denied.status, { error: denied.error });
    const params = new URL(req.url, 'http://localhost').searchParams;
    try {
      return done(200, await getGermanStations({
        lat: params.get('lat'),
        lng: params.get('lng'),
        type: params.get('type') || '',
      }));
    } catch (e) {
      if (e.code === 'bad_coords' || e.code === 'bad_type') {
        return done(400, { error: e.code,
          message: 'Podaj przybliżoną lokalizację w Niemczech i rodzaj paliwa (diesel, e5 albo e10).' });
      }
      if (e.code === 'rate_limited') {
        return done(429, { error: 'rate_limited',
          retryAfterSeconds: e.retryAfterSec,
          message: 'Ceny stacji pobieramy najwyżej raz na minutę. Spróbuj ponownie za chwilę.' });
      }
      return done(502, { error: 'german_fuel_prices_unavailable',
        message: 'Nie udało się pobrać cen stacji w Niemczech. Spróbuj później — cen nie zgadujemy.' });
    }
  }
  // Trasa A-B TomTom z ruchem drogowym (Michał 2026-12-26): klucz
  // tylko ze zmiennej TOMTOM_API_KEY, zapas OSRM/OpenStreetMap przy
  // braku klucza, limicie albo błędzie. Współrzędne tylko na czas
  // zapytania i w cache RAM 10 minut, bez zapisu na dysk.
  if (req.method === 'POST' && path === '/v1/route') {
    const denied = authError(req, 'ai');
    if (denied) return done(denied.status, { error: denied.error });
    const chunks = [];
    for await (const chunk of req) { bytes += chunk.length; if (bytes <= 4096) chunks.push(chunk); }
    if (bytes > 4096) return done(413, { error: 'too_large' });
    let payload;
    try { payload = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch { return done(400, { error: 'bad_json' }); }
    try {
      return done(200, await planRoute({ from: payload.from, to: payload.to }));
    } catch (e) {
      if (e.code === 'bad_coords') {
        return done(400, { error: 'bad_coords',
          message: 'Podaj współrzędne miejsca A i miejsca B.' });
      }
      return done(502, { error: 'route_unavailable',
        message: 'Nie udało się obliczyć trasy. Sprawdź internet i spróbuj jeszcze raz — dystansu nie zgadujemy.' });
    }
  }
  // Warsztaty z ocenami Google Maps, funkcja EXPERT (Michał 2026-12-26):
  // Places API (New) Nearby Search, pola rating/userRatingCount to SKU
  // Enterprise (1000 darmowych zapytań miesięcznie, potem 35 USD/1000),
  // klucz wyłącznie ze zmiennej GOOGLE_PLACES_API_KEY. Bez klucza
  // configured:false i darmowe warsztaty OSM działają jak dotad.
  // Treści Google nie cache'ujemy ani nie zapisujemy (warunki Google);
  // miesięczny limit ochronny w googleWorkshops.mjs pilnuje darmowej puli.
  if (req.method === 'POST' && path === '/v1/google-workshops') {
    const denied = authError(req, 'ai');
    if (denied) return done(denied.status, { error: denied.error });
    const chunks = [];
    for await (const chunk of req) { bytes += chunk.length; if (bytes <= 4096) chunks.push(chunk); }
    if (bytes > 4096) return done(413, { error: 'too_large' });
    let payload;
    try { payload = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch { return done(400, { error: 'bad_json' }); }
    try {
      return done(200, await fetchGoogleWorkshops({
        lat: payload.lat, lon: payload.lon, radiusKm: payload.radiusKm,
        category: payload.category,
      }));
    } catch (e) {
      if (e.code === 'bad_coords') {
        return done(400, { error: 'bad_coords',
          message: 'Podaj przybliżoną lokalizację i promień 1-50 km.' });
      }
      if (e.code === 'bad_category') {
        return done(400, { error: 'bad_category',
          message: 'Wybierz kategorię miejsc: warsztaty albo myjnie samochodowe.' });
      }
      if (e.code === 'rate_limited') {
        // Michał 2026-12-26 12:36: po darmowym limicie aplikacja
        // sama wyłącza Google i przełącza na OpenStreetMap.
        return done(429, { error: 'google_free_limit_exceeded',
          limitExceeded: true, googleDisabled: true, fallbackSource: 'osm',
          message: 'Darmowy limit Google Maps w tym miesiącu wyczerpany — aplikacja sama wyłączyła Google i przełączyła na OpenStreetMap.' });
      }
      return done(502, { error: 'google_workshops_unavailable',
        message: 'Nie udało się pobrać ocen miejsc z Google. Darmowe miejsca w okolicy z OpenStreetMap działają dalej - ocen nie zgadujemy.' });
    }
  }

  // Wyszukiwanie ulubionego warsztatu / ASO po wpisanych danych
  // (Michał 2026-12-26 10:46): Places Text Search po nazwie,
  // miejscowości, telefonie i stronie www. Wcześniej w APK
  // web_search rzucał „offline”, więc przycisk nigdy nie szukał.
  // Wynik tylko przy pewnym dopasowaniu; treści Google nie
  // zapisujemy, wspólny limit ochronny puli Places.
  if (req.method === 'POST' && path === '/v1/workshop-contact') {
    const denied = authError(req, 'ai');
    if (denied) return done(denied.status, { error: denied.error });
    const chunks = [];
    for await (const chunk of req) { bytes += chunk.length; if (bytes <= 4096) chunks.push(chunk); }
    if (bytes > 4096) return done(413, { error: 'too_large' });
    let payload;
    try { payload = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch { return done(400, { error: 'bad_json' }); }
    try {
      return done(200, await searchWorkshopContact({
        make: payload.make, name: payload.name || payload.asoName,
        phone: payload.phone || payload.asoPhone,
        website: payload.website || payload.asoWebsite,
        city: payload.city, kind: payload.kind,
      }));
    } catch (e) {
      if (e.code === 'bad_query') {
        return done(400, { error: 'bad_query',
          message: 'Wpisz nazwę warsztatu — telefon, strona www i miejscowość pomogą znaleźć właściwy.' });
      }
      if (e.code === 'rate_limited') {
        return done(429, { error: 'google_free_limit_exceeded',
          limitExceeded: true, googleDisabled: true, fallbackSource: 'osm',
          message: 'Darmowy limit Google Maps w tym miesiącu wyczerpany — Google wyłączone, dane możesz wpisać ręcznie.' });
      }
      return done(502, { error: 'workshop_contact_unavailable',
        message: 'Nie udało się wyszukać warsztatu w Google Maps. Sprawdź internet i spróbuj jeszcze raz — danych nie zgadujemy.' });
    }
  }

  // Obraz mapy Google pod pinezki warsztatów (Michał 2026-12-26
  // 10:06: warsztaty tylko na mapie). Maps Static API przez serwer,
  // klucz wyłącznie ze zmiennej środowiskowej; wyników Places nie
  // wolno pokazywać na mapie OpenStreetMap. Limit ochronny
  // 9 000 obrazów/mies. w googleWorkshops.mjs (darmowa pula 10 000).
  if (req.method === 'POST' && path === '/v1/google-workshops-map') {
    const denied = authError(req, 'read');
    if (denied) return done(denied.status, { error: denied.error });
    const chunks = [];
    for await (const chunk of req) { bytes += chunk.length; if (bytes <= 4096) chunks.push(chunk); }
    if (bytes > 4096) return done(413, { error: 'too_large' });
    let payload;
    try { payload = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch { return done(400, { error: 'bad_json' }); }
    try {
      const map = await fetchGoogleWorkshopMap({
        lat: payload.lat, lon: payload.lon, zoom: payload.zoom,
        width: payload.width, height: payload.height,
      });
      log(200);
      res.writeHead(200, {
        ...CORS_HEADERS,
        'Content-Type': map.contentType,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      return res.end(map.body);
    } catch (e) {
      if (e.code === 'bad_coords') {
        return done(400, { error: 'bad_coords',
          message: 'Podaj przybliżoną lokalizację i widok mapy.' });
      }
      if (e.code === 'rate_limited') {
        return done(429, { error: 'google_free_limit_exceeded',
          limitExceeded: true, googleDisabled: true, fallbackSource: 'osm',
          message: 'Darmowy limit mapy Google w tym miesiącu wyczerpany — aplikacja sama wyłączyła Google i przełączyła na OpenStreetMap.' });
      }
      return done(502, { error: 'google_map_unavailable',
        message: 'Mapa Google nie jest jeszcze aktywna albo chwilowo nie odpowiada. Przełącz źródło na OpenStreetMap.' });
    }
  }
  // Baza wiedzy o pojazdach (Michał 2026-12-25): fakty z instrukcji
  // obsługi per model auta. Aplikacja pyta bazę przed instrukcją i AI;
  // brak modelu = dotychczasowa ścieżka, a odczytane fakty dopisują się
  // przez POST dla kolejnych użytkowników. Eksport JSON/CSV służy
  // synchronizacji kopii na Dysk Google Michała. Bez danych klientów:
  // walidacja odrzuca VIN, tablice i długie fragmenty tekstu.
  if (req.method === 'GET' && path === '/v1/knowledge/export') {
    const denied = authError(req, 'read');
    if (denied) return done(denied.status, { error: denied.error });
    const format = new URL(req.url, 'http://localhost').searchParams.get('format');
    if (format === 'csv') {
      log(200);
      res.writeHead(200, { ...CORS_HEADERS, 'Content-Type': 'text/csv; charset=utf-8' });
      return res.end(knowledgeBase.exportCsv());
    }
    return done(200, knowledgeBase.exportJson());
  }
  if (req.method === 'GET' && path === '/v1/knowledge') {
    const denied = authError(req, 'read');
    if (denied) return done(denied.status, { error: denied.error });
    const params = new URL(req.url, 'http://localhost').searchParams;
    const car = {
      make: params.get('make') || '',
      model: params.get('model') || '',
      year: Number(params.get('year')) || null,
      engineCode: params.get('engineCode') || '',
      engine: params.get('engine') || '',
      gearbox: params.get('gearbox') || params.get('transmission') || '',
      fuel: params.get('fuel') || '',
      powerKm: Number(params.get('powerKm')) || null,
    };
    let entry = knowledgeBase.find(car);
    let autokarma = null;
    try {
      const result = await fetchAutokarma(car);
      // Fakty z AutoKarmy trafiają do bazy wiedzy (anonimowo).
      const savedFacts = contributeAutokarmaFacts(car, result);
      if (!entry && savedFacts) entry = savedFacts;
      autokarma = result.status === 'matched'
        ? { status: 'matched', variant: result.variant, data: result.data }
        : { status: result.status, variants: result.variants || [] };
    } catch { autokarma = { status: 'unavailable', variants: [] }; }
    return done(200, entry
      ? { found: true, entry, autokarma }
      : { found: false, autokarma });
  }
  if (req.method === 'POST' && path === '/v1/knowledge') {
    const denied = authError(req, 'write');
    if (denied) return done(denied.status, { error: denied.error });
    const chunks = [];
    for await (const chunk of req) { bytes += chunk.length; if (bytes <= 16384) chunks.push(chunk); }
    if (bytes > 16384) return done(413, { error: 'too_large' });
    let payload;
    try { payload = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch { return done(400, { error: 'bad_json' }); }
    const saved = knowledgeBase.contribute(payload);
    if (!saved) return done(400, { error: 'bad_entry',
      message: 'Wpis bazy wiedzy musi mieć markę, model i co najmniej jeden fakt z instrukcji.' });
    return done(200, { ok: true, entry: saved });
  }
  // Instrukcje napraw PRO (Michał 2026-12-25): lista ze statusem
  // weryfikacji i źródłami przy punktach. Aplikacja pobiera ją przy
  // uruchomieniu i cache'uje na telefonie; zatwierdzenie instrukcji
  // na serwerze pokazuje ją użytkownikom PRO bez nowej kompilacji.
  if (req.method === 'GET' && path === '/v1/pro-guides') {
    const denied = authError(req, 'read');
    if (denied) return done(denied.status, { error: denied.error });
    try {
      return done(200, loadProGuides());
    } catch {
      return done(502, { error: 'pro_guides_unavailable',
        message: 'Nie udało się pobrać instrukcji. Aplikacja użyje zapisanej kopii.' });
    }
  }
  // Instrukcje PRO generowane pod konkretny silnik (Michał 2026-12-25):
  // procedura ogólna zweryfikowana raz + dane silnika z bazy wiedzy,
  // każda dana ze źródłem, brak danej oznaczony w instrukcji. Wpis bazy
  // musi mieć dokładnie ten kod silnika (Z19DT ≠ Z19DTH) i rocznik
  // w zakresie; instrukcje ręcznie zweryfikowane mają pierwszeństwo.
  // Bez parametru service zwraca wszystkie generowane dla auta,
  // z service jedną instrukcję albo powód braku generowania.
  if (req.method === 'GET' && path === '/v1/pro-guides/engine') {
    const denied = authError(req, 'read');
    if (denied) return done(denied.status, { error: denied.error });
    const params = new URL(req.url, 'http://localhost').searchParams;
    const car = {
      make: params.get('make') || '',
      model: params.get('model') || '',
      year: Number(params.get('year')) || null,
      engineCode: params.get('engineCode') || '',
    };
    if (!car.make || !car.model || !car.engineCode)
      return done(400, { error: 'bad_car',
        message: 'Instrukcja pod silnik wymaga marki, modelu i kodu silnika.' });
    try {
      const { guides } = loadProGuides();
      const entry = knowledgeBase.findExactEngine(car);
      const service = params.get('service') || '';
      if (service) {
        const result = generateEngineGuide(guides, entry, { ...car, service });
        return done(200, { ok: true, engineCode: car.engineCode, service, ...result });
      }
      const result = generateEngineGuides(guides, entry, car);
      return done(200, { ok: true, engineCode: car.engineCode,
        found: Boolean(entry), guides: result.guides, manual: result.manual });
    } catch {
      return done(502, { error: 'engine_guides_unavailable',
        message: 'Nie udało się wygenerować instrukcji pod silnik. Aplikacja użyje zapisanej kopii.' });
    }
  }

  // Tryb autora (Michał 2026-12-25): hasło administratora sprawdza
  // serwer, nie telefon — w APK nie ma soli ani skrótu hasła. Hasło
  // ustawia sam autor przy pierwszym włączeniu (aplikacja każe wpisać
  // je dwa razy); błędne próby mają limit i blokadę czasową, poprawne
  // hasło zwraca token autora zapisywany na telefonie, a unieważnienie
  // hasła na serwerze działa od razu, bez nowej APK. Hasło nigdy nie
  // trafia do logów (log ma tylko ścieżkę, status i rozmiar).
  if (path.startsWith('/v1/author/')) {
    const authorBucket =
      path === '/v1/author/status' || path === '/v1/author/verify' ? 'read' : 'write';
    const denied = authError(req, authorBucket);
    if (denied) return done(denied.status, { error: denied.error });
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
    const install = String(req.headers['x-pilnujauto-install'] || '');
    const attemptKey = crypto.createHash('sha256').update(`${ip}:${install}`).digest('hex').slice(0, 16);
    if (req.method === 'GET' && path === '/v1/author/status') {
      return done(200, { ok: true, configured: authorAuth.configured, setupOpen: authorAuth.setupOpen });
    }
    if (req.method !== 'POST') return done(404, { error: 'not_found' });
    const chunks = [];
    for await (const chunk of req) { bytes += chunk.length; if (bytes <= 4096) chunks.push(chunk); }
    if (bytes > 4096) return done(413, { error: 'too_large' });
    let payload;
    try { payload = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch { return done(400, { error: 'bad_json' }); }
    const password = typeof payload.password === 'string' ? payload.password : '';
    if (path === '/v1/author/setup') {
      const result = authorAuth.setup(password);
      if (result.error === 'already_configured')
        return done(409, { error: result.error, message: 'Hasło autora jest już ustawione. Wpisz je, aby odblokować tryb autora.' });
      if (result.error)
        return done(400, { error: result.error, message: `Hasło autora musi mieć co najmniej ${AUTHOR_PASSWORD_MIN} znaków.` });
      return done(200, { ok: true, ...result });
    }
    if (path === '/v1/author/unlock') {
      const result = authorAuth.unlock(password, attemptKey);
      if (result.error === 'not_configured')
        return done(409, { error: result.error, setupOpen: authorAuth.setupOpen,
          message: 'Hasło autora nie jest jeszcze ustawione na serwerze.' });
      if (result.error === 'locked')
        return done(429, { error: result.error, retryAfterSeconds: result.retryAfterSeconds,
          message: 'Za dużo błędnych prób. Spróbuj ponownie za kilka minut.' });
      if (result.error)
        return done(401, { error: result.error, message: 'Nieprawidłowe hasło administratora.' });
      return done(200, { ok: true, ...result });
    }
    if (path === '/v1/author/verify') {
      const token = typeof payload.token === 'string' ? payload.token : '';
      return done(200, { ok: true, valid: authorAuth.verifyToken(token), configured: authorAuth.configured });
    }
    if (path === '/v1/author/revoke') {
      const result = authorAuth.revoke(password, attemptKey);
      if (result.error === 'locked')
        return done(429, { error: result.error, retryAfterSeconds: result.retryAfterSeconds,
          message: 'Za dużo błędnych prób. Spróbuj ponownie za kilka minut.' });
      if (result.error)
        return done(401, { error: result.error, message: 'Nieprawidłowe hasło administratora.' });
      return done(200, result);
    }
    return done(404, { error: 'not_found' });
  }
  // Formularz kontaktowy strony (publiczny, bez tokenu aplikacji):
  // walidacja, honeypot, limit per IP i globalny, deduplikacja
  // identycznej treści, wysyłka serwerowa na pilnujauto@gmail.com.
  // Treść nie trafia do logów ani na dysk.
  if (req.method === 'POST' && path === '/v1/contact') {
    type = 'contact';
    const origin = String(req.headers.origin || '');
    if (origin) {
      let originHost = '';
      try { originHost = new URL(origin).host; } catch { originHost = ''; }
      if (!originHost || originHost !== String(req.headers.host || ''))
        return done(403, { error: 'bad_origin', message: 'Formularz działa tylko ze strony PilnujAuto.' });
    }
    if (!String(req.headers['content-type'] || '').toLowerCase().startsWith('application/json'))
      return done(415, { error: 'bad_content_type', message: 'Odśwież stronę i wyślij formularz ponownie.' });
    if (rateLimited(req, 'contact') || overLimit(hits, 'contact:global', Number(process.env.CONTACT_GLOBAL_RATE_LIMIT_PER_HOUR || 30)))
      return done(429, { error: 'rate_limited', message: 'Za dużo wiadomości z formularza. Odczekaj chwilę i spróbuj ponownie.' });
    const chunks = [];
    for await (const chunk of req) { bytes += chunk.length; if (bytes <= 16384) chunks.push(chunk); }
    if (bytes > 16384) return done(413, { error: 'too_large', message: 'Wiadomość jest za długa. Skróć ją i wyślij ponownie.' });
    let payload;
    try { payload = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch { return done(400, { error: 'bad_json', message: 'Odśwież stronę i wyślij formularz ponownie.' }); }
    // Honeypot: bot wypełnia ukryte pole — udajemy sukces, nic nie wysyłamy.
    if (isHoneypotFilled(payload))
      return done(200, { ok: true, message: 'Wiadomość wysłana. Dziękujemy!' });
    const checked = validateContactPayload(payload);
    if (!checked.ok)
      return done(400, { error: checked.error, message: checked.message, field: checked.field || null });
    const dedupeKey = crypto.createHash('sha256')
      .update(`${checked.value.email}\n${checked.value.category}\n${checked.value.message}`).digest('hex');
    const now = Date.now();
    for (const [key, at] of contactSeen) if (now - at > 600_000) contactSeen.delete(key);
    if (contactSeen.has(dedupeKey))
      return done(429, { error: 'duplicate', message: 'Ta wiadomość już do nas trafiła. Nie musisz wysyłać jej drugi raz.' });
    if (!contactMailer.configured)
      return done(503, { error: 'contact_mail_not_configured',
        message: 'Formularz chwilowo nie wysyła wiadomości. Napisz do nas na Facebooku PilnujAuto.' });
    try {
      await contactMailer.send(checked.value);
    } catch (e) {
      console.error(JSON.stringify({ t: new Date().toISOString(), path, contactError: String(e?.code || 'contact_send_failed') }));
      return done(502, { error: 'contact_send_failed',
        message: 'Nie udało się wysłać wiadomości. Spróbuj ponownie za chwilę albo napisz na Facebooku PilnujAuto.' });
    }
    contactSeen.set(dedupeKey, now);
    return done(200, { ok: true, transport: contactMailer.transport,
      message: checked.value.email
        ? 'Wiadomość wysłana. Dziękujemy — odpowiemy na podany e-mail.'
        : 'Wiadomość wysłana. Dziękujemy!' });
  }
  if (req.method === 'GET' && path === '/health') {
    return done(200, { ok: true, service: 'pilnujauto-scan', storage: 'none', consentVersion: CONSENT_VERSION,
      tokenRequired: false, installScan: true, vinDecode: true, partsAssistant: true, partsWebSearch: true, diagnosisChat: true, estimateText: true, fuelPrices: true, germanFuelPrices: tankerkoenigConfigured(), routePlanner: true, tomtomConfigured: tomtomConfigured(), googleWorkshops: true, googleWorkshopMap: true, workshopContact: true, googlePlacesConfigured: googlePlacesConfigured(), knowledgeBase: true, autokarma: autokarmaStatus(), knowledgeDrive: knowledgeDrive.status(), panelKnowledge: true, assistantKnowledgeTiers: true, proGuides: true, engineGuides: true, authorAuth: true, contactForm: true, contactMailConfigured: contactMailer.configured, contactMailTransport: contactMailer.transport, aiSaving: true, aiUsage: aiUsageSummary(), ...aiStatus() });
  }
  // Diagnostyka tokenu bez zdjęcia: APK sprawdza, czy wpisany token
  // zgadza się z APP_TOKEN na Renderze i czy klucz Gemini jest ustawiony.
  if (req.method === 'POST' && path === '/v1/ping') {
    const denied = authError(req, 'ai');
    if (denied) return done(denied.status, { error: denied.error });
    // Opcjonalny głęboki test: {testAi:true} sprawdza, czy główne AI
    // (Gemini, zapas Cloudflare) naprawdę działa (bez zdjęcia i danych).
    let testAi = false;
    try {
      const chunks = [];
      for await (const chunk of req) { bytes += chunk.length; if (bytes <= 4096) chunks.push(chunk); }
      testAi = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')?.testAi === true;
    } catch { /* pusty ping = sam token */ }
    const ai = testAi ? await pingAi() : {};
    return done(200, { ok: true, tokenOk: true, ...aiStatus(), ...ai });
  }

  // Licznik zużycia AI (Michał 2026-12-31): agregaty i ostatnie
  // wpisy z RAM, bez VIN, tablic i danych osobowych.
  if (req.method === 'GET' && path === '/v1/ai-usage') {
    const denied = authError(req, 'read');
    if (denied) return done(denied.status, { error: denied.error });
    return done(200, { ok: true, usage: aiUsageSummary(),
      recent: aiUsageRecent(50) });
  }
  if (req.method === 'POST' && path === '/v1/vin') {
    const denied = authError(req, 'ai');
    if (denied) return done(denied.status, { error: denied.error });
    const chunks = [];
    for await (const chunk of req) { bytes += chunk.length; if (bytes <= 4096) chunks.push(chunk); }
    let payload;
    try { payload = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch { return done(400, { error: 'bad_json' }); }
    const vin = String(payload.vin || '').trim().toUpperCase().replace(/\s/g, '');
    if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)) return done(400, { error: 'bad_vin' });
    // Marka/model z dowodu (Aztec) są pewniejsze niż dekodowanie VIN:
    // serwer ich nie zmienia, tylko uzupełnia rok i warianty silnika.
    const known = {
      make: String(payload.make || '').trim().slice(0, 40),
      model: String(payload.model || '').trim().slice(0, 60),
    };
    try {
      const testMode = MOCK || aiTestModeRequested(req);
      if (testMode) recordAiUsage({ task: 'vin', provider: 'mock', result: 'test-mode' });
      const { result: raw, model, provider } = testMode
        ? { result: mockResultFor('vin'), model: 'mock', provider: 'mock' }
        : await callAiText(vinPrompt(vin, known), false,
            { opts: { task: 'vin', userKey: installKey(req, 'vin') } });
      return done(200, { ok: true, result: validateVinResult(raw, vin, known), stored: false, model, provider });
    } catch (e) {
      const aiError = String(e?.message || 'ai_error').replace(/[^a-z0-9_]/gi, '').slice(0, 40);
      console.error(JSON.stringify({ t: new Date().toISOString(), path, aiError,
        geminiError: e?.geminiError, cloudflareError: e?.cloudflareError }));
      // AI padlo (limit/timeout), ale struktura VIN / dowod znaja auto:
      // zwracamy rozpoznanie deterministyczne zamiast bledu — inaczej
      // APK pokazuje tylko marke i rok (Michal 2026-12-26 16:54).
      const fallback = validateVinResult(
        { make: null, model: null, year: null, engineVariants: [], uncertain: [] },
        vin, known);
      if (fallback.make && fallback.model)
        return done(200, { ok: true, result: fallback, stored: false,
          model: 'vin-structure', provider: 'deterministic', aiUnavailable: true });
      return done(502, { error: 'ai_unavailable', aiError,
        ...(e?.geminiError ? { geminiError: e.geminiError } : {}),
        ...(e?.cloudflareError ? { cloudflareError: e.cloudflareError } : {}) });
    }
  }

  if (req.method === 'POST' && path === '/v1/parts') {
    const denied = authError(req, 'ai');
    if (denied) return done(denied.status, { error: denied.error });
    const chunks = [];
    for await (const chunk of req) { bytes += chunk.length; if (bytes <= 8192) chunks.push(chunk); }
    if (bytes > 8192) return done(413, { error: 'too_large' });
    let payload;
    try { payload = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch { return done(400, { error: 'bad_json' }); }
    const cleanIn = (v, max) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, max);
    const input = {
      query: cleanIn(payload.query, 300),
      make: cleanIn(payload.make, 40), model: cleanIn(payload.model, 60),
      year: Number.isFinite(Number(payload.year)) && payload.year ? Number(payload.year) : '',
      engine: cleanIn(payload.engine, 60), engineCode: cleanIn(payload.engineCode, 30),
      fuel: cleanIn(payload.fuel, 30), gearbox: cleanIn(payload.gearbox, 30),
      proUnlocked: payload.proUnlocked === true,
      expertUnlocked: payload.expertUnlocked === true,
    };
    if (!assistantFullKnowledge(input)) input.engineCode = '';
    if (input.query.length < 2) return done(400, { error: 'bad_query' });
    if (!assistantFullKnowledge(input)) {
      // Asystent części tylko w PRO (Michał 2026-12-27 01:18).
      return done(200, { ok: true, stored: false, model: 'tier', provider: 'tier',
        result: validatePartsResult({ partName: null, uncertain: true,
          interpretation: 'Asystent części AI jest tylko w PilnujAuto PRO. W wersji darmowej masz szybkie szukanie części i linki sklepów.',
          question: 'Odblokuj PilnujAuto PRO, żeby asystent dobrał część po objawach.',
          questionOptions: [] }) });
    }
    if (isBodyConstructionQuestion(input.query)) {
      return done(200, { ok: true, stored: false, model: 'rule', provider: 'rule',
        result: { ...validatePartsResult({ partName: null, uncertain: false,
          interpretation: bodyConstructionAnswer(input.query),
          whyThisPart: 'To pytanie o konstrukcję nadwozia, nie dobór części, więc nie pokazuję werdyktu produktu ani fraz sklepowych.',
          question: null, questionOptions: [] }),
          substitutes: [], webSearch: { status: 'no_results', queries: [], message: 'Pytanie o konstrukcję nadwozia — bez doboru części.' } } });
    }
    try {
      const testMode = MOCK || aiTestModeRequested(req);
      const knowledgeContext = testMode ? knowledgeContextFor(input)
        : await knowledgeContextForAsync(input);
      if (testMode) recordAiUsage({ task: 'parts', provider: 'mock', result: 'test-mode' });
      const { result: raw, model, provider } = testMode
        ? { result: mockResultFor('parts'), model: 'mock', provider: 'mock' }
        : await callAiText(partsPrompt({ ...input, knowledgeContext }),
            aiTaskPolicy('parts').strong,
            { opts: { task: 'parts', userKey: installKey(req, 'parts') } });
      const validated = validatePartsResult(raw);
      // Zamienniki z prawdziwego wyszukiwania internetowego, nie z modelu
      // językowego (Michał 2026-12-27 11:51). VIN nie trafia do zapytań.
      let web = { substitutes: [], webSearch: { status: 'no_results', queries: [], message: 'Brak pewnej części do wyszukania zamiennika.' } };
      if (validated.partName && !validated.uncertain) {
        const items = [validated.partName, ...validated.companionParts]
          .filter((item, index, all) => all.indexOf(item) === index).slice(0, 3);
        web = await searchPartsSubstitutes({
          input, items, knowledgeContext,
        });
      }
      return done(200, { ok: true,
        result: { ...validated, substitutes: web.substitutes, webSearch: web.webSearch },
        stored: false, model, provider });
    } catch (e) {
      const aiError = String(e?.message || 'ai_error').replace(/[^a-z0-9_]/gi, '').slice(0, 40);
      console.error(JSON.stringify({ t: new Date().toISOString(), path, aiError,
        geminiError: e?.geminiError, cloudflareError: e?.cloudflareError }));
      return done(502, { error: 'ai_unavailable', aiError,
        ...(e?.geminiError ? { geminiError: e.geminiError } : {}),
        ...(e?.cloudflareError ? { cloudflareError: e.cloudflareError } : {}) });
    }
  }

  // Kosztorys EXPERT z opisu usterki (Michał 2026-12-25): opis +
  // dane auta bez VIN/tablicy, wynik jak kosztorys ze zdjęć.
  if (req.method === 'POST' && path === '/v1/estimate-text') {
    const denied = authError(req, 'ai');
    if (denied) return done(denied.status, { error: denied.error });
    const chunks = [];
    for await (const chunk of req) { bytes += chunk.length; if (bytes <= 16384) chunks.push(chunk); }
    if (bytes > 16384) return done(413, { error: 'too_large' });
    let payload;
    try { payload = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch { return done(400, { error: 'bad_json' }); }
    const input = sanitizeEstimateTextInput(payload);
    if (input.description.length < 3)
      return done(400, { error: 'bad_description',
        message: 'Opisz usterkę, np. głośne koło dwumasowe, stuka na postoju i cichnie po wciśnięciu sprzęgła.' });
    if (input.expertUnlocked !== true) {
      // Kosztorys EXPERT tylko w pakiecie PRO + EXPERT.
      return done(200, { ok: true, stored: false, model: 'tier', provider: 'tier',
        result: { operations: [], uncertain: [], notes: [],
          summary: 'Kosztorys naprawy robi moduł EXPERT w pakiecie PRO + EXPERT (19,99 zł/mies.).' } });
    }
    try {
      const testMode = MOCK || aiTestModeRequested(req);
      if (testMode) recordAiUsage({ task: 'estimate-text', provider: 'mock', result: 'test-mode' });
      const { result, model, provider } = await handleEstimateText(input,
        { mock: testMode, userKey: installKey(req, 'estimate-text') });
      return done(200, { ok: true, result, stored: false, model, provider });
    } catch (e) {
      const aiError = String(e?.message || 'ai_error').replace(/[^a-z0-9_]/gi, '').slice(0, 40);
      console.error(JSON.stringify({ t: new Date().toISOString(), path, aiError,
        geminiError: e?.geminiError, cloudflareError: e?.cloudflareError }));
      return done(502, { error: 'ai_unavailable', aiError,
        ...(e?.geminiError ? { geminiError: e.geminiError } : {}),
        ...(e?.cloudflareError ? { cloudflareError: e.cloudflareError } : {}),
        message: AI_UNAVAILABLE_MESSAGE });
    }
  }

  if (req.method === 'POST' && path === '/v1/diagnosis-chat') {
    const denied = authError(req, 'ai');
    if (denied) return done(denied.status, { error: denied.error });
    const chunks = [];
    // Opis sprzedaży + fakty + uwaga przekraczały 16 KB po polsku,
    // serwer zwracał 413, a czat milczał (Michał 2026-12-27 12:04).
    for await (const chunk of req) { bytes += chunk.length; if (bytes <= 32768) chunks.push(chunk); }
    if (bytes > 32768) return done(413, { error: 'too_large' });
    let payload;
    try { payload = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch { return done(400, { error: 'bad_json' }); }
    const input = sanitizeDiagnosisChatInput(payload);
    if (!input.history.some((t) => t.role === 'user')) return done(400, { error: 'bad_history' });
    // Nigdy 502: przy padniętym AI handleDiagnosisChat zwraca
    // deterministyczną odpowiedź degraded, żeby APK nie spadała
    // do fallbacku offline, gdy serwer żyje.
    const testMode = MOCK || aiTestModeRequested(req);
    if (testMode) recordAiUsage({ task: 'diagnosis-chat', provider: 'mock', result: 'test-mode' });
    const { result, model, provider, degraded, aiError, fallbackFrom, fallbackError } =
      await handleDiagnosisChat(input,
        { mock: testMode, userKey: installKey(req, 'diagnosis-chat') });
    return done(200, { ok: true, result, stored: false, model, provider,
      ...(degraded ? { degraded: true, aiError } : {}),
      ...(fallbackFrom ? { fallbackFrom, fallbackError: fallbackError || '' } : {}) });
  }
  if (req.method !== 'POST' || path !== '/v1/scan') return done(404, { error: 'not_found' });
  const denied = authError(req, 'ai');
  if (denied)
    return done(denied.status, {
      error: denied.error,
      ...(denied.status === 429
        ? { message: 'Za dużo skanów. Spróbuj później albo wpisz dane ręcznie.' }
        : {}),
    });

  const chunks = [];
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > MAX_BODY) return done(413, { error: 'too_large', message: 'Zdjęcie jest za duże. Zrób je z mniejszą rozdzielczością.' });
    chunks.push(chunk);
  }

  let payload;
  try { payload = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { return done(400, { error: 'bad_json' }); }

  type = String(payload.type || '');
  if (!SCAN_TYPES[type]) return done(400, { error: 'unknown_type', types: Object.keys(SCAN_TYPES) });
  if (payload.consent !== true || payload.consentVersion !== CONSENT_VERSION) {
    return done(400, { error: 'consent_required', consentVersion: CONSENT_VERSION,
      message: 'Brak zgody na jednorazowe przetworzenie zdjęcia. Zdjęcie nie jest przechowywane.' });
  }
  // Cały panel zakupu jest PRO, ekspertyza ze zdjęć PRO + EXPERT
  // (Michał 2026-12-28 07:40): serwer nie woła AI bez pakietu,
  // także gdy aplikacja wyśle żądanie z pominięciem paywalla.
  const scanPro = payload.proUnlocked === true || payload.expertUnlocked === true;
  const scanContextRaw = String(payload.context || '');
  if ((type === 'purchase-document' || (type === 'registration' && scanContextRaw === 'Panel zakupu PRO')) && !scanPro) {
    return done(403, { error: 'pro_required', message: 'Panel Sprawdź auto przed zakupem jest tylko w PilnujAuto PRO.' });
  }
  if (type === 'element-state' && scanContextRaw.startsWith('Element oględzin przed zakupem') && payload.expertUnlocked !== true) {
    return done(403, { error: 'expert_required', message: 'Ekspertyza ze zdjęć przed zakupem jest tylko w pakiecie PRO + EXPERT.' });
  }
  if (type === 'auto-document' && payload.expertUnlocked !== true) return done(403, { error: 'expert_required', message: 'Skaner AI, który sam rozpoznaje typ zdjęcia albo dokumentu, jest tylko w pakiecie EXPERT.' }); const mimeType = String(payload.mimeType || 'image/jpeg');
  const mimeType = String(payload.mimeType || 'image/jpeg'); if (!['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(mimeType)) {
    return done(400, { error: 'bad_mime' });
  }
  const imageBase64 = String(payload.imageBase64 || '');
  // Kontekst tylko dla oceny stanu elementu: nazwa elementu z aplikacji
  // (np. „pasek osprzętu”), bez danych klienta; czyszczony i przycinany.
  const scanContext = type === 'element-state'
    ? String(payload.context || '').replace(/[^\p{L}\p{N} .,:;()\/-]/gu, ' ').slice(0, 200)
    : '';
  if (imageBase64.length < 100) return done(400, { error: 'no_image' });

  try {
    const testMode = MOCK || aiTestModeRequested(req);
    if (testMode) recordAiUsage({ task: `scan:${type}`, provider: 'mock', result: 'test-mode' });
    const { result: raw, model, provider, fallbackFrom, fallbackError } = testMode
      ? { result: mockResultFor('scan'),
          model: primaryProvider() === 'gemini' ? modelFor(type) : cloudflareModelFor(type),
          provider: 'mock' }
      : await callAi(type, mimeType, imageBase64, scanContext,
          { userKey: installKey(req, 'scan') });
    const result = validateResult(type, raw);
    return done(200, { ok: true, type, result, stored: false, model, provider,
      ...(fallbackFrom ? { fallbackFrom, fallbackError } : {}) });
  } catch (e) {
    // Tylko kod i komunikat błędu AI do diagnostyki (bez klucza i zdjęcia).
    // Gdy padły oba AI, aiError to kod głównego dostawcy (Gemini
    // z kluczem, bez klucza Cloudflare), kody obu idą osobno.
    const aiError = String(e?.message || 'ai_error').replace(/[^a-z0-9_]/gi, '').slice(0, 40);
    const aiDetail = cleanAiDetail(e?.detail);
    console.error(JSON.stringify({ t: new Date().toISOString(), path, type, aiError,
      geminiError: e?.geminiError, cloudflareError: e?.cloudflareError }));
    return done(502, { error: 'ai_unavailable', aiError, aiDetail,
      ...(e?.geminiError ? { geminiError: e.geminiError } : {}),
      ...(e?.cloudflareError ? { cloudflareError: e.cloudflareError } : {}),
      message: 'Nie udało się odczytać zdjęcia. Wpisz dane ręcznie — aplikacja nie zgaduje.' });
  } finally {
    // Jawne zwolnienie referencji do zdjęcia; nic nie trafia na dysk ani do bazy.
    payload.imageBase64 = '';
    chunks.length = 0;
  }
});

if (import.meta.url === `file://${process.argv[1]}`) {
  if (!MOCK && !cloudflareConfigured() && !geminiConfigured()) console.error('BRAK AI — ustaw GEMINI_API_KEY (główne) albo CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN (zapas), ewentualnie MOCK_AI=1 do testów.');
  if (!MOCK && cloudflareConfigured() && !geminiConfigured()) console.error('Brak GEMINI_API_KEY — głównym AI zostaje Cloudflare; przy limicie neuronów skany spadną na offline OCR.');
  if (!MOCK && geminiConfigured() && !cloudflareConfigured()) console.error('Gemini bez zapasu Cloudflare — przy limicie Gemini skany spadną na offline OCR.');
  if (!APP_TOKEN) console.error('BRAK APP_TOKEN — endpoint bez tokenu, tylko do testów lokalnych.');
  knowledgeDrive.start();
  server.listen(PORT, () => console.log(`pilnujauto-scan listening on ${PORT}, storage=none`));
}
