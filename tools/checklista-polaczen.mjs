// Obowiązkowa checklista połączeń PilnujAuto (zasada Michała
// 2026-12-25): przed ukończeniem każdej nowej APK sprawdzić na żywo
// wszystkie połączenia i dane pobierane z serwera do paneli.
// Użycie: node tools/checklista-polaczen.mjs [baseUrl]
const base = process.argv[2] || 'https://pilnujauto.onrender.com';
const install = `inst-checklista-${Date.now().toString(36)}-abcdef`;
const headers = { 'X-PilnujAuto-Install': install };
let failed = 0;
async function check(name, fn) {
  try {
    const detail = await fn();
    console.log(`OK   ${name}${detail ? ` — ${detail}` : ''}`);
  } catch (e) {
    failed += 1;
    console.log(`FAIL ${name} — ${e.message}`);
  }
}
async function get(path) {
  const r = await fetch(base + path, { headers });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
async function post(path, payload) {
  const r = await fetch(base + path, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
function expect(cond, msg) { if (!cond) throw new Error(msg); }

await check('Serwer Live /health', async () => {
  const { status, body } = await get('/health');
  expect(status === 200 && body.ok === true, `status ${status}`);
  for (const f of ['knowledgeBase', 'fuelPrices', 'proGuides', 'engineGuides', 'authorAuth'])
    expect(body[f] === true, `flaga ${f} wyłączona`);
});
await check('AI: Gemini główne z kluczem, Cloudflare zapas (bez wołania AI)', async () => {
  const { status, body } = await get('/health');
  expect(status === 200 && body.aiConfigured === true, `status ${status} aiConfigured=${body.aiConfigured}`);
  // Decyzja Michała 2026-12-25: Gemini główne, Cloudflare zapas.
  // Bez klucza Gemini głównym zostaje Cloudflare, jak przed zmianą.
  if (body.geminiConfigured) {
    expect(body.primaryProvider === 'gemini', `primaryProvider=${body.primaryProvider}`);
    if (body.cloudflareConfigured)
      expect(body.fallbackProvider === 'cloudflare', `fallbackProvider=${body.fallbackProvider}`);
  } else {
    expect(body.primaryProvider === 'cloudflare',
      `brak klucza Gemini, a primaryProvider=${body.primaryProvider}`);
  }
  const ping = await post('/v1/ping', {});
  expect(ping.status === 200 && ping.body.tokenOk === true, `ping status ${ping.status}`);
  expect(ping.body.primaryProvider === body.primaryProvider, 'ping/health: inny główny dostawca AI');
  return `główne=${body.primaryProvider}, zapas=${body.fallbackProvider || 'brak'}, ` +
    `geminiConfigured=${body.geminiConfigured}`;
});
await check('Koszty podróży: ceny paliw i trasa TomTom/OSRM', async () => {
  const { status, body } = await get('/v1/fuel-prices');
  expect(status === 200, `status ${status}`);
  expect(body.today || body.forecast || body.charging, 'brak cen w odpowiedzi');
  const bad = await post('/v1/route', { from: {}, to: {} });
  expect(bad.status === 400 && bad.body.error === 'bad_coords',
    `route walidacja status ${bad.status} ${bad.body.error}`);
  const h = await get('/health');
  expect(h.body.routePlanner === true, 'flaga routePlanner wyłączona');
  expect(typeof h.body.tomtomConfigured === 'boolean', 'brak flagi tomtomConfigured');
  return `tomtomConfigured=${h.body.tomtomConfigured}`;
});
await check('Katalogowe zużycie Vectra Z19DT', async () => {
  const { status, body } = await get('/v1/knowledge?make=Opel&model=Vectra&year=2006&engineCode=Z19DT');
  expect(status === 200 && body.found, `status ${status} found=${body.found}`);
  const z = body.entry.facts.guideData.zuzycie;
  const v = Object.values(z)[0];
  expect(/5,8/.test(v.value) && v.source, 'brak 5,8 l/100 km ze źródłem');
  return v.value;
});
await check('Katalogowe zużycie Freemont 939B5.000', async () => {
  const { status, body } = await get('/v1/knowledge?make=Fiat&model=Freemont&year=2012&engineCode=939B5.000');
  expect(status === 200 && body.found, `status ${status} found=${body.found}`);
  const v = Object.values(body.entry.facts.guideData.zuzycie)[0];
  expect(/6,4/.test(v.value) && v.source, 'brak 6,4 l/100 km ze źródłem');
  return v.value;
});
await check('Baza wiedzy: auto spoza bazy = found:false', async () => {
  const { status, body } = await get('/v1/knowledge?make=Seat&model=Arona&year=2019');
  expect(status === 200 && body.found === false, `status ${status} found=${body.found}`);
});
await check('Poradniki: lista instrukcji PRO', async () => {
  const { status, body } = await get('/v1/pro-guides');
  expect(status === 200, `status ${status}`);
  const guides = body.guides || body.instructions || [];
  expect(Array.isArray(guides) && guides.length > 0, 'pusta lista instrukcji');
  return `${guides.length} instrukcji`;
});
await check('Poradniki: instrukcje pod silnik Z19DT', async () => {
  const { status, body } = await get('/v1/pro-guides/engine?make=Opel&model=Vectra&year=2006&engineCode=Z19DT');
  expect(status === 200, `status ${status}`);
  expect(body.guides || body.manualGuideId || body.manualGuides, 'brak instrukcji w odpowiedzi');
});
await check('Tryb autora: status i weryfikacja tokenu', async () => {
  const s = await get('/v1/author/status');
  expect(s.status === 200 && s.body.configured === true, `status ${s.status} configured=${s.body.configured}`);
  const v = await post('/v1/author/verify', { token: '' });
  expect(v.status === 200 && v.body.valid === false, `verify status ${v.status}`);
});
await check('Skany: autoryzacja i walidacja bez AI', async () => {
  const { status } = await post('/v1/scan', { type: 'odometer', imageBase64: 'x'.repeat(200) });
  expect(status === 400, `status ${status} (oczekiwane 400 brak zgody)`);
});
await check('VIN: walidacja bez AI', async () => {
  const { status, body } = await post('/v1/vin', { vin: 'zly' });
  expect(status === 400 && body.error === 'bad_vin', `status ${status} ${body.error}`);
});
await check('Części AI: walidacja bez AI', async () => {
  const { status, body } = await post('/v1/parts', {});
  expect(status === 400 && body.error === 'bad_query', `status ${status} ${body.error}`);
});
await check('Diagnoza AI: walidacja bez AI', async () => {
  const { status, body } = await post('/v1/diagnosis-chat', { history: [] });
  expect(status === 400 && body.error === 'bad_history', `status ${status} ${body.error}`);
});
await check('Kosztorys EXPERT z opisu: walidacja bez AI', async () => {
  const { status, body } = await post('/v1/estimate-text', { description: '' });
  expect(status === 400 && body.error === 'bad_description', `status ${status} ${body.error}`);
  const h = await get('/health');
  expect(h.body.estimateText === true, 'flaga estimateText wyłączona');
});
await check('Koszty podróży DE: Tankerkönig walidacja bez zużywania limitu 1/min', async () => {
  const { status, body } = await get('/v1/fuel-prices/de?lat=48.8&lng=9.82&type=lpg');
  expect(status === 400 && body.error === 'bad_type', `status ${status} ${body.error}`);
  const h = await get('/health');
  expect(typeof h.body.germanFuelPrices === 'boolean', 'brak flagi germanFuelPrices');
  return `germanFuelPrices=${h.body.germanFuelPrices}`;
});
await check('Warsztaty EXPERT: oceny Google walidacja bez zużywania puli', async () => {
  const bad = await post('/v1/google-workshops', { lat: 'x', lon: 'y' });
  expect(bad.status === 400 && bad.body.error === 'bad_coords',
    `google-workshops walidacja status ${bad.status} ${bad.body.error}`);
  const h = await get('/health');
  expect(h.body.googleWorkshops === true, 'flaga googleWorkshops wyłączona');
  expect(typeof h.body.googlePlacesConfigured === 'boolean', 'brak flagi googlePlacesConfigured');
  const badMap = await post('/v1/google-workshops-map', { lat: 'x', lon: 'y' });
  expect(badMap.status === 400 && badMap.body.error === 'bad_coords',
    `google-workshops-map walidacja status ${badMap.status} ${badMap.body.error}`);
  expect(h.body.googleWorkshopMap === true, 'flaga googleWorkshopMap wyłączona');
  return `googlePlacesConfigured=${h.body.googlePlacesConfigured}`;
});
await check('Ulubiony warsztat/ASO: wyszukiwanie po nazwie w Google, lista podobnych nazw, walidacja bez zużywania puli Places', async () => {
  // Michał 2026-12-26 10:46: „Dodaj do checklisty sprawdzanie tego”.
  // Pusta nazwa = bad_query przed wołaniem Google, pula Places nietknięta.
  const bad = await post('/v1/workshop-contact', { name: '', city: 'Warszawa', kind: 'warsztat' });
  expect(bad.status === 400 && bad.body.error === 'bad_query',
    `workshop-contact walidacja status ${bad.status} ${bad.body.error}`);
  const h = await get('/health');
  expect(h.body.workshopContact === true, 'flaga workshopContact wyłączona');
  expect(typeof h.body.googlePlacesConfigured === 'boolean', 'brak flagi googlePlacesConfigured');
  return `googlePlacesConfigured=${h.body.googlePlacesConfigured}`;
});
await check('Limity: 40 odczytów bazy wiedzy bez odcięcia', async () => {
  for (let i = 0; i < 40; i += 1) {
    const { status } = await get('/v1/knowledge?make=Opel&model=Vectra&year=2006&engineCode=Z19DT');
    expect(status === 200, `odczyt ${i + 1}: status ${status}`);
  }
});
console.log(failed ? `\nCHECKLISTA: ${failed} FAIL` : '\nCHECKLISTA: WSZYSTKO OK');
process.exit(failed ? 1 : 0);
