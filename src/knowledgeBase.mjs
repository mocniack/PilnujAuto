// Baza wiedzy o pojazdach PilnujAuto (Michał 2026-12-25).
//
// Fakty eksploatacyjne per model auta (marka, model, roczniki, kod
// silnika) z instrukcji obsługi wgranych/odczytanych przez aplikację:
// normy oleju, pojemności, płyny, ciśnienie opon, interwały. Aplikacja
// pyta bazę PRZED AI i przed pobieraniem instrukcji; gdy modelu brak,
// dotychczasowa ścieżka (instrukcja/AI) działa jak dotąd, a zweryfikowane
// fakty dopisują się tutaj dla kolejnych użytkowników tego modelu.
//
// Zasady:
// - tylko fakty i parametry, nigdy całe instrukcje ani długie fragmenty
//   tekstu producenta (limit długości każdego pola);
// - żadnych danych klientów: VIN, tablice i dokumenty są odrzucane
//   walidacją, do bazy trafia wyłącznie marka/model/rocznik/silnik;
// - każde pole ma źródło i datę wpisu; brak danych = brak pola,
//   aplikacja mówi „do sprawdzenia”, baza nie zgaduje.
// - facts.guideData (2026-12-25): dane konkretnego silnika do instrukcji
//   PRO generowanych z procedury ogólnej — per usługa pola
//   {wartość, źródło}; dana bez źródła nie wchodzi do bazy, a dane
//   innego kodu silnika nigdy nie trafiają do instrukcji (Z19DT ≠ Z19DTH).
//
// Trwałość: wpis startowy (seed) jest w repozytorium
// (knowledge-seed.json). Wpisy dopisane w czasie działania trzyma pamięć
// serwera i plik w katalogu danych, jeśli jest zapisywalny — na Renderze
// system plików jest ulotny, więc trwałą kopią jest eksport
// GET /v1/knowledge/export synchronizowany na Dysk Google Michała
// (folder „PilnujAuto — baza wiedzy o pojazdach”) i okresowo dopisywany
// do seeda w repozytorium. Serwer nie trzyma tokenów Dysku.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const SEED_PATH = join(here, 'knowledge-seed.json');
const DATA_PATH =
  process.env.PILNUJAUTO_KNOWLEDGE_PATH ||
  join(process.env.PILNUJAUTO_DATA_DIR || '/tmp/pilnujauto-data', 'knowledge.json');

// Limity długości pól (Michał 2026-12-29: „poprawiaj ten limit”):
// pola identyfikacyjne (marka, model, kod silnika, etykiety) zostają
// krótkie, a wartości faktów mogą być długie — opis zagrożenia
// smokiem olejowym ma 1436 znaków i przy limicie 160 znikał cały
// wpis. 3000 znaków to nadal fakt, nie fragment instrukcji.
const MAX_ID_LEN = 160;
const MAX_FACT_LEN = 3000;
const VIN_LIKE = /\b[A-HJ-NPR-Z0-9]{17}\b/i;
const PLATE_LIKE = /\b[A-Z]{2,3}\s?\d{4,5}\b/;

export function slug(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ł/g, 'l')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function cleanFact(value, maxLen = MAX_FACT_LEN) {
  if (typeof value !== 'string') return '';
  const text = value.replace(/\s+/g, ' ').trim();
  if (!text || text.length > maxLen) return '';
  if (VIN_LIKE.test(text) || PLATE_LIKE.test(text)) return '';
  return text;
}

/** Pole identyfikacyjne: marka, model, kod silnika, etykieta. */
function cleanId(value) {
  return cleanFact(value, MAX_ID_LEN);
}

/**
 * Dane silnika do instrukcji PRO: { usługa: { etykieta: {value, source} } }.
 * Każda dana musi mieć wartość i źródło — bez źródła nie wchodzi do bazy.
 */
function cleanGuideData(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [service, fields] of Object.entries(raw).slice(0, 20)) {
    const name = cleanId(service);
    if (!name || !fields || typeof fields !== 'object') continue;
    const cleaned = {};
    for (const [label, datum] of Object.entries(fields).slice(0, 12)) {
      const field = cleanId(label);
      if (!field || !datum || typeof datum !== 'object') continue;
      const value = cleanFact(datum.value);
      const source = cleanFact(datum.source);
      if (value && source) cleaned[field] = { value, source };
    }
    if (Object.keys(cleaned).length > 0) out[name] = cleaned;
  }
  return out;
}

function cleanRecord(record, maxKeys = 12) {
  const out = {};
  if (!record || typeof record !== 'object') return out;
  for (const [key, value] of Object.entries(record).slice(0, maxKeys)) {
    const name = cleanId(key);
    const fact = cleanFact(value);
    if (name && fact) out[name] = fact;
  }
  return out;
}

/**
 * Normalizuje i waliduje wpis bazy. Zwraca null, gdy wpis nie ma
 * marki/modelu albo nie zawiera żadnego faktu.
 */
export function normalizeEntry(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const make = cleanId(raw.make);
  const model = cleanId(raw.model);
  if (!make || !model) return null;
  const yearFrom = Number.isInteger(raw.yearFrom) ? raw.yearFrom : null;
  const yearTo = Number.isInteger(raw.yearTo) ? raw.yearTo : null;
  const year = Number.isInteger(raw.year) ? raw.year : null;
  const factsRaw = raw.facts && typeof raw.facts === 'object' ? raw.facts : raw;
  const oilRaw = factsRaw.oil && typeof factsRaw.oil === 'object' ? factsRaw.oil : {};
  const oil = {
    viscosity: cleanFact(oilRaw.viscosity),
    spec: cleanFact(oilRaw.spec),
    capacity: cleanFact(oilRaw.capacity),
  };
  const fluidsRaw =
    factsRaw.fluids && typeof factsRaw.fluids === 'object' ? factsRaw.fluids : {};
  const tyreRaw =
    factsRaw.tyrePressure && typeof factsRaw.tyrePressure === 'object'
      ? factsRaw.tyrePressure
      : {};
  const facts = {
    oil: oil.viscosity || oil.spec || oil.capacity ? oil : null,
    intervals: cleanRecord(factsRaw.intervals),
    fluids: {
      coolant: cleanFact(fluidsRaw.coolant),
      brakeFluid: cleanFact(fluidsRaw.brakeFluid),
      washerFluid: cleanFact(fluidsRaw.washerFluid),
    },
    tyrePressure: {
      front: cleanFact(tyreRaw.front),
      rear: cleanFact(tyreRaw.rear),
    },
    fuses: Array.isArray(factsRaw.fuses)
      ? factsRaw.fuses.map((fuse) => cleanFact(fuse)).filter(Boolean).slice(0, 20)
      : [],
    guideData: cleanGuideData(factsRaw.guideData),
  };
  const gearbox = cleanId(raw.gearbox ?? raw.transmission);
  const fuel = cleanId(raw.fuel);
  const powerKm =
    Number.isInteger(raw.powerKm) && raw.powerKm >= 30 && raw.powerKm <= 2000
      ? raw.powerKm
      : null;
  const hasFact =
    gearbox ||
    fuel ||
    powerKm ||
    facts.oil ||
    Object.keys(facts.intervals).length > 0 ||
    facts.fluids.coolant ||
    facts.fluids.brakeFluid ||
    facts.tyrePressure.front ||
    facts.fuses.length > 0 ||
    Object.keys(facts.guideData).length > 0;
  if (!hasFact) return null;
  return {
    make,
    model,
    yearFrom: yearFrom ?? year,
    yearTo: yearTo ?? year,
    engineCode: cleanId(raw.engineCode).toUpperCase(),
    engine: cleanId(raw.engine),
    // Same anonimowe fakty o aucie (Michał 2027-01-02): typ silnika
    // (engine/engineCode), rodzaj skrzyni, paliwo i moc wariantu.
    // Nigdy VIN, rejestracja, polisa, dokumenty ani dane właściciela
    // — normalizeEntry jest białą listą pól, reszta payloadu ginie.
    gearbox,
    fuel,
    powerKm,
    facts,
    source: cleanFact(raw.source) || 'instrukcja obsługi',
    sourceUrl:
      typeof raw.sourceUrl === 'string' && /^https:\/\//i.test(raw.sourceUrl)
        ? raw.sourceUrl.slice(0, 300)
        : '',
    updatedAt:
      typeof raw.updatedAt === 'string' && !Number.isNaN(Date.parse(raw.updatedAt))
        ? raw.updatedAt
        : new Date().toISOString(),
    contributions: Number.isInteger(raw.contributions) ? raw.contributions : 1,
  };
}

export function entryKey(entry) {
  return [
    slug(entry.make),
    slug(entry.model),
    entry.yearFrom ?? '',
    entry.yearTo ?? '',
    slug(entry.engineCode),
    slug(entry.gearbox || ''),
  ].join('|');
}

function yearMatches(entry, year) {
  if (!year) return true;
  if (entry.yearFrom && year < entry.yearFrom) return false;
  if (entry.yearTo && year > entry.yearTo) return false;
  return true;
}

/** Łączy fakty: uzupełnia braki, istniejących wartości nie nadpisuje. */
export function mergeEntries(existing, incoming) {
  const merged = JSON.parse(JSON.stringify(existing));
  const a = merged.facts;
  const b = incoming.facts;
  if (!a.oil && b.oil) a.oil = b.oil;
  else if (a.oil && b.oil) {
    for (const field of ['viscosity', 'spec', 'capacity'])
      if (!a.oil[field] && b.oil[field]) a.oil[field] = b.oil[field];
  }
  for (const [name, value] of Object.entries(b.intervals))
    if (!a.intervals[name]) a.intervals[name] = value;
  for (const field of ['coolant', 'brakeFluid', 'washerFluid'])
    if (!a.fluids[field] && b.fluids[field]) a.fluids[field] = b.fluids[field];
  for (const field of ['front', 'rear'])
    if (!a.tyrePressure[field] && b.tyrePressure[field])
      a.tyrePressure[field] = b.tyrePressure[field];
  for (const fuse of b.fuses) if (!a.fuses.includes(fuse)) a.fuses.push(fuse);
  a.guideData = a.guideData || {};
  for (const [service, fields] of Object.entries(b.guideData || {})) {
    a.guideData[service] = a.guideData[service] || {};
    for (const [label, datum] of Object.entries(fields))
      if (!a.guideData[service][label]) a.guideData[service][label] = datum;
  }
  if (!merged.engine && incoming.engine) merged.engine = incoming.engine;
  if (!merged.gearbox && incoming.gearbox) merged.gearbox = incoming.gearbox;
  if (!merged.fuel && incoming.fuel) merged.fuel = incoming.fuel;
  if (!merged.powerKm && incoming.powerKm) merged.powerKm = incoming.powerKm;
  merged.contributions = (merged.contributions || 1) + 1;
  merged.updatedAt = new Date().toISOString();
  return merged;
}

export class KnowledgeBase {
  constructor({ seedPath = SEED_PATH, dataPath = DATA_PATH } = {}) {
    this.entries = new Map();
    this.dataPath = dataPath;
    this.runtimeKeys = new Set();
    for (const [path, isRuntime] of [[seedPath, false], [dataPath, true]]) {
      try {
        const parsed = JSON.parse(readFileSync(path, 'utf8'));
        const list = Array.isArray(parsed) ? parsed : parsed.entries || [];
        for (const raw of list) {
          const entry = normalizeEntry(raw);
          if (!entry) continue;
          const key = entryKey(entry);
          this.entries.set(
            key,
            this.entries.has(key)
              ? mergeEntries(this.entries.get(key), entry)
              : entry,
        );
        if (isRuntime) this.runtimeKeys.add(key);
        }
      } catch {
        // Brak pliku = pusta baza startowa, nie błąd serwera.
      }
    }
  }

  replaceEntries(rawList) {
    if (!Array.isArray(rawList)) return 0;
    const next = new Map();
    for (const raw of rawList) {
      const entry = normalizeEntry(raw);
      if (!entry) continue;
      const key = entryKey(entry);
      next.set(key, next.has(key) ? mergeEntries(next.get(key), entry) : entry);
    }
    if (next.size === 0) return 0;
    for (const key of this.runtimeKeys) {
      const runtime = this.entries.get(key);
      if (!runtime) continue;
      next.set(key, next.has(key) ? mergeEntries(next.get(key), runtime) : runtime);
    }
    this.entries = next;
    this.persist();
    return next.size;
  }

  /**
   * Model auta z dowodu („Vectra”) ma pasować do wpisu bazy
   * („Vectra C”): równy slug albo prefiks na granicy myślnika.
   */
  modelMatches(entryModel, wantedModel) {
    const entry = slug(entryModel);
    const wanted = slug(wantedModel);
    return (
      entry === wanted ||
      entry.startsWith(`${wanted}-`) ||
      wanted.startsWith(`${entry}-`)
    );
  }

  /** Szuka wpisu dla auta; dokładny kod silnika ma pierwszeństwo. */
  find({ make, model, year, engineCode, gearbox }) {
    const wantedMake = slug(make);
    const wantedCode = slug(engineCode);
    const wantedGearbox = slug(gearbox || '');
    let fallback = null;
    for (const entry of this.entries.values()) {
      if (slug(entry.make) !== wantedMake) continue;
      if (!this.modelMatches(entry.model, model)) continue;
      if (!yearMatches(entry, year)) continue;
      if (wantedGearbox && slug(entry.gearbox || '') === wantedGearbox &&
          (!wantedCode || slug(entry.engineCode) === wantedCode)) return entry;
      if (wantedCode && slug(entry.engineCode) === wantedCode &&
          !wantedGearbox) return entry;
      if (wantedCode && slug(entry.engineCode) === wantedCode && !fallback)
        fallback = entry;
      if (!entry.engineCode && !fallback) fallback = entry;
      if (!wantedCode && !fallback) fallback = entry;
    }
    return fallback;
  }

  /**
   * Wpis wyłącznie dla tego kodu silnika (instrukcje generowane):
   * marka, model, rocznik w zakresie i DOKŁADNIE ten kod silnika.
   * Bez kodu albo z innym kodem zwraca null — dane innego silnika
   * (np. Z19DTH) nigdy nie wchodzą do instrukcji tego silnika (Z19DT).
   */
  findExactEngine({ make, model, year, engineCode }) {
    const wantedCode = slug(engineCode);
    if (!wantedCode) return null;
    for (const entry of this.entries.values()) {
      if (slug(entry.make) !== slug(make)) continue;
      if (!this.modelMatches(entry.model, model)) continue;
      if (!yearMatches(entry, year)) continue;
      if (slug(entry.engineCode) === wantedCode) return entry;
    }
    return null;
  }

  /** Dopisuje/uzupełnia wpis; zwraca zapisany wpis albo null. */
  contribute(raw) {
    const entry = normalizeEntry(raw);
    if (!entry) return null;
    const key = entryKey(entry);
    const saved = this.entries.has(key)
      ? mergeEntries(this.entries.get(key), entry)
      : entry;
    this.entries.set(key, saved);
    this.runtimeKeys.add(key);
    this.persist();
    return saved;
  }

  persist() {
    try {
      mkdirSync(dirname(this.dataPath), { recursive: true });
      writeFileSync(this.dataPath, JSON.stringify(this.exportJson(), null, 2));
    } catch {
      // Ulotny system plików: trwała kopia idzie eksportem na Dysk.
    }
  }

  exportJson() {
    return {
      name: 'PilnujAuto — baza wiedzy o pojazdach',
      exportedAt: new Date().toISOString(),
      entries: [...this.entries.values()].sort((a, b) =>
        entryKey(a).localeCompare(entryKey(b)),
      ),
    };
  }

  exportCsv() {
    const esc = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
    const rows = [
      [
        'marka', 'model', 'rocznik_od', 'rocznik_do', 'kod_silnika', 'silnik',
        'skrzynia', 'paliwo', 'moc_km',
        'olej_lepkosc', 'olej_norma', 'olej_pojemnosc', 'plyn_chlodniczy',
        'plyn_hamulcowy', 'cisnienie_przod', 'cisnienie_tyl', 'interwaly',
        'dane_instrukcji', 'zrodlo', 'zrodlo_url', 'aktualizacja',
      ].join(';'),
    ];
    for (const e of this.exportJson().entries) {
      rows.push(
        [
          e.make, e.model, e.yearFrom ?? '', e.yearTo ?? '', e.engineCode,
          e.engine, e.gearbox ?? '', e.fuel ?? '', e.powerKm ?? '',
          e.facts.oil?.viscosity ?? '', e.facts.oil?.spec ?? '',
          e.facts.oil?.capacity ?? '', e.facts.fluids.coolant,
          e.facts.fluids.brakeFluid, e.facts.tyrePressure.front,
          e.facts.tyrePressure.rear,
          Object.entries(e.facts.intervals)
            .map(([name, value]) => `${name}: ${value}`)
            .join(', '),
          Object.entries(e.facts.guideData || {})
            .flatMap(([service, fields]) =>
              Object.entries(fields).map(
                ([label, datum]) => `${service}/${label}: ${datum.value} (źródło: ${datum.source})`,
              ),
            )
            .join(', '),
          e.source, e.sourceUrl, e.updatedAt,
        ]
          .map(esc)
          .join(';'),
      );
    }
    return rows.join('\n') + '\n';
  }
}

export const knowledgeBase = new KnowledgeBase();

/**
 * Wpis bazy wiedzy jako kontekst promptu asystentów AI (Michał
 * 2026-12-27 00:50: asystenci dodani do każdego panelu mają mieć
 * odpowiednie połączenie z bazą wiedzy o aucie). Tylko fakty ze
 * źródłem, bez danych klienta; pusty wpis = pusty kontekst.
 */
export function formatKnowledgeContext(entry) {
  if (!entry) return '';
  const lines = [];
  const f = entry.facts || {};
  if (entry.engine) lines.push(`Typ silnika: ${entry.engine}`);
  if (entry.gearbox) lines.push(`Skrzynia biegów: ${entry.gearbox}`);
  if (entry.fuel) lines.push(`Paliwo: ${entry.fuel}`);
  if (entry.powerKm) lines.push(`Moc: ${entry.powerKm} KM`);
  if (f.oil) {
    const oil = [f.oil.viscosity, f.oil.spec, f.oil.capacity ? `pojemność ${f.oil.capacity}` : '']
      .filter(Boolean).join(', ');
    if (oil) lines.push(`Olej silnikowy: ${oil}`);
  }
  for (const [name, value] of Object.entries(f.intervals || {}))
    lines.push(`Interwał ${name}: ${value}`);
  if (f.fluids?.coolant) lines.push(`Płyn chłodniczy: ${f.fluids.coolant}`);
  if (f.fluids?.brakeFluid) lines.push(`Płyn hamulcowy: ${f.fluids.brakeFluid}`);
  if (f.fluids?.washerFluid) lines.push(`Płyn do spryskiwaczy: ${f.fluids.washerFluid}`);
  if (f.tyrePressure?.front || f.tyrePressure?.rear)
    lines.push(`Ciśnienie opon: przód ${f.tyrePressure.front || 'brak danych'}, tył ${f.tyrePressure.rear || 'brak danych'}`);
  for (const fuse of (f.fuses || []).slice(0, 10)) lines.push(`Bezpiecznik: ${fuse}`);
  for (const [service, fields] of Object.entries(f.guideData || {}))
    for (const [label, datum] of Object.entries(fields || {}))
      lines.push(`${service} / ${label}: ${datum.value} (źródło: ${datum.source})`);
  if (!lines.length) return '';
  const carName = [entry.make, entry.model, entry.engineCode ? `kod silnika ${entry.engineCode}` : '']
    .filter(Boolean).join(' ');
  return `Baza wiedzy PilnujAuto o tym aucie (${carName}, źródło: ${entry.source}):\n- ${lines.join('\n- ')}`;
}
