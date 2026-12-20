// Prompty odczytu. Zasada Michała: nigdy nie zgaduj. Niepewne pole = null
// i wpis na liście "uncertain". Dane właściciela (imię, adres, PESEL, telefon,
// e-mail) NIE są odczytywane ani zwracane, poza numerem polisy i tablicą
// sprawcy, które są potrzebne do odnalezienia sprawcy.
export const SCAN_TYPES = {
  registration: {
    label: 'Dowód rejestracyjny',
    fields: 'make, model, year, firstRegistrationDate (pole B, format YYYY-MM-DD), fuel, engineCapacityCm3 (P.1), enginePowerKw (P.2), vin (pole E, dokładnie 17 znaków), plate, inspectionValidUntil (data badania technicznego SKP), maxMassKg',
    extra: 'Data pierwszej rejestracji wyłącznie z pola B. Data wydania dowodu (pole I) nigdy nie jest datą pierwszej rejestracji. VIN wyłącznie jako samodzielny 17-znakowy token z pola E; seria i numer dowodu to nie VIN. Nie odczytuj danych właściciela.',
  },
  policy: {
    label: 'Polisa OC/AC (własna)',
    fields: 'insurer, policyNumber, validFrom, validTo, scope (OC, AC, OC+AC), plate, vin',
    extra: 'Nie odczytuj imienia, nazwiska, adresu, PESEL, telefonu ani e-maila ubezpieczającego.',
  },
  'policy-terms': {
    label: 'Warunki polisy OC/AC',
    fields: 'insurer, policyNumber, validFrom, validTo, oc: {present}, ac: {present, variant, sumInsured, ownContribution, integralFranchise, deductibleFranchise, partsDepreciation, fixedSum, discountProtection}, assistance: {present, replacementCar, replacementCarDays, towingLimitKm}, nnw: {present, sumInsured}, glass: {present, limit}, replacementCarVerdict, clauses: [{name, value, meaning}]',
    extra: 'OC i AC analizuj osobno. Pojazd zastępczy z własnej polisy oddziel od pojazdu zastępczego z OC sprawcy. Brak zapisu w dokumencie = null i uncertain, nigdy „nie przysługuje”. Każdą wartość oprzyj na widocznym zapisie. Nie odczytuj danych osobowych ubezpieczającego.',
  },
  'culprit-policy': {
    label: 'Polisa sprawcy',
    fields: 'insurer, policyNumber, plate, validFrom, validTo',
    extra: 'To dane krytyczne do odnalezienia sprawcy: numer polisy i tablicę przepisz znak po znaku tylko, gdy są jednoznaczne. Przy jakiejkolwiek wątpliwości null i uncertain. Nie odczytuj imienia, adresu ani PESEL sprawcy.',
  },
  'oil-sticker': {
    label: 'Naklejka wymiany oleju',
    fields: 'serviceDate (YYYY-MM-DD), mileageKm, oilType, nextMileageKm, nextDate, filtersChanged: {oil, fuel, cabin, air} (true tylko przy wyraźnie odhaczonym polu, false przy pustym, null przy niepewnym)',
    extra: 'Sprawdź sekcję WYMIENIONE FILTRY i odczytaj każde odhaczone pole. Następna wymiana to nie przebieg wymiany.',
  },
  'element-sticker': {
    label: 'Naklejka/kartka serwisowa elementu',
    fields: 'serviceDate (YYYY-MM-DD), mileageKm, nextMileageKm, nextDate, detail, filtersChanged: {oil, fuel, cabin, air}',
    extra: 'Jeśli naklejka dotyczy innego elementu niż oczekiwany, wpisz to w uncertain zamiast zgadywać daty.',
  },
  invoice: {
    label: 'Faktura/paragon warsztatowy',
    fields: 'serviceDate (YYYY-MM-DD), mileageKm, amountPln, items: [{name, amountPln}], filtersChanged: {oil, fuel, cabin, air}',
    extra: 'Nie odczytuj danych klienta ani warsztatu poza nazwami usług i kwotami.',
  },
  odometer: {
    label: 'Licznik przebiegu',
    fields: 'mileageKm (pełna liczba kilometrów, bez ucinania cyfr)',
    extra: 'Połącz cyfry w jednej linii. Jeśli pierwsza cyfra jest niepewna albo odczyt mógł zgubić cyfrę, zwróć null i uncertain. Przebieg dzienny (trip) to nie przebieg całkowity.',
  },
  nameplate: {
    label: 'Tabliczka znamionowa',
    fields: 'paintCode, colorName, paintType, trim, vin',
    extra: 'Kod lakieru tylko, gdy jest wyraźnie oznaczony; nie zgaduj kodu z koloru.',
  },
  'warning-light': {
    label: 'Kontrolka na desce rozdzielczej',
    fields: 'lights: [{name, color, meaning, urgency}]',
    extra: 'Nazwij tylko kontrolki faktycznie świecące na zdjęciu.',
  },
  damage: {
    label: 'Uszkodzenie pojazdu',
    fields: 'damagedParts: [{part, side, severity}], description',
    extra: 'Strona lewa/prawa z perspektywy kierowcy siedzącego w aucie. Przy niepewności strony wpisz null.',
  },
  form: {
    label: 'Zdjęcie do formularza',
    fields: 'fields: [{label, value}]',
    extra: 'Odczytaj tylko pola widoczne na zdjęciu, bez danych osobowych.',
  },
};

export function buildPrompt(type) {
  const spec = SCAN_TYPES[type];
  return [
    'Jesteś precyzyjnym odczytem dokumentów samochodowych dla aplikacji PilnujAuto.',
    `Typ dokumentu: ${spec.label}.`,
    `Zwróć wyłącznie JSON o polach: ${spec.fields}, uncertain: [nazwy pól niepewnych], notes: [krótkie uwagi po polsku].`,
    'Nigdy nie zgaduj. Pole nieczytelne, nieobecne albo wątpliwe = null i nazwa pola w uncertain.',
    spec.extra,
    'Nie zwracaj żadnego tekstu poza JSON.',
  ].join('\n');
}
