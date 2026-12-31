// Oszczędzanie darmowych pul AI i licznik zużycia (Michał 2026-12-31:
// „Wdróż oszczędzanie limitów i licznik zużycia bez płatnego AI”).
//
// Zasady:
// - bez płatnego AI, bez karty, bez subskrypcji;
// - cache tylko w RAM, tylko dla zadań tekstowych (kosztorys, części,
//   rozmowa diagnozy) — NIGDY dla skanów dokumentów ani VIN, bo serwer
//   nie przechowuje danych klientów, polis ani dokumentów;
// - licznik bez VIN, tablic i danych osobowych: tylko typ zadania,
//   dostawca, model, tokeny, wynik i czas;
// - przy wyczerpanym limicie kolejka/ponowienie raz, potem jasny
//   komunikat niedostępności — bez zamieniania modelu w kółko.
import crypto from 'node:crypto';

const CACHE_TTL_MS = Number(process.env.AI_CACHE_TTL_MS || 12 * 3600_000);
const CACHE_MAX = Number(process.env.AI_CACHE_MAX || 200);
const MAX_CONCURRENT = Math.max(1, Number(process.env.AI_MAX_CONCURRENT || 2));
const USAGE_RING_MAX = 200;

// Limit długości odpowiedzi osobno dla typu zadania: model nie ma
// generować długich wyjaśnień tam, gdzie aplikacja potrzebuje
// krótkiego JSON-a. Mocny model tylko do kosztorysu, trudnej
// diagnozy i dyskusji o zakresie naprawy (decyzja z planu
// 2026-12-31); reszta idzie lekką trasą.
export const AI_TASK_POLICY = {
  'estimate-text': { strong: true, maxTokens: 3000, cacheable: true },
  'estimate-discussion': { strong: true, maxTokens: 2000, cacheable: true },
  'diagnosis-chat': { strong: false, maxTokens: 1200, cacheable: true },
  'sale-description': { strong: true, maxTokens: 3500, cacheable: false },
  parts: { strong: false, maxTokens: 1200, cacheable: true },
  vin: { strong: false, maxTokens: 800, cacheable: false },
  scan: { strong: false, maxTokens: 1500, cacheable: false },
  text: { strong: false, maxTokens: 1500, cacheable: false },
};
export const aiTaskPolicy = (task) =>
  AI_TASK_POLICY[task] || AI_TASK_POLICY.text;

// --- Licznik zużycia (tylko RAM, agregaty + ostatnie wpisy) ---
const usageRing = [];
const usageTotals = {
  calls: 0, ok: 0, errors: 0, cacheHits: 0, deduped: 0, queued: 0,
  testMode: 0, tokensIn: 0, tokensOut: 0, tokensEstimated: 0,
  byTask: {}, byProvider: {}, byModel: {}, byResult: {},
};
const bump = (map, key) => { map[key] = (map[key] || 0) + 1; };

// Tokeny: prawdziwe z odpowiedzi dostawcy, gdy je zwraca; inaczej
// szacunek ~4 znaki/token oznaczony jako estimated, żeby nie udawać
// pomiaru.
export function estimateTokens(text) {
  const len = String(text ?? '').length;
  return len ? Math.max(1, Math.ceil(len / 4)) : 0;
}
export function recordAiUsage(entry = {}) {
  const tokensIn = Number(entry.tokensIn) || 0;
  const tokensOut = Number(entry.tokensOut) || 0;
  const row = {
    t: new Date().toISOString(),
    task: String(entry.task || 'text').slice(0, 40),
    provider: String(entry.provider || 'unknown').slice(0, 30),
    model: String(entry.model || '').slice(0, 60),
    result: String(entry.result || 'ok').slice(0, 40),
    tokensIn, tokensOut,
    tokensEstimated: entry.tokensEstimated === true,
    ms: Math.max(0, Math.round(Number(entry.ms) || 0)),
    cacheHit: entry.cacheHit === true,
  };
  usageRing.push(row);
  if (usageRing.length > USAGE_RING_MAX) usageRing.shift();
  usageTotals.calls += 1;
  if (['ok', 'test-mode', 'deduped'].includes(row.result)) usageTotals.ok += 1;
  else usageTotals.errors += 1;
  if (row.cacheHit) usageTotals.cacheHits += 1;
  if (row.result === 'deduped') usageTotals.deduped += 1;
  if (row.result === 'test-mode') usageTotals.testMode += 1;
  usageTotals.tokensIn += tokensIn;
  usageTotals.tokensOut += tokensOut;
  if (row.tokensEstimated) usageTotals.tokensEstimated += 1;
  bump(usageTotals.byTask, row.task);
  bump(usageTotals.byProvider, row.provider);
  if (row.model) bump(usageTotals.byModel, row.model);
  bump(usageTotals.byResult, row.result);
  return row;
}
export function aiUsageSummary() {
  return {
    ...usageTotals,
    byTask: { ...usageTotals.byTask },
    byProvider: { ...usageTotals.byProvider },
    byModel: { ...usageTotals.byModel },
    byResult: { ...usageTotals.byResult },
    cacheEntries: aiCache.size,
    inFlight: inFlight.size,
    queuedNow: queueWaiters.length,
    sinceStart: true,
    storage: 'ram-only',
  };
}
export const aiUsageRecent = (limit = 50) =>
  usageRing.slice(-Math.min(USAGE_RING_MAX, Math.max(1, limit)));

// --- Cache identycznych zapytań tekstowych (tylko RAM) ---
// Klucz to skrót zadania + promptu: prompt zawiera auto i opis
// objawu, więc ten sam typ zadania, to samo auto i ten sam opis nie
// zużywają drugi raz limitu. Wynik kosztorysu/diagnozy i tak zostaje
// przy aucie w aplikacji jako osobna instancja; cache serwera tylko
// oszczędza wywołanie.
const aiCache = new Map();
export function aiCacheKey(task, prompt, strong = false) {
  return crypto.createHash('sha256')
    .update(`${task}\n${strong ? 'strong' : 'light'}\n${prompt}`)
    .digest('hex');
}
export function aiCacheGet(key) {
  const hit = aiCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL_MS) { aiCache.delete(key); return null; }
  // Odśwież kolejność LRU.
  aiCache.delete(key);
  aiCache.set(key, hit);
  return structuredClone(hit.value);
}
export function aiCacheSet(key, value) {
  aiCache.set(key, { at: Date.now(), value: structuredClone(value) });
  while (aiCache.size > CACHE_MAX) aiCache.delete(aiCache.keys().next().value);
}
export function aiCacheClear() { aiCache.clear(); }

// --- Deduplikacja kliknięć i kolejka ---
// Identyczne zapytanie w toku: drugie kliknięcie dołącza do tego
// samego wywołania zamiast wysyłać kolejną prośbę do dostawcy.
const inFlight = new Map();
export function dedupeInFlight(key, run) {
  const existing = inFlight.get(key);
  if (existing) {
    recordAiUsage({ task: 'dedupe', provider: 'server', result: 'deduped' });
    return existing;
  }
  const promise = Promise.resolve().then(run)
    .finally(() => { if (inFlight.get(key) === promise) inFlight.delete(key); });
  inFlight.set(key, promise);
  return promise;
}

// Jedno zapytanie w toku na użytkownika i funkcję: kolejne czeka
// w kolejce (serializacja), zamiast równolegle zjadać limit minutowy.
const userSlots = new Map();
export function withUserSlot(userKey, run) {
  if (!userKey) return run();
  const previous = userSlots.get(userKey) || Promise.resolve();
  const current = previous.catch(() => {}).then(run);
  const tracked = current.catch(() => {});
  userSlots.set(userKey, tracked);
  tracked.finally(() => {
    if (userSlots.get(userKey) === tracked) userSlots.delete(userKey);
  });
  return current;
}

// Globalna kolejka wywołań AI: najwyżej MAX_CONCURRENT naraz,
// reszta czeka FIFO zamiast uderzać w limit minutowy dostawcy.
let running = 0;
const queueWaiters = [];
export async function withAiQueue(run, { task = 'text' } = {}) {
  if (running >= MAX_CONCURRENT) {
    usageTotals.queued += 1;
    await new Promise((resolve) => queueWaiters.push(resolve));
  } else {
    running += 1;
  }
  try {
    return await run();
  } finally {
    const next = queueWaiters.shift();
    if (next) next(); // slot przechodzi na następnego z kolejki
    else running -= 1;
  }
}

// --- Krótki kontekst do modelu ---
// Do modelu idzie tylko potrzebny fragment: przy długim kontekście
// panelu wybieramy linie pasujące do pytania + początek, zamiast
// wysyłać całość przy każdym pytaniu.
export function trimContextForQuestion(context, question, maxChars = 7000) {
  const text = String(context ?? '');
  if (text.length <= maxChars) return text;
  const words = [...new Set(String(question ?? '').toLowerCase()
    .replace(/[^\p{L}\p{N} ]/gu, ' ').split(/\s+/)
    .filter((w) => w.length >= 4))];
  const lines = text.split('\n');
  const scored = lines.map((line, i) => {
    const low = line.toLowerCase();
    return { line, i, score: words.filter((w) => low.includes(w)).length };
  });
  const head = text.slice(0, 1500);
  const picked = scored.filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, 60).sort((a, b) => a.i - b.i)
    .map((x) => x.line).join('\n');
  const out = [head, picked].filter(Boolean).join('\n');
  return out.length <= maxChars ? out : out.slice(0, maxChars);
}
export const capKnowledgeContext = (text, maxChars = 3000) =>
  String(text ?? '').slice(0, maxChars);

// --- Tryb testowy z zapisanymi odpowiedziami ---
// Do sprawdzania interfejsu bez spalania dziennych pul: nagłówek
// X-PilnujAuto-Ai-Test: 1 albo MOCK_AI=1. Odpowiedzi są wyraźnie
// oznaczone jako testowe i liczone w liczniku jako test-mode.
export function aiTestModeRequested(req) {
  return String(req?.headers?.['x-pilnujauto-ai-test'] || '') === '1';
}
export function mockResultFor(task) {
  if (task === 'estimate-text') {
    return {
      operations: [{
        part: 'Koło dwumasowe', side: '', action: 'wymiana',
        name: 'Wymiana koła dwumasowego (tryb testowy)',
        hours: 5, partsPln: 1400, paintPln: 0,
        totalLowPln: 1800, totalHighPln: 2600,
        confidence: 'srednia',
        confidenceReason: 'Odpowiedź zapisana trybu testowego — nie jest prawdziwą wyceną.',
      }],
      summary: 'Tryb testowy: zapisana odpowiedź przykładowa, bez wywołania AI i bez zużycia limitu.',
      uncertain: [], notes: ['Tryb testowy MOCK_AI.'],
    };
  }
  if (task === 'parts') {
    return {
      partName: null, interpretation: 'Tryb testowy: zapisana odpowiedź przykładowa, bez wywołania AI.',
      whyThisPart: '', companionParts: [], fitWarnings: [],
      checkBeforeBuy: [], avoid: [], question: null,
      questionOptions: [], uncertain: true,
    };
  }
  if (task === 'diagnosis-chat' || task === 'estimate-discussion') {
    return {
      reply: 'Tryb testowy: zapisana odpowiedź przykładowa, bez wywołania AI i bez zużycia limitu.',
      action: 'none', question: null,
    };
  }
  if (task === 'vin') {
    return { make: null, model: null, year: null, engineVariants: [], uncertain: ['make', 'model', 'year'] };
  }
  return { uncertain: [], notes: ['Tryb testowy MOCK_AI — brak prawdziwego odczytu.'] };
}
