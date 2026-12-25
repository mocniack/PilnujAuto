// Instrukcje PRO generowane pod konkretny silnik (Michał 2026-12-25):
// „Nie mozemy sami weryfikowac tych instrukcji dla kazdego auta
// z osobna” + „instrukcja musi byc dopasowana do konkretnego silnika.
// Z19DT rozni sie od Z19DTH”.
//
// Model: procedura ogólna zweryfikowana raz (proGuides.json, instrukcje
// bez appliesTo) + dane konkretnego silnika z bazy wiedzy o pojazdach
// (facts.guideData oraz fakty eksploatacyjne: olej, płyny, interwały).
// Każda dana silnika ma źródło zapisane przy danej; brak danej jest
// oznaczony w instrukcji wprost — aplikacja nie zgaduje momentów,
// ilości ani numerów części. Dane innego kodu silnika nigdy nie
// wchodzą do instrukcji: wpis bazy musi mieć dokładnie ten kod
// silnika (KnowledgeBase.findExactEngine), a rocznik musi mieścić się
// w zakresie wpisu, bo dane zależą od rocznika/VIN (warianty wg VIN są
// zapisane w treści danej, użytkownik potwierdza końcówkę VIN lokalnie
// — VIN nie trafia na serwer).
//
// Instrukcje ręcznie zweryfikowane pod model/silnik (24, w tym Vectra
// Z19DT i Freemont) zostają bez zmian i mają pierwszeństwo: dla usługi
// z ręczną instrukcją pasującą do auta generator zwraca jej id zamiast
// generować własną.

import { slug } from './knowledgeBase.mjs';

/**
 * Dane silnika oczekiwane przy usłudze. Etykiety muszą zgadzać się
 * z etykietami w facts.guideData bazy wiedzy; brak etykiety w bazie =
 * dana oznaczona w instrukcji jako brakująca. Usługi spoza tej listy
 * (np. rozrząd bez procedury ogólnej) nie są generowane.
 */
export const SERVICE_ENGINE_FIELDS = {
  olej: ['Olej', 'Filtr oleju', 'Moment korka spustowego'],
  'filtr-powietrza': ['Filtr powietrza'],
  'filtr-kabinowy': ['Filtr kabinowy'],
  akumulator: ['Akumulator'],
  'klocki-przod': ['Klocki przednie', 'Tarcza przednia', 'Momenty'],
  'klocki-tyl': ['Klocki tylne', 'Tarcza tylna', 'Momenty'],
  'tarcze-przod': ['Tarcza przednia', 'Klocki przednie', 'Momenty'],
  'tarcze-tyl': ['Tarcza tylna', 'Klocki tylne', 'Momenty'],
  'pasek-osprzetu': ['Pasek osprzętu', 'Momenty'],
  'filtr-paliwa': ['Filtr paliwa', 'Odpowietrzenie'],
  'plyn-hamulcowy': ['Płyn hamulcowy'],
  'plyn-chlodniczy': ['Płyn chłodniczy'],
  klimatyzacja: ['Czynnik klimatyzacji'],
  'piora-wycieraczek': ['Pióra wycieraczek'],
  rozrzad: ['Zestaw rozrządu z pompą wody', 'Moment napinacza rozrządu', 'Interwał paska wg rocznika'],
};

// Dane tej samej osi/zespołu zapisane przy pokrewnej usłudze też są
// danymi tego silnika (tarcze przód korzystają z danych klocków przód).
const SERVICE_DATA_ALIASES = {
  'tarcze-przod': ['klocki-przod'],
  'tarcze-tyl': ['klocki-tyl'],
  'klocki-przod': ['tarcze-przod'],
  'klocki-tyl': ['tarcze-tyl'],
};

function normalizeCode(code) {
  return slug(code).replace(/-/g, '');
}

/** Czy ręczna instrukcja modelowa pasuje do auta (marka/model/kod silnika). */
export function manualGuideForCar(guides, service, { make, model, engineCode }) {
  const code = normalizeCode(engineCode);
  return (
    guides.find((guide) => {
      if (guide.service !== service || !guide.appliesTo) return false;
      const makes = guide.appliesTo.makes || [];
      const models = guide.appliesTo.models || [];
      if (!makes.some((m) => slug(m) === slug(make))) return false;
      if (
        !models.some((m) => {
          const wanted = slug(m);
          const have = slug(model);
          return have === wanted || have.startsWith(`${wanted}-`);
        })
      )
        return false;
      const excluded = (guide.appliesTo.engineExcludeKeywords || []).some(
        (keyword) => code && normalizeCode(keyword) === code,
      );
      if (excluded) return false;
      const keywords = guide.appliesTo.engineKeywords || [];
      // Kod silnika w słowach kluczowych albo w zakresie instrukcji.
      if (code && keywords.some((k) => normalizeCode(k) === code)) return true;
      if (code && normalizeCode(guide.scope).includes(code)) return true;
      // Instrukcja modelowa bez kodu w dopasowaniu (np. rozrząd Freemonta
      // po „2.0 MultiJet”): pasuje po marce i modelu, jak w aplikacji.
      return !keywords.some((k) => /^[A-Za-z]{1,4}\d/.test(k));
    }) || null
  );
}

/** Fakty eksploatacyjne bazy jako dane silnika usługi (ze źródłem wpisu). */
function factDataForService(entry, service) {
  const data = {};
  const source = entry.source || 'baza wiedzy PilnujAuto';
  const facts = entry.facts || {};
  if (service === 'olej' && facts.oil) {
    const parts = [facts.oil.viscosity, facts.oil.spec, facts.oil.capacity]
      .filter(Boolean)
      .join(', ');
    if (parts) data['Olej'] = { value: parts, source };
  }
  if (service === 'plyn-chlodniczy' && facts.fluids?.coolant)
    data['Płyn chłodniczy'] = { value: facts.fluids.coolant, source };
  if (service === 'plyn-hamulcowy' && facts.fluids?.brakeFluid)
    data['Płyn hamulcowy'] = { value: facts.fluids.brakeFluid, source };
  for (const [name, value] of Object.entries(facts.intervals || {})) {
    if (slug(name).includes(slug(service).split('-')[0]))
      data[`Interwał: ${name}`] = { value, source };
  }
  return data;
}

/**
 * Składa instrukcję pod silnik: procedura ogólna + dane silnika.
 * Zwraca { generated: true, guide } albo { generated: false, reason,
 * manualGuideId? } — bez zgadywania brakujących danych.
 */
export function generateEngineGuide(guides, entry, car) {
  const { make, model, year, engineCode, service } = car;
  const manual = manualGuideForCar(guides, service, car);
  if (manual)
    return { generated: false, reason: 'manual_guide', manualGuideId: manual.id };
  const general = guides.find(
    (g) => g.service === service && !g.appliesTo && g.verification?.status === 'zweryfikowana',
  );
  if (!general)
    return { generated: false, reason: 'no_general_procedure' };
  if (!entry)
    return { generated: false, reason: 'no_engine_data' };
  // Twarda granica silnika: wpis bazy musi mieć dokładnie ten kod.
  if (normalizeCode(entry.engineCode) !== normalizeCode(engineCode))
    return { generated: false, reason: 'engine_code_mismatch' };

  const code = String(engineCode).trim().toUpperCase();
  const guideData = { ...factDataForService(entry, service) };
  for (const alias of SERVICE_DATA_ALIASES[service] || [])
    Object.assign(guideData, entry.facts?.guideData?.[alias] || {});
  Object.assign(guideData, entry.facts?.guideData?.[service] || {});
  const engineData = Object.entries(guideData).map(([label, datum]) => ({
    label,
    value: datum.value,
    source: datum.source,
  }));
  const expected = SERVICE_ENGINE_FIELDS[service] || [];
  const missingData = expected.filter(
    (label) =>
      !engineData.some(
        (d) => slug(d.label) === slug(label) || slug(d.label).startsWith(slug(label)),
      ),
  );

  const carLabel = `${make} ${model}${year ? ` ${year}` : ''} ${code}`;
  const dataCheckpoints = engineData.map(
    (d) => `Dane silnika ${code} — ${d.label}: ${d.value} (źródło: ${d.source})`,
  );
  const missingCheckpoints = missingData.map(
    (label) =>
      `Brak danej w bazie wiedzy: ${label} dla silnika ${code}. Sprawdź ją w instrukcji auta albo dokumentacji producenta przed pracą — aplikacja nie zgaduje tej wartości i nie bierze jej z innego silnika.`,
  );

  const guide = JSON.parse(JSON.stringify(general));
  guide.id = `gen-${service}-${slug(code)}`;
  guide.title = `${general.title} — ${carLabel}`;
  guide.subtitle = 'Procedura ogólna z danymi Twojego silnika z bazy wiedzy';
  guide.scope = `${carLabel} · wygenerowana pod kod silnika ${code}`;
  guide.appliesTo = {
    makes: [make],
    models: [model],
    engineKeywords: [code],
    engineExcludeKeywords: [],
  };
  guide.intro =
    `${general.intro} Dane konkretnego silnika ${code} (momenty, ilości, ` +
    `specyfikacje, części) pochodzą z bazy wiedzy PilnujAuto i mają źródło ` +
    `przy każdej danej w punktach krytycznych. Dane innego kodu silnika ` +
    `nie są używane; brakująca dana jest oznaczona wprost.`;
  guide.generated = true;
  guide.generatedForEngineCode = code;
  guide.engineData = engineData;
  guide.missingData = missingData;
  guide.verification = {
    ...general.verification,
    source:
      `Procedura ogólna zweryfikowana; dane silnika ${code} z bazy wiedzy ` +
      `PilnujAuto ze źródłem przy każdej danej` +
      (missingData.length ? `; brakujące dane oznaczone: ${missingData.join(', ')}` : ''),
    verifiedLabel:
      `Procedura ogólna zweryfikowana · dane silnika ${code} z bazy wiedzy ze źródłami` +
      (missingData.length ? ' · brakujące dane oznaczone w instrukcji' : ''),
    checklist: [
      ...general.verification.checklist,
      {
        label: 'Dane silnika dopasowane do kodu silnika, każda ze źródłem',
        done: true,
        source:
          `Wpis bazy wiedzy ${entry.make} ${entry.model} ${entry.engineCode} ` +
          `(${entry.source}); dane innego kodu silnika nie wchodzą do instrukcji` +
          (missingData.length
            ? `; brakujące dane oznaczone w instrukcji: ${missingData.join(', ')}`
            : ''),
      },
    ],
  };
  guide.full = {
    ...general.full,
    checkpoints: [
      ...dataCheckpoints,
      ...missingCheckpoints,
      ...(general.full?.checkpoints || []),
    ],
  };
  guide.checkpointsCount = guide.full.checkpoints.length;
  return { generated: true, guide };
}

/**
 * Wszystkie instrukcje generowane dla auta: po jednej na usługę
 * z procedurą ogólną, z pominięciem usług z ręczną instrukcją modelową
 * (ta ma pierwszeństwo i jest już na liście /v1/pro-guides).
 */
export function generateEngineGuides(guides, entry, car) {
  const services = [
    ...new Set(
      guides
        .filter((g) => !g.appliesTo && g.verification?.status === 'zweryfikowana')
        .map((g) => g.service),
    ),
  ];
  const generated = [];
  const manual = {};
  for (const service of services) {
    const result = generateEngineGuide(guides, entry, { ...car, service });
    if (result.generated) generated.push(result.guide);
    else if (result.reason === 'manual_guide') manual[service] = result.manualGuideId;
  }
  return { guides: generated, manual };
}
