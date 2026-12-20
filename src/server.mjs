// PilnujAuto — serwer odczytu zdjęć BEZ przechowywania danych.
// - brak bazy danych, brak zapisu na dysk, zdjęcie tylko w RAM na czas zapytania
// - logi bez treści: tylko typ skanu, status, czas i rozmiar w KB
// - klucz AI tylko w zmiennych środowiskowych serwera
import http from 'node:http';
import crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { SCAN_TYPES, buildPrompt } from './prompts.mjs';
import { validateResult } from './validate.mjs';

const PORT = Number(process.env.PORT || 8080);
const MAX_BODY = Number(process.env.MAX_BODY_BYTES || 8 * 1024 * 1024);
const RATE_LIMIT = Number(process.env.RATE_LIMIT_PER_HOUR || 60);
const APP_TOKEN = process.env.APP_TOKEN || '';
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash-lite';
// Dokumenty z drobnymi numerami (dowód, polisy) czyta mocniejszy model:
// flash-lite gubił VIN/tablicę z obróconego zdjęcia dowodu i zwracał je
// jako niepewne/null, mimo poprawnego tokenu i połączenia.
const GEMINI_MODEL_STRONG = process.env.GEMINI_MODEL_STRONG || 'gemini-2.5-flash';
const STRONG_TYPES = new Set(['registration', 'policy', 'culprit-policy', 'policy-terms']);
const modelFor = (type) => (STRONG_TYPES.has(type) ? GEMINI_MODEL_STRONG : GEMINI_MODEL);
const MOCK = process.env.MOCK_AI === '1';
const CONSENT_VERSION = '2026-12-20';

// Strona wizytówka jest serwowana z tego samego procesu co API, żeby adres
// Rendera nie kończył się błędem 404. Lista jest zamknięta: serwer nigdy nie
// udostępnia plików spoza site/ ani ścieżek podanych przez użytkownika.
const STATIC_FILES = new Map([
  ['/', { file: 'index.html', type: 'text/html; charset=utf-8', cache: 'no-cache' }],
  ['/index.html', { file: 'index.html', type: 'text/html; charset=utf-8', cache: 'no-cache' }],
  ['/prywatnosc.html', { file: 'prywatnosc.html', type: 'text/html; charset=utf-8', cache: 'no-cache' }],
  ['/robots.txt', { file: 'robots.txt', type: 'text/plain; charset=utf-8', cache: 'public, max-age=3600' }],
  ['/assets/logo.png', { file: 'assets/logo.png', type: 'image/png', cache: 'public, max-age=86400' }],
  ['/favicon.ico', { file: 'assets/logo.png', type: 'image/png', cache: 'public, max-age=86400' }],
]);
const staticCache = new Map();

async function loadStaticFile(entry) {
  if (!staticCache.has(entry.file)) {
    const url = new URL(`../site/${entry.file}`, import.meta.url);
    staticCache.set(entry.file, await readFile(url));
  }
  return staticCache.get(entry.file);
}

// Licznik limitów tylko w RAM: klucz = skrót IP (nie adres), wartość = znaczniki czasu.
const hits = new Map();
function rateLimited(req) {
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  const key = crypto.createHash('sha256').update(ip + (process.env.RATE_SALT || '')).digest('hex').slice(0, 16);
  const now = Date.now();
  const list = (hits.get(key) || []).filter((t) => now - t < 3600_000);
  list.push(now);
  hits.set(key, list);
  if (hits.size > 10000) hits.clear();
  return list.length > RATE_LIMIT;
}

// APK działa w WebView z origin file:// (Origin: null), więc fetch
// z nagłówkiem Authorization wywołuje preflight OPTIONS. Bez CORS
// przeglądarka blokowała każdy skan i APK cicho spadał na offline OCR.
// Autoryzacja jest tokenem Bearer (bez cookies), więc ACAO * jest tu
// bezpieczne — token nadal jest wymagany do każdego skanu.
const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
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

async function callGemini(type, mimeType, imageBase64) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelFor(type)}:generateContent`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 45_000);
  try {
    const r = await fetch(url, {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': GEMINI_API_KEY },
      body: JSON.stringify({
        contents: [{ parts: [
          { text: buildPrompt(type) },
          { inline_data: { mime_type: mimeType, data: imageBase64 } },
        ] }],
        generationConfig: { responseMimeType: 'application/json', temperature: 0 },
      }),
    });
    if (!r.ok) throw new Error('ai_http_' + r.status);
    const data = await r.json();
    const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
    // Model czasem owija JSON w ```json ... ``` mimo responseMimeType.
    const cleaned = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    try { return JSON.parse(cleaned); }
    catch { throw new Error('ai_bad_json'); }
  } finally {
    clearTimeout(timer);
  }
}

// Głęboki test klucza Gemini bez zdjęcia i bez danych klienta: samo
// „klucz ustawiony” nie znaczy, że działa (billing, quota, model).
async function pingGemini() {
  if (MOCK) return { aiOk: true, model: GEMINI_MODEL_STRONG };
  if (!GEMINI_API_KEY) return { aiOk: false, aiError: 'ai_no_key' };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20_000);
  try {
    const r = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL_STRONG}:generateContent`,
      {
        method: 'POST',
        signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': GEMINI_API_KEY },
        body: JSON.stringify({
          contents: [{ parts: [{ text: 'Zwróć wyłącznie JSON: {"ok":true}' }] }],
          generationConfig: { responseMimeType: 'application/json', temperature: 0, maxOutputTokens: 32 },
        }),
      },
    );
    if (!r.ok) return { aiOk: false, aiError: 'ai_http_' + r.status, model: GEMINI_MODEL_STRONG };
    return { aiOk: true, model: GEMINI_MODEL_STRONG };
  } catch (e) {
    return { aiOk: false, aiError: e?.name === 'AbortError' ? 'ai_timeout' : 'ai_network', model: GEMINI_MODEL_STRONG };
  } finally {
    clearTimeout(timer);
  }
}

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
        'Referrer-Policy': 'no-referrer',
        'X-Frame-Options': 'DENY',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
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

  if (req.method === 'GET' && path === '/health') {
    return done(200, { ok: true, service: 'pilnujauto-scan', storage: 'none', consentVersion: CONSENT_VERSION,
      tokenRequired: Boolean(APP_TOKEN), aiConfigured: MOCK || Boolean(GEMINI_API_KEY),
      model: GEMINI_MODEL, documentModel: GEMINI_MODEL_STRONG });
  }
  // Diagnostyka tokenu bez zdjęcia: APK sprawdza, czy wpisany token
  // zgadza się z APP_TOKEN na Renderze i czy klucz Gemini jest ustawiony.
  if (req.method === 'POST' && path === '/v1/ping') {
    if (APP_TOKEN && req.headers.authorization !== `Bearer ${APP_TOKEN}`) {
      return done(401, { error: 'unauthorized', message: 'Token nie zgadza się z tokenem serwera.' });
    }
    // Opcjonalny głęboki test: {testAi:true} sprawdza, czy klucz Gemini
    // naprawdę działa na modelu dokumentów (bez zdjęcia i danych).
    let testAi = false;
    try {
      const chunks = [];
      for await (const chunk of req) { bytes += chunk.length; if (bytes <= 4096) chunks.push(chunk); }
      testAi = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')?.testAi === true;
    } catch { /* pusty ping = sam token */ }
    const ai = testAi ? await pingGemini() : {};
    return done(200, { ok: true, tokenOk: true, aiConfigured: MOCK || Boolean(GEMINI_API_KEY),
      model: GEMINI_MODEL, documentModel: GEMINI_MODEL_STRONG, ...ai });
  }
  if (req.method !== 'POST' || path !== '/v1/scan') return done(404, { error: 'not_found' });
  if (APP_TOKEN && req.headers.authorization !== `Bearer ${APP_TOKEN}`) return done(401, { error: 'unauthorized' });
  if (rateLimited(req)) return done(429, { error: 'rate_limited', message: 'Za dużo skanów. Spróbuj później albo wpisz dane ręcznie.' });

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
  const mimeType = String(payload.mimeType || 'image/jpeg');
  if (!['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(mimeType)) {
    return done(400, { error: 'bad_mime' });
  }
  const imageBase64 = String(payload.imageBase64 || '');
  if (imageBase64.length < 100) return done(400, { error: 'no_image' });

  try {
    const raw = MOCK
      ? { uncertain: [], notes: ['Tryb testowy MOCK_AI — brak prawdziwego odczytu.'] }
      : await callGemini(type, mimeType, imageBase64);
    const result = validateResult(type, raw);
    return done(200, { ok: true, type, result, stored: false, model: modelFor(type) });
  } catch (e) {
    // Tylko kod błędu AI do diagnostyki (bez klucza i bez treści zdjęcia).
    const aiError = String(e?.message || 'ai_error').replace(/[^a-z0-9_]/gi, '').slice(0, 40);
    console.error(JSON.stringify({ t: new Date().toISOString(), path, type, aiError }));
    return done(502, { error: 'ai_unavailable', aiError,
      message: 'Nie udało się odczytać zdjęcia. Wpisz dane ręcznie — aplikacja nie zgaduje.' });
  } finally {
    // Jawne zwolnienie referencji do zdjęcia; nic nie trafia na dysk ani do bazy.
    payload.imageBase64 = '';
    chunks.length = 0;
  }
});

if (import.meta.url === `file://${process.argv[1]}`) {
  if (!MOCK && !GEMINI_API_KEY) console.error('BRAK GEMINI_API_KEY — ustaw klucz płatnego Gemini API albo MOCK_AI=1 do testów.');
  if (!APP_TOKEN) console.error('BRAK APP_TOKEN — endpoint bez tokenu, tylko do testów lokalnych.');
  server.listen(PORT, () => console.log(`pilnujauto-scan listening on ${PORT}, storage=none`));
}
