// Walidacja wyniku AI po stronie serwera. Błędna wartość = null + uncertain,
// nigdy poprawianie „na oko”. Wyjątek: jednoznaczne normalizacje formatu
// (I/O/Q w VIN, data dzień.miesiąc.rok, kod paliwa P.3) zachowują wartość
// i oznaczają pole jako uncertain do sprawdzenia z dokumentem.
// Terminologia błotnik/nadkole: korozja przy kołach to zawsze rant błotnika
// (zewnętrzny element nadwozia); nadkole wewnętrzne to plastikowa osłona
// pod błotnikiem — pęknięta/brakująca/źle zamocowana, nigdy skorodowana.
export function fixBodyTerminology(text) {
  if (typeof text !== 'string') return text;
  const cap = (m, s) => (m[0] === m[0].toUpperCase() ? s[0].toUpperCase() + s.slice(1) : s);
  return text
    .replace(/\b(rant|ranty|rantu|rantem|rantach|rantom|rantów|rantami)\s+nadkol(?:a|e|i|u|em|ach|om)\b(?!\s+wewnętrzn)/gi, (m, rant) => {
      const plural = /^(ranty|rantach|rantom|rantów|rantami)$/i.test(rant);
      return cap(m, `${rant.toLowerCase()} ${plural ? 'błotników' : 'błotnika'}`);
    })
    .replace(/\b(korozj[a-ząćęłńóśźż]*|rdz[a-ząćęłńóśźż]*)\s+nadkol(a|i|e|u|em|ach|om)\b(?!\s+wewnętrzn)/gi, (m, noun, end) => cap(m, `${noun.toLowerCase()} ${/^(i|ach|om)$/.test(end.toLowerCase()) ? 'rantów błotników' : 'rantu błotnika'}`))
    .replace(/\b(korozj[a-ząćęłńóśźż]*|rdz[a-ząćęłńóśźż]*)\s+(na|przy|w)\s+nadkol(u|ach)\b/gi, (m, noun, prep, end) => cap(m, `${noun.toLowerCase()} ${prep.toLowerCase()} ${end.toLowerCase() === 'ach' ? 'rantach błotników' : 'rancie błotnika'}`))
    .replace(/\bskorodowan[a-ząćęłńóśźż]*\s+nadkol(e|a|i|u)\b(?!\s+wewnętrzn)/gi, (m, end) => cap(m, /^(a|i)$/.test(end.toLowerCase()) ? 'skorodowane ranty błotników' : 'skorodowany rant błotnika'))
    .replace(/\bnadkol(e|a|i)\s+(jest\s+|są\s+)?skorodowan[a-ząćęłńóśźż]*/gi, (m, end, be) => {
      const plural = /^(a|i)$/.test(end.toLowerCase());
      return cap(m, plural ? `ranty błotników ${be ? 'są ' : ''}skorodowane` : `rant błotnika ${be ? 'jest ' : ''}skorodowany`);
    })
    .replace(/\bnadkol(e|a)\s+koroduj(e|ą)/gi, (m, end) => cap(m, end.toLowerCase() === 'a' ? 'ranty błotników korodują' : 'rant błotnika koroduje'))
    .replace(/\bnadkol(e|a)\s+z\s+korozją/gi, (m, end) => cap(m, end.toLowerCase() === 'a' ? 'ranty błotników z korozją' : 'rant błotnika z korozją'));
}

const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function cleanDate(v) {
  if (typeof v !== 'string') return null;
  let s = v.trim();
  const pl = s.match(/^(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{4})$/);
  if (pl) s = `${pl[3]}-${pl[2].padStart(2, '0')}-${pl[1].padStart(2, '0')}`;
  if (!DATE_RE.test(s)) return null;
  const d = new Date(s + 'T00:00:00Z');
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s ? null : s;
}
function cleanNumber(v, min, max) {
  const n = typeof v === 'string' ? Number(v.replace(/[^\d.]/g, '')) : v;
  return typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max ? n : null;
}
const FUEL_MAP = {
  D: 'Diesel', DIESEL: 'Diesel', 'OLEJ NAPĘDOWY': 'Diesel', 'OLEJ NAPEDOWY': 'Diesel',
  P: 'Benzyna', BENZYNA: 'Benzyna', PETROL: 'Benzyna',
  LPG: 'Benzyna + LPG', 'P+LPG': 'Benzyna + LPG', 'BENZYNA + LPG': 'Benzyna + LPG',
  'P/EE': 'Hybryda', HYBRYDA: 'Hybryda', HYBRID: 'Hybryda',
  EE: 'Elektryczny', ELEKTRYCZNY: 'Elektryczny', ELECTRIC: 'Elektryczny',
};


// Nazwy pól z kodu nigdy nie wychodzą do użytkownika w tekstach AI
// (Michał 2026-12-26: „pisze niezrozumiale Nextdat i inne frazy z kodu”).
const FIELD_LABELS_PL = {
  serviceDate: 'data wymiany', mileageKm: 'przebieg przy wymianie',
  nextMileageKm: 'przebieg następnej wymiany', nextDate: 'data następnej wymiany',
  detail: 'szczegół/opis', oilType: 'rodzaj oleju',
  filtersChanged: 'wymienione filtry', amountPln: 'kwota',
  insurer: 'towarzystwo ubezpieczeniowe', policyNumber: 'numer polisy',
  plate: 'numer rejestracyjny', registrationPlate: 'numer rejestracyjny',
  validFrom: 'początek ochrony', validTo: 'koniec ochrony', scope: 'zakres polisy',
  firstRegistrationDate: 'data pierwszej rejestracji',
  inspectionValidUntil: 'ważność badania technicznego',
  engineCapacityCm3: 'pojemność silnika', enginePowerKw: 'moc silnika',
  paintCode: 'kod lakieru', colorName: 'nazwa koloru', paintType: 'typ lakieru',
  trim: 'kod wykończenia wnętrza', liters: 'ilość paliwa',
  pricePerLiter: 'cena za litr', totalCost: 'kwota do zapłaty',
  averageConsumption: 'średnie spalanie', fuelType: 'rodzaj paliwa',
  verdict: 'ocena stanu', severity: 'ocena korozji',
};
export function polishFieldNames(text) {
  let out = String(text ?? '');
  for (const [field, label] of Object.entries(FIELD_LABELS_PL)) {
    out = out.replace(new RegExp(`\\b${field}\\b`, 'g'), label);
  }
  return out;
}

// Kosztorys: AI czasem podaje liczby jako tekst (0,5 albo 150-300 zł) albo
// tylko widełki totalLowPln/totalHighPln bez godzin i części. Takiej operacji
// nie wolno odrzucać — inaczej konkretny objaw (klimatyzacja nie chłodzi,
// kompresor się nie włącza, ubytek czynnika) kończy się pustym kosztorysem.
// Dla dolnych widełek bierzemy mniejszą liczbę z tekstu, dla górnych większą.
function estimateNumber(value, min, max, pick = 'first') {
  let n = null;
  if (typeof value === 'number' && Number.isFinite(value)) n = value;
  else if (typeof value === 'string') {
    const nums = [];
    let cur = '';
    for (const ch of value.split(' ').join('')) {
      if ((ch >= '0' && ch <= '9') || ((ch === ',' || ch === '.') && cur)) cur += ch === ',' ? '.' : ch;
      else if (cur) { nums.push(Number(cur)); cur = ''; }
    }
    if (cur) nums.push(Number(cur));
    const ok = nums.filter(Number.isFinite);
    if (ok.length) n = pick === 'min' ? Math.min(...ok) : pick === 'max' ? Math.max(...ok) : ok[0];
  }
  if (n === null || n < min || n > max) return null;
  return Math.round(n * 100) / 100;
}

export function validateResult(type, raw) {
  const out = raw && typeof raw === 'object' ? { ...raw } : {};
  const uncertain = new Set(Array.isArray(out.uncertain) ? out.uncertain.map(String) : []);
  const flag = (field) => { out[field] = null; uncertain.add(field); };

  // Dane osobowe nigdy nie wychodzą z serwera, nawet gdyby model je zwrócił.
  for (const k of ['owner', 'ownerName', 'name', 'surname', 'address', 'pesel', 'phone', 'email', 'insuredName']) {
    delete out[k];
  }

  if ('vin' in out) {
    const rawVin = typeof out.vin === 'string' ? out.vin.toUpperCase().replace(/[\s-]/g, '') : null;
    // VIN nigdy nie zawiera I/O/Q: taki znak to cyfra 1/0. Zachowujemy
    // odczyt i oznaczamy do sprawdzenia zamiast kasować cały numer.
    const vin = rawVin ? rawVin.replace(/I/g, '1').replace(/[OQ]/g, '0') : null;
    if (vin && VIN_RE.test(vin)) {
      out.vin = vin;
      if (vin !== rawVin) uncertain.add('vin');
    } else flag('vin');
  }
  if ('plate' in out && out.plate != null) {
    const plate = String(out.plate).toUpperCase().replace(/[\s-]/g, '');
    if (/^[A-Z0-9]{4,10}$/.test(plate) && /\d/.test(plate)) out.plate = plate;
    else flag('plate');
  }
  if ('fuel' in out && out.fuel != null) {
    const fuel = FUEL_MAP[String(out.fuel).trim().toUpperCase()];
    if (fuel) out.fuel = fuel; else flag('fuel');
  }
  for (const f of ['firstRegistrationDate', 'inspectionValidUntil', 'validFrom', 'validTo', 'serviceDate', 'nextDate']) {
    if (f in out && out[f] != null) {
      const d = cleanDate(out[f]);
      if (d) out[f] = d; else flag(f);
    }
  }
  if (type === 'registration' && out.firstRegistrationDate && out.inspectionValidUntil
      && out.inspectionValidUntil <= out.firstRegistrationDate) {
    flag('inspectionValidUntil');
  }
  for (const [f, min, max] of [['mileageKm', 0, 3000000], ['nextMileageKm', 0, 3000000],
      ['engineCapacityCm3', 300, 10000], ['enginePowerKw', 10, 1500], ['year', 1950, 2100]]) {
    if (f in out && out[f] != null) {
      const n = cleanNumber(out[f], min, max);
      if (n == null) flag(f); else out[f] = Math.round(n);
    }
  }
  if (out.mileageKm != null && out.nextMileageKm != null && out.nextMileageKm <= out.mileageKm) {
    flag('nextMileageKm');
  }
  if (type === 'estimate') {
    // Kosztorys EXPERT: tylko operacje z nazwą i sensownymi liczbami;
    // absurdalne kwoty/czasy odrzucamy zamiast pokazywać użytkownikowi.
    const ops = Array.isArray(out.operations) ? out.operations : [];
    const foldPl = (v) => String(v ?? '').toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l').trim();
    out.operations = ops
      .map((op) => {
        if (!op || typeof op !== 'object') return null;
        const part = fixBodyTerminology(String(op.part || '').trim().slice(0, 120));
        const sideRaw = foldPl(op.side);
        const side = sideRaw.startsWith('lew') ? 'lewa'
          : sideRaw.startsWith('praw') ? 'prawa' : '';
        const name = fixBodyTerminology(String(op.name || op.title || op.operation || '').trim().slice(0, 160))
          || (part ? `${part}${side ? ` (strona ${side})` : ''}` : '');
        if (!name) return null;
        const actionRaw = foldPl(op.action);
        const action = actionRaw.startsWith('wymian') ? 'wymiana'
          : actionRaw.startsWith('lakier') ? 'lakierowanie' : 'naprawa';
        const hours = estimateNumber(op.hours, 0, 80);
        let partsPln = estimateNumber(op.partsPln, 0, 200000);
        const paintPln = estimateNumber(op.paintPln, 0, 100000);
        let totalLowPln = estimateNumber(op.totalLowPln ?? op.lowPln ?? op.priceLowPln, 0, 500000, 'min');
      let totalHighPln = estimateNumber(op.totalHighPln ?? op.highPln ?? op.priceHighPln, 0, 500000, 'max');
      const declaredTotalPln = estimateNumber(op.totalPln ?? op.costPln ?? op.pricePln, 0, 500000);
      if (hours == null && partsPln == null && paintPln == null && totalLowPln == null && totalHighPln == null && declaredTotalPln == null) return null;
        // Operacja tylko z widełkami (typowe dla diagnostyki klimatyzacji):
      // środek widełek jest sumą, reszta po robociźnie i lakierze to części/materiały.
      if (partsPln == null && (declaredTotalPln != null || totalLowPln != null || totalHighPln != null)) {
        const targetPln = declaredTotalPln ?? Math.round(((totalLowPln ?? totalHighPln) + (totalHighPln ?? totalLowPln)) / 2);
        partsPln = Math.max(0, targetPln - (hours ?? 0) * 150 - (paintPln ?? 0));
      }
      const total = (hours ?? 0) * 150 + (partsPln ?? 0) + (paintPln ?? 0);
        const confRaw = foldPl(op.confidence);
        const confidence = confRaw.startsWith('wysok') ? 'wysoka'
          : confRaw.startsWith('nisk') ? 'niska' : 'srednia';
        // Widełki: sensowne, obejmują sumę pozycji i węższe niż 2×;
        // inaczej liczymy je z pewności zamiast pokazywać absurd.
        // totalLowPln/totalHighPln policzone wyżej przez estimateNumber
        if (!(totalLowPln > 0 && totalHighPln > totalLowPln
            && totalHighPln < totalLowPln * 2
            && totalLowPln <= total && total <= totalHighPln)) {
          const [fLow, fHigh] = confidence === 'wysoka' ? [0.9, 1.1]
            : confidence === 'niska' ? [0.8, 1.45] : [0.85, 1.25];
          totalLowPln = Math.round(total * fLow);
          totalHighPln = Math.round(total * fHigh);
        }
        return {
          part: part || name,
          side,
          action,
          name,
          hours: hours ?? 0,
          partsPln: partsPln ?? 0,
          paintPln: paintPln ?? 0,
          totalLowPln,
          totalHighPln,
          confidence,
          confidenceReason: String(op.confidenceReason || '').trim().slice(0, 200),
        };
      })
      .filter(Boolean)
      .slice(0, 20);
    if (typeof out.summary !== 'string') out.summary = '';
    out.summary = fixBodyTerminology(out.summary).slice(0, 1000);
  }
  if (type === 'fuel-receipt' || type === 'trip-computer') {
    // Spalanie paliwa: absurdalne odczyty = null + uncertain,
    // użytkownik wpisze ręcznie zamiast dostać zgadniętą liczbę.
    for (const [f, min, max] of [['liters', 0.1, 500], ['pricePerLiter', 0.5, 30],
        ['totalCost', 1, 5000], ['averageConsumption', 1, 60]]) {
      if (f in out && out[f] != null) {
        const n = cleanNumber(out[f], min, max);
        if (n == null) flag(f); else out[f] = n;
      }
    }
    if ('date' in out && out.date != null) {
      const d = cleanDate(out.date);
      if (d) out.date = d; else flag('date');
    }
    if (typeof out.fuelType === 'string') out.fuelType = out.fuelType.slice(0, 40);
  }
  if (type === 'vehicle-history') {
    // Raport Historii pojazdu (Michał 2026-12-25: asystent ma czytać
    // CAŁY raport, wszystkie strony — aplikacja łączy strony, serwer
    // waliduje każdą stronę osobno). Błędna wartość = null/„nie-widac”
    // + uncertain, nigdy zgadywanie; dane osobowe właścicieli nie
    // wychodzą z serwera (kasowane wyżej i w opisach szkód).
    out.found = out.found === true;
    if (typeof out.registrationPlate === 'string') {
      const plate = out.registrationPlate.toUpperCase().replace(/[\s-]/g, '');
      if (/^[A-Z0-9]{4,10}$/.test(plate) && /\d/.test(plate)) out.registrationPlate = plate;
      else flag('registrationPlate');
    } else if ('registrationPlate' in out) flag('registrationPlate');
    for (const f of ['reportDate', 'ocValidUntil']) {
      if (f in out && out[f] != null) {
        const d = cleanDate(out[f]);
        if (d) out[f] = d; else flag(f);
      }
    }
    for (const f of ['ownersCount', 'registrationsCount', 'ownerChangesCount']) {
      if (f in out && out[f] != null) {
        const n = cleanNumber(out[f], 0, 100);
        if (n == null) flag(f); else out[f] = Math.round(n);
      }
    }
    for (const f of ['stolen', 'deregistered', 'significantDamage']) {
      if (!['tak', 'nie', 'nie-widac'].includes(out[f])) out[f] = 'nie-widac';
    }
    if (!['osoba-prywatna', 'firma', 'organizacja', ''].includes(out.ownerType)) {
      out.ownerType = '';
    }
    const cleanDates = (v, max) => [...new Set(
      (Array.isArray(v) ? v : []).map(cleanDate).filter(Boolean),
    )].sort().slice(0, max);
    out.registrationDates = cleanDates(out.registrationDates, 30);
    out.disposalDates = cleanDates(out.disposalDates, 30);
    out.significantDamages = (Array.isArray(out.significantDamages)
      ? out.significantDamages : [])
      .filter((d) => d && typeof d === 'object')
      .map((d) => ({
        date: cleanDate(d.date),
        description: String(d.description || '').trim().slice(0, 500),
      }))
      .filter((d) => d.date || d.description)
      .slice(0, 20);
    if (out.significantDamage !== 'tak') out.significantDamages = [];
    out.withdrawnPeriods = (Array.isArray(out.withdrawnPeriods)
      ? out.withdrawnPeriods : [])
      .filter((p) => p && typeof p === 'object' && cleanDate(p.from))
      .map((p) => ({ from: cleanDate(p.from), to: cleanDate(p.to) }))
      .slice(0, 20);
    const seenReadings = new Set();
    out.readings = (Array.isArray(out.readings) ? out.readings : [])
      .filter((r) => r && typeof r === 'object' && cleanDate(r.date)
        && cleanNumber(r.mileage, 0, 3000000) != null)
      .map((r) => ({
        date: cleanDate(r.date),
        mileage: Math.round(cleanNumber(r.mileage, 0, 3000000)),
        source: String(r.source || 'badanie techniczne').trim().slice(0, 80),
      }))
      .filter((r) => {
        const key = `${r.date}:${r.mileage}:${r.source}`;
        if (seenReadings.has(key)) return false;
        seenReadings.add(key);
        return true;
      })
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(0, 60);
  }
  if (type === 'element-state') {
    // Ocena stanu elementu: werdykt tylko z listy, teksty przycinane;
    // brak elementu na zdjęciu = nie-widac, nigdy zgadywanie wymiany.
    out.visible = out.visible === true;
    if (!out.visible || !['ok', 'wkrotce', 'wymien'].includes(out.verdict)) {
      out.verdict = 'nie-widac';
      out.visible = false;
    }
    out.summary = typeof out.summary === 'string' ? out.summary.slice(0, 1000) : '';
    out.recommendation = typeof out.recommendation === 'string'
      ? out.recommendation.slice(0, 1000) : '';
    delete out.policyNumber; delete out.serviceDate; delete out.nextDate;
  }
  if (type === 'auto-document') { const detectedTypes = ['registration', 'policy', 'policy-terms', 'culprit-policy', 'oil-sticker', 'element-sticker', 'invoice', 'odometer', 'dashboard', 'engine-bay', 'invoice-or-service', 'service-book', 'inspection-certificate', 'form', 'other']; out.found = out.found === true; if (!detectedTypes.includes(out.detectedType)) out.detectedType = 'other'; const confidence = Number(out.confidence); out.confidence = Number.isFinite(confidence) ? Math.min(1, Math.max(0, confidence)) : null; out.nextDueDate = cleanDate(out.nextDueDate); out.mileage = cleanNumber(out.mileage, 0, 3000000); out.nextDueMileage = cleanNumber(out.nextDueMileage, 0, 3000000); out.amountPln = cleanNumber(out.amountPln, 0, 500000); } out.uncertain = [...uncertain];
  if (!Array.isArray(out.notes)) out.notes = [];
  out.notes = out.notes
    .filter((n) => typeof n === 'string' && n.trim())
    .map((n) => polishFieldNames(n).slice(0, 500));
  for (const f of ['summary', 'recommendation']) {
    if (typeof out[f] === 'string') out[f] = polishFieldNames(out[f]);
  }
  return out;
}
