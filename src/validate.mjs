// Walidacja wyniku AI po stronie serwera. Błędna wartość = null + uncertain,
// nigdy poprawianie „na oko”.
const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function cleanDate(v) {
  if (typeof v !== 'string' || !DATE_RE.test(v)) return null;
  const d = new Date(v + 'T00:00:00Z');
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v ? null : v;
}
function cleanNumber(v, min, max) {
  const n = typeof v === 'string' ? Number(v.replace(/[^\d.]/g, '')) : v;
  return typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max ? n : null;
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
    const vin = typeof out.vin === 'string' ? out.vin.toUpperCase().replace(/[\s-]/g, '') : null;
    if (vin && VIN_RE.test(vin)) out.vin = vin; else flag('vin');
  }
  for (const f of ['firstRegistrationDate', 'inspectionValidUntil', 'validFrom', 'validTo', 'serviceDate', 'nextDate']) {
    if (f in out && out[f] != null && !cleanDate(out[f])) flag(f);
  }
  if (type === 'registration' && out.firstRegistrationDate && out.inspectionValidUntil
      && out.inspectionValidUntil <= out.firstRegistrationDate) {
    flag('inspectionValidUntil');
  }
  for (const [f, min, max] of [['mileageKm', 0, 3000000], ['nextMileageKm', 0, 3000000],
      ['engineCapacityCm3', 300, 10000], ['enginePowerKw', 10, 1500], ['year', 1950, 2100]]) {
    if (f in out && out[f] != null) {
      const n = cleanNumber(out[f], min, max);
      if (n == null) flag(f); else out[f] = n;
    }
  }
  if (out.mileageKm != null && out.nextMileageKm != null && out.nextMileageKm <= out.mileageKm) {
    flag('nextMileageKm');
  }
  out.uncertain = [...uncertain];
  if (!Array.isArray(out.notes)) out.notes = [];
  return out;
}
