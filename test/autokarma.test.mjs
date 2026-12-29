import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeGearbox, gearboxLabel, matchVariants,
  parseAutokarmaPage, formatAutokarmaContext,
} from '../src/autokarma.mjs';

const URLS = [
  'https://autokarma.pl/fiat-freemont-jc49-2-0-multijet-140-km-6at/',
  'https://autokarma.pl/fiat-freemont-jc49-2-0-multijet-140-km-6mt/',
  'https://autokarma.pl/fiat-freemont-jc49-2-0-multijet-170-km-6mt-awd/',
];

test('AutoKarma: 6MT manual, 6AT automat', () => {
  assert.equal(normalizeGearbox('6MT'), '6MT');
  assert.equal(normalizeGearbox('manualna 6-biegowa'), '6MT');
  assert.equal(normalizeGearbox('6AT'), '6AT');
  assert.equal(normalizeGearbox('automat 6-biegowy'), '6AT');
  assert.match(gearboxLabel('6MT'), /manualna 6-biegowa/);
  assert.match(gearboxLabel('6AT'), /automatyczna 6-biegowa/);
});

test('AutoKarma: Freemont 940A5.000 6MT dopasowuje dokładny wariant', () => {
  const r = matchVariants(URLS, {
    make: 'Fiat', model: 'Freemont', engineCode: '940A5.000', gearbox: '6MT',
  });
  assert.equal(r.status, 'matched');
  assert.match(r.variant.url, /140-km-6mt/);
});

test('AutoKarma: bez skrzyni nie zgaduje wariantu', () => {
  const r = matchVariants(URLS, {
    make: 'Fiat', model: 'Freemont', engineCode: '940A5.000',
  });
  assert.equal(r.status, 'ambiguous');
  assert.equal(r.variants.length, 2);
});

test('AutoKarma: parsuje harmonogram, płyny i usterki ze źródłem', () => {
  const html = `<title>Fiat Freemont 2.0 MultiJet 140 KM 6MT – opinie</title>
    <tr><td>Rozrząd</td><td>Pasek rozrządu — wymiana co 120000 km</td></tr>
    <section id="plyny"><table>
    <tr><td>Olej skrzyni</td><td>2.3 l · 75W-85 GL-4</td></tr>
    </table></section>
    <div class="problem-card"><div class="problem-title">Zapychanie filtra DPF <span>Umiarkowane</span></div>
    <span>📍 120 000–220 000</span><p class="problem-desc">Opis.</p>
    <div class="problem-cost">Koszt: <strong>800–3 500 zł</strong></div></div>
    <script>var MS = [{"name":"Wymiana oleju silnikowego + filtr","interval_km_bmw":30000,"interval_yr_bmw":1,"interval_km_rec":15000,"interval_yr_rec":1,"cost_niezal":420,"cost_aso":760},{"name":"Wymiana płynu w skrzyni biegów","interval_km_bmw":120000,"interval_yr_bmw":6,"interval_km_rec":60000,"interval_yr_rec":4,"cost_niezal":320,"cost_aso":580}];</script>`;
  const url = URLS[1];
  const data = parseAutokarmaPage(html, url);
  assert.equal(data.service[0].intervalKm, 30000);
  assert.equal(data.service[0].recommendedKm, 15000);
  assert.equal(data.problems[0].name, 'Zapychanie filtra DPF');
  const ctx = formatAutokarmaContext({
    status: 'matched',
    variant: { url, gearbox: '6MT', powerKm: 140 },
    data,
  });
  assert.match(ctx, /AutoKarma\.pl/);
  assert.match(ctx, /30\s000 km lub 12 miesięcy/);
  assert.match(ctx, /120\s000 km/);
  assert.match(ctx, /fiat-freemont-jc49-2-0-multijet-140-km-6mt/);
});
