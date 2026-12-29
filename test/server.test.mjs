import test from 'node:test';
import assert from 'node:assert/strict';
process.env.MOCK_AI = '1';
process.env.PILNUJAUTO_KNOWLEDGE_PATH = `/tmp/pilnujauto-test-knowledge-${process.pid}.json`;
process.env.PILNUJAUTO_AUTHOR_PATH = `/tmp/pilnujauto-test-author-${process.pid}.json`;
process.env.APP_TOKEN = 'test-token';
// Fikcyjne dane Cloudflare tylko do testów ze stubowanym fetch —
// prawdziwy token nigdy nie trafia do repozytorium.
process.env.CLOUDFLARE_ACCOUNT_ID = 'test-account';
process.env.CLOUDFLARE_API_TOKEN = 'test-cf-token';
// Fikcyjny klucz Gemini tylko do testów ze stubowanym fetch —
// prawdziwy klucz nigdy nie trafia do repozytorium.
process.env.GEMINI_API_KEY = 'test-gemini-key';
// Fikcyjny klucz darmowej trasy DeepSeek (Vaaya) tylko do testów.
process.env.DEEPSEEK_API_KEY = 'test-deepseek-key';
const { server, BODY_TERMINOLOGY_RULE, fixBodyTerminology, callAi, pingAi, callCloudflare, pingCloudflare, parseAiJson, validatePartsResult, partsPrompt, isSymptomPartName, callAiText, diagnosisChatPrompt, validateDiagnosisChatResult, sanitizeDiagnosisChatInput, fallbackDiagnosisChatReply, degradedDiagnosisChatReply, AI_UNAVAILABLE_MESSAGE, handleDiagnosisChat, callDeepSeekText, sanitizeEstimateTextInput, estimateTextPrompt, handleEstimateText, knowledgeContextFor } = await import('../src/server.mjs');
const { validateResult, fixBodyTerminology: fixBodyTerminologyValidate } = await import('../src/validate.mjs');
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;
const img = Buffer.alloc(300, 1).toString('base64');
const post = (body, token='test-token') => fetch(base + '/v1/scan', {method:'POST', headers:{'Content-Type':'application/json', Authorization:`Bearer ${token}`}, body: JSON.stringify(body)});

test('terminologia: błotniki korodują, nadkole wewnętrzne to osłona bez lakieru', () => {
  assert.match(BODY_TERMINOLOGY_RULE, /ranty błotników/); assert.match(BODY_TERMINOLOGY_RULE, /Saturn S-Series z lat 1997–2002 ma demontowalne tylne błotniki/);   assert.match(BODY_TERMINOLOGY_RULE, /REGUŁA TYLNYCH BŁOTNIKÓW/);   assert.match(BODY_TERMINOLOGY_RULE, /tylne błotniki są zwykle zintegrowane z nadwoziem i spawane albo zgrzewane/);   assert.match(BODY_TERMINOLOGY_RULE, /reperaturki rantu błotnika albo poszycia boku/);   assert.match(BODY_TERMINOLOGY_RULE, /demontowalne tylne błotniki, ale to wyjątek/);   assert.match(BODY_TERMINOLOGY_RULE, /źródło potwierdzające to dla dokładnego modelu/);   assert.match(BODY_TERMINOLOGY_RULE, /nie twierdź, że tylny błotnik trzymają śruby albo klipsy/);   assert.match(BODY_TERMINOLOGY_RULE, /sprawdzić dokumentację nadwozia/);   assert.match(BODY_TERMINOLOGY_RULE, /Vectra C kombi i Fiat Freemont/);
  assert.match(BODY_TERMINOLOGY_RULE, /nadkole.*wewnętrzna.*plastikowa osłona/i);
  assert.equal(fixBodyTerminology('Korozja nadkola i skorodowane nadkole.'), 'Korozja rantu błotnika i skorodowany rant błotnika.');
  assert.equal(fixBodyTerminology('Rant nadkola jest skorodowany, nadkola korodują.'), 'Rant błotnika jest skorodowany, ranty błotników korodują.');
  assert.equal(fixBodyTerminology('Pęknięte nadkole wewnętrzne trzeba zamocować.'), 'Pęknięte nadkole wewnętrzne trzeba zamocować.');
  assert.equal(fixBodyTerminologyValidate('korozja nadkoli'), 'korozja rantów błotników');
  const saleInput = sanitizeDiagnosisChatInput({
    history: [{ role: 'user', text: 'Pomóż sprzedać auto' }],
    panel: 'sprzedaz', panelLabel: 'Sprzedaż', panelTask: 'Pomóż sprzedać auto.',
    make: 'Skoda', model: 'Fabia', expertUnlocked: true });
  const sale = validateDiagnosisChatResult(
    { reply: 'Widać korozję nadkola, rant nadkola do naprawy. Nadkole wewnętrzne jest pęknięte.' }, saleInput);
  assert.match(sale.reply, /korozję rantu błotnika/);
  assert.match(sale.reply, /rant błotnika do naprawy/);
  assert.match(sale.reply, /Nadkole wewnętrzne jest pęknięte/);
  assert.doesNotMatch(sale.reply, /korozję nadkola|rant nadkola/);
  assert.match(diagnosisChatPrompt(saleInput), /TERMINOLOGIA BŁOTNIK\/NADKOLE/);
  const diagInput = sanitizeDiagnosisChatInput({
    history: [{ role: 'user', text: 'Co to za korozja przy kole?' }],
    make: 'Skoda', model: 'Fabia', expertUnlocked: true });
  assert.match(diagnosisChatPrompt(diagInput), /TERMINOLOGIA BŁOTNIK\/NADKOLE/);
  const estInput = sanitizeEstimateTextInput({ make: 'Skoda', model: 'Fabia', year: 2015, damage: 'korozja przy kole' });
  assert.match(estimateTextPrompt(estInput), /nadkole.*wewnętrzna.*bez lakierowania \(paintPln 0\)/);
  const estimate = validateResult('estimate', {
    summary: 'Korozja nadkola do naprawy, nadkole wewnętrzne pęknięte.',
    operations: [
      { part: 'korozja nadkola', name: 'Naprawa korozji nadkola', side: 'lewa', hours: 2, partsPln: 100, laborPln: 200, paintPln: 300 },
      { part: 'nadkole wewnętrzne', name: 'Wymiana pękniętego nadkola wewnętrznego', side: 'lewa', hours: 1, partsPln: 80, laborPln: 50, paintPln: 0 },
    ],
  });
  assert.equal(estimate.operations[0].part, 'korozja rantu błotnika');
  assert.equal(estimate.operations[0].name, 'Naprawa korozji rantu błotnika');
  assert.equal(estimate.operations[1].part, 'nadkole wewnętrzne');
  assert.equal(estimate.operations[1].paintPln, 0);
  assert.match(estimate.summary, /Korozja rantu błotnika/);
  assert.match(estimate.summary, /nadkole wewnętrzne pęknięte/);
});

test('kosztorys klimatyzacji: pusty wynik AI nie daje pustego kosztorysu', async () => {
  const descriptions = [
    'nawiew a/c działa, nie słychać aby włączał się kompresor, klimatyzacja ustawiona na LoW nie chłodzi',
    'Klimatyzacja nie chłodzi. Prawdopodobna przyczyna z diagnozy: Prawdopodobnie ubytek czynnika chłodniczego; serwis sprawdzi szczelność przed nabiciem',
  ];
  for (const description of descriptions) {
    const input = sanitizeEstimateTextInput({ make: 'Skoda', model: 'Octavia', year: 2016, description });
    const prompt = estimateTextPrompt(input);
    assert.match(prompt, /KLIMATYZACJA/);
    assert.match(prompt, /Diagnostyka układu klimatyzacji/);
    assert.match(prompt, /Test szczelności układu klimatyzacji/);
    assert.match(prompt, /Sprawdzenie kompresora klimatyzacji/);
    assert.match(prompt, /Kontrola skraplacza/);
    const out = await handleEstimateText(input, { callAiText: async () => ({ result: { operations: [], summary: '', uncertain: [], notes: [] }, model: 'test', provider: 'test' }) });
    assert.equal(out.result.operations.length, 5);
    const names = out.result.operations.map((op) => op.name).join(' | ');
    assert.match(names, /Diagnostyka układu klimatyzacji/);
    assert.match(names, /ciśnienia i ilości czynnika/);
    assert.match(names, /szczelności/);
    assert.match(names, /kompresora/);
    assert.match(names, /skraplacza/);
    for (const op of out.result.operations) {
      assert.ok(op.totalLowPln > 0 && op.totalHighPln > op.totalLowPln);
      assert.ok(['wysoka', 'srednia', 'niska'].includes(op.confidence));
    }
  }
  const onlyRange = validateResult('estimate', { operations: [{ name: 'Diagnostyka układu klimatyzacji', totalLowPln: '150-250 zł', totalHighPln: '150-250 zł', confidence: 'wysoka' }], summary: 'x', uncertain: [], notes: [] });
  assert.equal(onlyRange.operations.length, 1);
  assert.equal(onlyRange.operations[0].totalLowPln, 150);
  assert.equal(onlyRange.operations[0].totalHighPln, 250);
});

test('strona główna pokazuje wizytówkę PilnujAuto', async () => {
  const r = await fetch(base + '/');
  const html = await r.text();
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/html/);
  assert.match(html, /Kompleksowa obsługa auta w jednej aplikacji/);
  assert.match(html, /assets\/logo\.png/);
  assert.match(html, /Prostota to nasza renoma/);
  assert.match(html, /--navy:#132c5b/);
  assert.match(html, /--orange:#e87010/);
});
test('polityka prywatności i logo są dostępne', async () => {
  const privacy = await fetch(base + '/prywatnosc.html');
  assert.equal(privacy.status, 200);
  assert.match(await privacy.text(), /Polityka prywatności PilnujAuto/);

  for (const path of ['/assets/logo.png', '/assets/logo-jasne.png', '/assets/ikona.png', '/favicon.ico']) {
    const logo = await fetch(base + path);
    assert.equal(logo.status, 200, path);
    assert.equal(logo.headers.get('content-type'), 'image/png', path);
    assert.ok((await logo.arrayBuffer()).byteLength > 1000, path);
  }
});
test('serwer nie udostępnia plików spoza wizytówki', async () => {
  for (const path of ['/../src/server.mjs', '/src/server.mjs', '/.env.example', '/site/index.html']) {
    const r = await fetch(base + path);
    assert.equal(r.status, 404, path);
  }
});
test('health bez przechowywania', async () => {
  const r = await fetch(base + '/health'); const j = await r.json();
  assert.equal(j.storage, 'none');
  // Modele 2.5 zwracają nowym projektom 404 — health ma pokazywać aktualne.
  assert.equal(j.model, 'gemini-3.5-flash-lite');
  assert.equal(j.documentModel, 'gemini-3.8-flash');
  // Gemini jest głównym dostawcą po ustawieniu klucza (w teście
  // fikcyjnego, ze stubowanym fetch), Cloudflare zapasem.
  assert.equal(j.cloudflareConfigured, true);
  assert.equal(j.geminiConfigured, true);
  assert.equal(j.primaryProvider, 'gemini');
  assert.equal(j.fallbackProvider, 'cloudflare');
  assert.match(j.cloudflareModel, /llama-3\.2-11b-vision/);
  assert.match(j.cloudflareDocumentModel, /qwen3\.8-27b/);
});
test('brak zgody = odmowa', async () => {
  const r = await post({type:'registration', imageBase64: img});
  assert.equal(r.status, 400);
});
test('brak tokenu = 401', async () => {
  const r = await post({type:'registration', imageBase64: img, consent:true, consentVersion:'2026-12-20'}, 'zly');
  assert.equal(r.status, 401);
});
test('skan mock zwraca stored:false', async () => {
  const r = await post({type:'oil-sticker', imageBase64: img, consent:true, consentVersion:'2026-12-20'});
  const j = await r.json(); assert.equal(r.status, 200); assert.equal(j.stored, false);
});
test('walidacja odrzuca zly VIN i dane osobowe', () => {
  const out = validateResult('registration', {vin:'BAT2488878', ownerName:'Jan', pesel:'123', uncertain:[]});
  assert.equal(out.vin, null); assert.ok(out.uncertain.includes('vin'));
  assert.equal(out.ownerName, undefined); assert.equal(out.pesel, undefined);
});
test('CORS preflight z WebView (Origin null) przechodzi', async () => {
  const r = await fetch(base + '/v1/scan', {method:'OPTIONS', headers:{Origin:'null','Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'authorization,content-type'}});
  assert.equal(r.status, 204);
  assert.equal(r.headers.get('access-control-allow-origin'), '*');
  assert.match(r.headers.get('access-control-allow-headers'), /Authorization/);
});
test('odpowiedź skanu ma nagłówek CORS', async () => {
  const r = await fetch(base + '/v1/scan', {method:'POST', headers:{Origin:'null','Content-Type':'application/json', Authorization:'Bearer test-token'}, body: JSON.stringify({type:'odometer', imageBase64: img, consent:true, consentVersion:'2026-12-20'})});
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('access-control-allow-origin'), '*');
});
test('ping sprawdza token bez zdjęcia', async () => {
  const ok = await fetch(base + '/v1/ping', {method:'POST', headers:{Authorization:'Bearer test-token'}});
  assert.equal(ok.status, 200); assert.equal((await ok.json()).tokenOk, true);
  const bad = await fetch(base + '/v1/ping', {method:'POST', headers:{Authorization:'Bearer zly'}});
  assert.equal(bad.status, 401);
});
test('walidacja dowodu: VIN z I/O, data PL i kod paliwa zachowane do sprawdzenia', () => {
  const out = validateResult('registration', {
    vin: 'WVWZZZ1KZAW00000I', plate: 'WA 12345', fuel: 'D',
    firstRegistrationDate: '14.03.2012', engineCapacityCm3: 1910.0, enginePowerKw: 88.0,
    uncertain: ['vin'],
  });
  assert.equal(out.vin, 'WVWZZZ1KZAW000001');
  assert.ok(out.uncertain.includes('vin'));
  assert.equal(out.plate, 'WA12345');
  assert.equal(out.fuel, 'Diesel');
  assert.equal(out.firstRegistrationDate, '2012-03-14');
  assert.equal(out.engineCapacityCm3, 1910);
  assert.equal(out.enginePowerKw, 88);
});
test('ping głęboki testuje AI (mock)', async () => {
  const r = await fetch(base + '/v1/ping', {method:'POST', headers:{'Content-Type':'application/json', Authorization:'Bearer test-token'}, body: JSON.stringify({testAi:true})});
  const j = await r.json();
  assert.equal(r.status, 200); assert.equal(j.aiOk, true); assert.ok(j.documentModel);
});
test('Gemini główne, Cloudflare zapas przy limicie; bez klucza Cloudflare główne', async () => {
  const ok = await callAi('odometer', 'image/jpeg', img, {
    cloudflareConfigured: true, geminiConfigured: true,
    callGemini: async () => ({ result: { mileageKm: 357056 }, model: 'gemini-3.5-flash-lite' }),
    callCloudflare: async () => { throw new Error('nie wolno'); },
  });
  assert.equal(ok.provider, 'gemini'); assert.equal(ok.result.mileageKm, 357056);
  const limit = Object.assign(new Error('ai_http_429'), { status: 429 });
  const fb = await callAi('registration', 'image/jpeg', img, {
    cloudflareConfigured: true, geminiConfigured: true,
    callGemini: async () => { throw limit; },
    callCloudflare: async () => ({ result: { vin: null }, model: 'cf-model' }),
  });
  assert.equal(fb.provider, 'cloudflare'); assert.equal(fb.fallbackFrom, 'gemini');
  assert.equal(fb.geminiError, 'ai_http_429');
  // Bez klucza Gemini serwer działa jak dotąd na samym Cloudflare.
  const noKey = await callAi('odometer', 'image/jpeg', img, {
    cloudflareConfigured: true, geminiConfigured: false,
    callGemini: async () => { throw new Error('nie wolno'); },
    callCloudflare: async () => ({ result: { mileageKm: 1 }, model: 'cf-model' }),
  });
  assert.equal(noKey.provider, 'cloudflare');
});
test('Groq trzeci zapas: skan i tekst po Gemini i Cloudflare; bez klucza pomijany', async () => {
  const limit = Object.assign(new Error('ai_http_429'), { status: 429 });
  const fb = await callAi('odometer', 'image/jpeg', img, {
    cloudflareConfigured: true, geminiConfigured: true, groqConfigured: true,
    callGemini: async () => { throw limit; },
    callCloudflare: async () => { throw limit; },
    callGroq: async () => ({ result: { mileageKm: 2 }, model: 'qwen/qwen3.8-27b' }),
  });
  assert.equal(fb.provider, 'groq'); assert.equal(fb.fallbackFrom, 'gemini');
  const txt = await callAiText('prompt', true, {
    cloudflareConfigured: true, geminiConfigured: true, groqConfigured: true,
    callGeminiText: async () => { throw limit; },
    callCloudflareText: async () => { throw limit; },
    callGroqText: async () => ({ result: { ok: true }, model: 'openai/gpt-oss-120b', provider: 'groq' }),
  });
  assert.equal(txt.provider, 'groq'); assert.equal(txt.fallbackFrom, 'gemini');
  // Bez klucza Groq nie jest wywoływany, serwer działa jak dotąd.
  await assert.rejects(callAi('odometer', 'image/jpeg', img, {
    cloudflareConfigured: true, geminiConfigured: true, groqConfigured: false,
    callGemini: async () => { throw limit; },
    callCloudflare: async () => { throw limit; },
    callGroq: async () => { throw new Error('nie wolno'); },
  }), /ai_http_429/);
});
test('PDF omija Cloudflare i idzie do Gemini, bez zapasu', async () => {
  const out = await callAi('policy', 'application/pdf', img, {
    cloudflareConfigured: true, geminiConfigured: true,
    callCloudflare: async () => { throw new Error('nie wolno'); },
    callGemini: async () => ({ result: {}, model: 'gemini-3.8-flash' }),
  });
  assert.equal(out.provider, 'gemini');
  await assert.rejects(callAi('policy', 'application/pdf', img, {
    cloudflareConfigured: true, geminiConfigured: true,
    callCloudflare: async () => { throw new Error('nie wolno'); },
    callGemini: async () => { throw new Error('ai_http_429'); },
  }), /ai_http_429/);
});
test('ping: błąd Gemini pokazuje zapas Cloudflare; bez klucza Cloudflare główne', async () => {
  const out = await pingAi({
    cloudflareConfigured: true, geminiConfigured: true,
    pingGemini: async () => ({ aiOk: false, aiError: 'ai_http_429', model: 'gemini-3.8-flash' }),
    pingCloudflare: async () => ({ aiOk: true, provider: 'cloudflare', model: 'cf-model' }),
  });
  assert.equal(out.aiOk, true); assert.equal(out.provider, 'cloudflare');
  assert.equal(out.fallbackFrom, 'gemini');
  assert.equal(out.geminiError, 'ai_http_429');
  const noKey = await pingAi({
    cloudflareConfigured: true, geminiConfigured: false,
    pingGemini: async () => { throw new Error('nie wolno'); },
    pingCloudflare: async () => ({ aiOk: true, provider: 'cloudflare', model: 'cf-model' }),
  });
  assert.equal(noKey.aiOk, true); assert.equal(noKey.provider, 'cloudflare');
});
test('wywołanie Cloudflare: data URI i parsowanie JSON z odpowiedzi', async () => {
  const orig = globalThis.fetch;
  let seen;
  globalThis.fetch = async (url, opts) => {
    seen = { url: String(url), body: JSON.parse(opts.body), auth: opts.headers.Authorization };
    return { ok: true, status: 200, json: async () => ({ success: true, result: { response: '```json\n{"mileageKm":357056,"uncertain":[]}\n```' } }) };
  };
  try {
    const out = await callCloudflare('odometer', 'image/jpeg', img);
    assert.equal(out.result.mileageKm, 357056);
    assert.match(seen.url, /api\.cloudflare\.com\/client\/v4\/accounts\//);
    assert.match(seen.url, /llama-3\.2-11b-vision-instruct$/);
    assert.match(seen.body.messages[0].content[1].image_url.url, /^data:image\/jpeg;base64,/);
    assert.match(seen.auth, /^Bearer /);
  } finally { globalThis.fetch = orig; }
});
const cfLicenseError = () => ({ ok: false, status: 403,
  json: async () => ({ success: false, errors: [{ code: 5016, message: 'Model Agreement: Prior to using this model, you must submit the prompt agree' }] }) });
const cfOk = (response) => ({ ok: true, status: 200,
  json: async () => ({ success: true, result: { response } }) });

test('skan: błąd licencji Meta = raz „agree” i ponowienie zapytania', async () => {
  const orig = globalThis.fetch;
  const bodies = [];
  const queue = [cfLicenseError(), cfOk('Thank you'), cfOk('{"mileageKm":357056,"uncertain":[]}')];
  globalThis.fetch = async (url, opts) => { bodies.push(JSON.parse(opts.body)); return queue.shift(); };
  try {
    const out = await callCloudflare('odometer', 'image/jpeg', img);
    assert.equal(out.result.mileageKm, 357056);
    assert.equal(bodies.length, 3);
    assert.deepEqual(bodies[1], { prompt: 'agree' });
    // Ponowione zapytanie to oryginalny skan ze zdjęciem, nie sam „agree”.
    assert.match(bodies[2].messages[0].content[1].image_url.url, /^data:image\/jpeg;base64,/);
  } finally { globalThis.fetch = orig; }
});
test('ping: błąd licencji Meta = raz „agree” i ponowienie testu', async () => {
  const orig = globalThis.fetch;
  const bodies = [];
  const queue = [cfLicenseError(), cfOk('Thank you'), cfOk('{"ok":true}')];
  globalThis.fetch = async (url, opts) => { bodies.push(JSON.parse(opts.body)); return queue.shift(); };
  try {
    const out = await pingCloudflare();
    assert.equal(out.aiOk, true); assert.equal(out.provider, 'cloudflare');
    assert.equal(bodies.length, 3);
    assert.deepEqual(bodies[1], { prompt: 'agree' });
  } finally { globalThis.fetch = orig; }
});
test('ping: błąd inny niż licencja nie wysyła „agree”', async () => {
  const orig = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; return { ok: false, status: 429,
    json: async () => ({ success: false, errors: [{ code: 429, message: 'Rate limit exceeded' }] }) }; };
  try {
    const out = await pingCloudflare();
    assert.equal(out.aiOk, false); assert.equal(out.aiError, 'ai_http_429');
    assert.equal(calls, 1);
  } finally { globalThis.fetch = orig; }
});
test('ping Cloudflare wysyła maleńki obraz testowy do modelu wizyjnego', async () => {
  const orig = globalThis.fetch;
  let seen;
  globalThis.fetch = async (url, opts) => {
    seen = { url: String(url), body: JSON.parse(opts.body) };
    return cfOk('{"ok":true}');
  };
  try {
    const out = await pingCloudflare();
    assert.equal(out.aiOk, true);
    assert.match(seen.url, /llama-3\.2-11b-vision-instruct$/);
    const content = seen.body.messages[0].content;
    assert.ok(Array.isArray(content), 'treść wiadomości ma być tablicą text+image, jak w skanie');
    assert.equal(content[0].type, 'text');
    assert.equal(content[1].type, 'image_url');
    assert.match(content[1].image_url.url, /^data:image\/png;base64,iVBOR/);
    // Cloudflare odrzuca obrazy <10x10 px, więc obraz testowy ma >=16x16
    // (wymiary z nagłówka IHDR: szerokość i wysokość, big-endian).
    const png = Buffer.from(content[1].image_url.url.split(',')[1], 'base64');
    assert.ok(png.readUInt32BE(16) >= 16 && png.readUInt32BE(20) >= 16,
      `obraz testowy za mały: ${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`);
  } finally { globalThis.fetch = orig; }
});
test('ping: oba AI padły = aiError to kod Gemini, Cloudflare osobno, log bez kluczy', async () => {
  const origError = console.error;
  const logs = [];
  console.error = (...args) => logs.push(args.join(' '));
  try {
    const out = await pingAi({
      cloudflareConfigured: true, geminiConfigured: true,
      pingGemini: async () => ({ aiOk: false, aiError: 'ai_http_429', aiDetail: 'quota Bearer sekretny-token', model: 'gemini-3.8-flash' }),
      pingCloudflare: async () => ({ aiOk: false, aiError: 'ai_http_400', aiDetail: 'image required', provider: 'cloudflare', model: 'cf-model' }),
    });
    assert.equal(out.aiOk, false);
    assert.equal(out.provider, 'gemini');
    assert.equal(out.aiError, 'ai_http_429');
    assert.equal(out.geminiError, 'ai_http_429');
    assert.equal(out.cloudflareError, 'ai_http_400');
    assert.doesNotMatch(out.aiDetail, /sekretny-token/);
    assert.ok(logs.some((l) => l.includes('"geminiError":"ai_http_429"')), logs.join('\n'));
    assert.ok(!logs.join('\n').includes('sekretny-token'));
    assert.ok(!logs.join('\n').includes('test-cf-token'));
    assert.ok(!logs.join('\n').includes('test-gemini-key'));
  } finally { console.error = origError; }
});
test('skan: oba AI padły = błąd niesie kod Gemini i osobno Cloudflare', async () => {
  const origError = console.error;
  const logs = [];
  console.error = (...args) => logs.push(args.join(' '));
  try {
    await assert.rejects(
      callAi('odometer', 'image/jpeg', img, {
        cloudflareConfigured: true, geminiConfigured: true,
        callGemini: async () => { throw Object.assign(new Error('ai_http_429'), { detail: 'quota' }); },
        callCloudflare: async () => { throw new Error('ai_http_400'); },
      }),
      (e) => e.message === 'ai_http_429' && e.geminiError === 'ai_http_429' &&
        e.cloudflareError === 'ai_http_400',
    );
    assert.ok(logs.some((l) => l.includes('"geminiError":"ai_http_429"')), logs.join('\n'));
    assert.ok(logs.some((l) => l.includes('"cloudflareError":"ai_http_400"')), logs.join('\n'));
  } finally { console.error = origError; }
});
test('parseAiJson: think, markdown, proza i zagnieżdżone obiekty', () => {
  const text = '<think>Sprawdzam pola {A: tablica} i {E: VIN}, chyba Opel…</think>\n'
    + 'Oto odczyt dokumentu:\n```json\n'
    + '{"make":"Opel","model":"Vectra","vin":null,"plate":"WA12345",'
    + '"filtersChanged":{"oil":true,"fuel":false},"uncertain":["vin"],'
    + '"notes":["uwaga z klamrą } i przecinkiem ,} w treści"],}\n```\n'
    + 'Daj znać, jeśli trzeba coś poprawić.';
  const out = parseAiJson(text);
  assert.equal(out.make, 'Opel');
  assert.equal(out.filtersChanged.oil, true);
  assert.deepEqual(out.uncertain, ['vin']);
  assert.match(out.notes[0], /klamrą/);
});
test('parseAiJson: przykład formatu w prozie nie wygrywa z odpowiedzią', () => {
  const out = parseAiJson('Format to {"pole":"wartość"}. Wynik: {"make":"Opel","model":"Vectra","year":2006,"uncertain":[]}');
  assert.equal(out.make, 'Opel');
  assert.equal(out.year, 2006);
});
test('parseAiJson: podwójnie zakodowany JSON i obiekt wprost', () => {
  assert.equal(parseAiJson(JSON.stringify('{"mileageKm":357056}')).mileageKm, 357056);
  assert.equal(parseAiJson({ mileageKm: 1 }).mileageKm, 1);
});
test('parseAiJson: ucięty JSON = ai_bad_json, bez domyskania', () => {
  assert.throws(() => parseAiJson('{"make":"Opel","vin":"W0L0ZCF'), /ai_bad_json/);
  assert.throws(() => parseAiJson('Nie udało się odczytać dokumentu.'), /ai_bad_json/);
});
test('Qwen (dowód): format choices, reasoning_effort low, większy limit', async () => {
  const orig = globalThis.fetch;
  let seen;
  globalThis.fetch = async (url, opts) => {
    seen = { url: String(url), body: JSON.parse(opts.body) };
    return { ok: true, status: 200, json: async () => ({ success: true, result: { choices: [{ message: {
      reasoning_content: 'Pole E jest nieczytelne, VIN null.',
      content: [{ type: 'text', text: '```json\n{"make":"Opel","model":"Vectra","vin":null,"uncertain":["vin"],"notes":[]}\n```' }],
    }, finish_reason: 'stop' }] } }) };
  };
  try {
    const out = await callCloudflare('registration', 'image/jpeg', img);
    assert.equal(out.result.make, 'Opel');
    assert.match(seen.url, /qwen3\.8-27b$/);
    assert.equal(seen.body.reasoning_effort, 'low');
    assert.ok(seen.body.max_tokens >= 3000);
  } finally { globalThis.fetch = orig; }
});
test('Cloudflare ai_bad_json: jedno ponowienie z ostrzejszym promptem JSON-only', async () => {
  const orig = globalThis.fetch;
  const bodies = [];
  const queue = [
    cfOk('<think>myślę…</think> Dokument to chyba Opel, ale nie jestem pewien.'),
    cfOk('{"make":"Opel","model":"Vectra","uncertain":[],"notes":[]}'),
  ];
  globalThis.fetch = async (url, opts) => { bodies.push(JSON.parse(opts.body)); return queue.shift(); };
  try {
    const out = await callCloudflare('registration', 'image/jpeg', img);
    assert.equal(out.result.make, 'Opel');
    assert.equal(bodies.length, 2);
    assert.match(bodies[1].messages[0].content[0].text, /WYŁĄCZNIE jeden kompletny obiekt JSON/);
    assert.ok(bodies[1].max_tokens > bodies[0].max_tokens);
  } finally { globalThis.fetch = orig; }
});
test('Cloudflare: ucięty JSON dwa razy = ai_bad_json do zapasu, bez zgadywania', async () => {
  const orig = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; return cfOk('{"make":"Opel","vin":"W0L0ZCF'); };
  try {
    await assert.rejects(callCloudflare('registration', 'image/jpeg', img), /ai_bad_json/);
    assert.equal(calls, 2);
  } finally { globalThis.fetch = orig; }
});

test('estimate 429: ponowienie z backoffem na zapasowym modelu wizyjnym', async () => {
  const orig = globalThis.fetch;
  const urls = []; const sleeps = [];
  globalThis.fetch = async (url) => {
    urls.push(String(url));
    if (urls.length === 1) return { ok: false, status: 429,
      json: async () => ({ success: false, errors: [{ code: 429, message: 'Rate limit exceeded' }] }) };
    return cfOk('{"operations":[{"part":"błotnik przedni","side":"lewa","action":"wymiana","name":"Błotnik przedni lewy","hours":2,"partsPln":600,"paintPln":400,"totalLowPln":1100,"totalHighPln":1500,"confidence":"wysoka","confidenceReason":"widoczne"}],"summary":"ok","uncertain":[],"notes":[]}');
  };
  try {
    const out = await callCloudflare('estimate', 'image/jpeg', img, { sleep: async (ms) => sleeps.push(ms) });
    assert.equal(out.result.operations[0].part, 'błotnik przedni');
    assert.match(urls[0], /llama-3\.2-11b-vision-instruct$/); // estimate = lekki model, nie Qwen
    assert.match(urls[1], /llama-4-scout-17b-16e-instruct$/);
    assert.deepEqual(sleeps, [2000]);
  } finally { globalThis.fetch = orig; }
});
test('estimate 429 na wszystkich modelach: błąd po próbach, bez zgadywania', async () => {
  const orig = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; return { ok: false, status: 429,
    json: async () => ({ success: false, errors: [{ code: 429, message: 'Rate limit exceeded' }] }) }; };
  try {
    await assert.rejects(
      callCloudflare('estimate', 'image/jpeg', img, { sleep: async () => {} }), /ai_http_429/);
    assert.equal(calls, 2); // Llama 11B + zapasowy Llama 4 Scout
  } finally { globalThis.fetch = orig; }
});

test('estimate 429 + zapas 410: błąd pokazuje pierwotne 429, nie 410', async () => {
  const orig = globalThis.fetch; let calls = 0;
  globalThis.fetch = async () => { calls += 1; return { ok: false, status: calls === 1 ? 429 : 410,
    json: async () => ({ success: false, errors: [{ code: calls === 1 ? 429 : 5028, message: calls === 1 ? 'Rate limit exceeded' : 'Model has been deprecated' }] }) }; };
  try {
    await assert.rejects(callCloudflare('estimate', 'image/jpeg', img, { sleep: async () => {} }), /ai_http_429/);
    assert.equal(calls, 2);
  } finally { globalThis.fetch = orig; }
});
test('estimate 410 głównego modelu: przechodzi do zapasowego', async () => {
  const orig = globalThis.fetch; const urls = [];
  globalThis.fetch = async (url) => { urls.push(String(url));
    if (urls.length === 1) return { ok: false, status: 410,
      json: async () => ({ success: false, errors: [{ code: 5028, message: 'Model has been deprecated' }] }) };
    return cfOk('{"operations":[],"summary":"ok","uncertain":[],"notes":[]}'); };
  try {
    const out = await callCloudflare('estimate', 'image/jpeg', img, { sleep: async () => {} });
    assert.equal(out.result.summary, 'ok');
    assert.match(urls[1], /llama-4-scout-17b-16e-instruct$/);
  } finally { globalThis.fetch = orig; }
});
test('parts: health ogłasza asystenta części', async () => {
  const j = await (await fetch(base + '/health')).json();
  assert.equal(j.partsAssistant, true);
});
test('parts: endpoint mock bez przechowywania, autoryzacja instalacją', async () => {
  const r = await fetch(base + '/v1/parts', { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-PilnujAuto-Install': 'test-install-1234567890' },
    body: JSON.stringify({ query: 'Drgania na postoju, cichnie stukot po wciśnięciu sprzęgła',
      make: 'Opel', model: 'Vectra', year: 2006, engine: '1.9 120 KM', engineCode: 'Z19DT' }) });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.stored, false);
  assert.equal(j.result.uncertain, true);
});
test('parts: objaw jako nazwa części jest odrzucany', () => {
  assert.equal(isSymptomPartName('Drgania na postoju'), true);
  assert.equal(isSymptomPartName('Koło dwumasowe'), false);
  const out = validatePartsResult({ partName: 'Drgania na postoju, cichnie stukot po wciśnięciu sprzęgła',
    companionParts: ['Zestaw sprzęgła'], uncertain: false });
  assert.equal(out.partName, null);
  assert.equal(out.uncertain, true);
  assert.deepEqual(out.companionParts, []);
  const ok = validatePartsResult({ partName: 'Koło dwumasowe',
    companionParts: ['Zestaw sprzęgła', 'Wysprzęglik'], uncertain: false });
  assert.equal(ok.partName, 'Koło dwumasowe');
  assert.equal(ok.companionParts.length, 2);
});
test('parts: prompt bez VIN i z zakazem numerów OEM', () => {
  const prompt = partsPrompt({ query: 'stuka na postoju', make: 'Opel', model: 'Vectra',
    year: 2006, engine: '1.9 120 KM', engineCode: 'Z19DT', fuel: 'diesel', gearbox: '' });
  assert.match(prompt, /Z19DT/);
  assert.match(prompt, /NIE podawaj numerów OEM/);
  assert.match(prompt, /NIGDY opis objawów/);
});

test('parts: ponowienie po ai_bad_json (mock)', async () => {
  let calls = 0;
  const out = await callAiText('prompt', true, {
    callOnce: async (prompt, strong, attempt) => {
      calls += 1;
      if (attempt < 2) throw new Error('ai_bad_json');
      return { result: { partName: null, uncertain: true }, model: 'mock', provider: 'mock' };
    },
  });
  assert.equal(calls, 3);
  assert.equal(out.result.uncertain, true);
  // Błąd nieretryowalny nie jest ponawiany.
  let calls2 = 0;
  await assert.rejects(callAiText('prompt', true, {
    callOnce: async () => { calls2 += 1; const e = new Error('ai_http_401'); e.status = 401; throw e; },
  }), /ai_http_401/);
  assert.equal(calls2, 1);
});
test('tekstowe AI: Gemini główne, limit Gemini = zapas Cloudflare, bez klucza Cloudflare', async () => {
  const ok = await callAiText('prompt', true, {
    geminiConfigured: true, cloudflareConfigured: true,
    callGeminiText: async () => ({ result: { ok: 1 }, model: 'gemini-3.8-flash', provider: 'gemini' }),
    callCloudflareText: async () => { throw new Error('nie wolno'); },
  });
  assert.equal(ok.provider, 'gemini');
  const fb = await callAiText('prompt', true, {
    geminiConfigured: true, cloudflareConfigured: true,
    callGeminiText: async () => { const e = new Error('ai_http_429'); e.status = 429; throw e; },
    callCloudflareText: async () => ({ result: { ok: 2 }, model: 'cf-model', provider: 'cloudflare' }),
  });
  assert.equal(fb.provider, 'cloudflare'); assert.equal(fb.fallbackFrom, 'gemini');
  assert.equal(fb.geminiError, 'ai_http_429');
  const noKey = await callAiText('prompt', false, {
    geminiConfigured: false, cloudflareConfigured: true,
    callGeminiText: async () => { throw new Error('nie wolno'); },
    callCloudflareText: async () => ({ result: { ok: 3 }, model: 'cf-model', provider: 'cloudflare' }),
  });
  assert.equal(noKey.provider, 'cloudflare');
  await assert.rejects(callAiText('prompt', false, {
    geminiConfigured: true, cloudflareConfigured: true,
    callGeminiText: async () => { throw new Error('ai_http_429'); },
    callCloudflareText: async () => { throw new Error('ai_http_400'); },
  }), (e) => e.message === 'ai_http_429' && e.cloudflareError === 'ai_http_400');
});
test('parts: nierownomierna praca silnika to objaw, nie czesc; uncertain ma pytanie', () => {
  assert.equal(isSymptomPartName('Nierownomierna praca silnika przy 1000 obr'), true);
  assert.equal(isSymptomPartName('Nierównomierna praca silnika'), true);
  assert.equal(isSymptomPartName('Czujnik obrotów wału korbowego'), false);
  const out = validatePartsResult({ partName: 'Nierownomierna praca silnika przy 1000 obr', uncertain: false });
  assert.equal(out.partName, null);
  assert.equal(out.uncertain, true);
  assert.ok(out.question);
  assert.ok(out.questionOptions.length >= 3);
  const prompt = partsPrompt({ query: 'Nierownomierna praca silnika przy 1000 obr',
    make: 'Opel', model: 'Vectra', year: 2006, engine: '1.9 120 KM', engineCode: 'Z19DT', fuel: 'Diesel', gearbox: '' });
  assert.match(prompt, /nierównomierna praca silnika diesla/);
  assert.match(prompt, /WYŁĄCZNIE JSON/);
});

test('diagnosis-chat: kosztorys daje akcje kosztorys, bez formułki mStłuczki', async () => {
  const history = [
    { role: 'user', text: 'Stłuczka, uszkodzony przód' },
    { role: 'assistant', text: 'To wygląda na szkodę komunikacyjną. Zrób zdjęcia uszkodzeń, a przy kolizji z innym autem spisz oświadczenie sprawcy albo użyj mStłuczki w mObywatelu.' },
    { role: 'user', text: 'Chciałbym dostać od razu kosztorysbnaprawy' },
  ];
  const r = await fetch(base + '/v1/diagnosis-chat', { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-PilnujAuto-Install': 'test-install-1234567890' },
    body: JSON.stringify({ history, category: 'Stłuczka / szkoda', symptom: 'uszkodzony przód',
      make: 'Skoda', model: 'Fabia', photoCount: 2, expertUnlocked: true,
      assessment: { summary: 'Szkoda komunikacyjna.', canDrive: 'nie-wiadomo' } }) });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.stored, false);
  assert.equal(j.result.action, 'kosztorys');
  assert.match(j.result.reply, /Stwórz kosztorys z tej diagnozy/);
  assert.match(j.result.reply, /2\/6 zdjęć/);
  assert.doesNotMatch(j.result.reply, /mStłuczk/);
  // Druga taka sama prośba: inna odpowiedź, nadal kosztorys.
  const input2 = sanitizeDiagnosisChatInput({ history: [...history,
    { role: 'assistant', text: j.result.reply },
    { role: 'user', text: 'Stwórz kosztorys naprawy' }], photoCount: 2, expertUnlocked: true });
  const out2 = fallbackDiagnosisChatReply(input2);
  assert.equal(out2.action, 'kosztorys');
  assert.notEqual(out2.reply, j.result.reply);
  assert.doesNotMatch(out2.reply, /mStłuczk|Zrób zdjęcia/);
});
test('diagnosis-chat: dodatkowe pytania dostają odpowiedź na temat', () => {
  const mk = (q, extra={}) => sanitizeDiagnosisChatInput({
    history: [{ role: 'assistant', text: 'Ocena szkody.' }, { role: 'user', text: q }],
    photoCount: 2, expertUnlocked: false,
    assessment: { summary: 'Szkoda komunikacyjna.', likelyCause: 'Uszkodzenie nadwozia.', canDrive: 'ostroznie' }, ...extra });
  const drive = fallbackDiagnosisChatReply(mk('Czy mogę tym jeździć?'));
  assert.match(drive.reply, /ostrożnie, prosto do warsztatu/);
  const cost = fallbackDiagnosisChatReply(mk('Ile to może kosztować?'));
  assert.equal(cost.action, 'kosztorys');
  assert.match(cost.reply, /19,99 zł\/mies/);
  assert.doesNotMatch(cost.reply, /mStłuczk/);
  const script = fallbackDiagnosisChatReply(mk('Co mam powiedzieć w warsztacie?'));
  assert.match(script.reply, /W warsztacie powiedz/);
  assert.match(script.reply, /Uszkodzenie nadwozia/);
  const photos = fallbackDiagnosisChatReply(mk('Czy zdjęcia wystarczą?'));
  assert.match(photos.reply, /2\/6 zdjęć/);
  assert.doesNotMatch(photos.reply, /Zrób zdjęcia uszkodzeń/);
  const replies = [drive.reply, cost.reply, script.reply, photos.reply];
  assert.equal(new Set(replies).size, replies.length);
});
test('diagnosis-chat: walidacja odrzuca powtórkę i formułkę, prompt bez VIN', () => {
  const input = sanitizeDiagnosisChatInput({
    history: [{ role: 'assistant', text: 'Ta sama odpowiedź.' },
      { role: 'user', text: 'Stwórz kosztorys naprawy' }],
    make: 'Skoda', model: 'Fabia', photoCount: 2, expertUnlocked: true, vin: 'TMB00000000000000' });
  const repeated = validateDiagnosisChatResult({ reply: 'Ta sama odpowiedź.', action: 'none' }, input);
  assert.equal(repeated.action, 'kosztorys');
  assert.notEqual(repeated.reply, 'Ta sama odpowiedź.');
  const formula = validateDiagnosisChatResult(
    { reply: 'Użyj mStłuczki w mObywatelu i spisz oświadczenie sprawcy.', action: 'none' }, input);
  assert.equal(formula.action, 'kosztorys');
  assert.doesNotMatch(formula.reply, /mStłuczk/);
  const prompt = diagnosisChatPrompt(input);
  assert.match(prompt, /dowolne dodatkowe pytanie/);
  assert.match(prompt, /Nie powtarzaj/);
  assert.doesNotMatch(prompt, /TMB00000000000000/);
  // 5.40: asystent AI PRO w panelu — kontekst panelu w prompcie,
  // fallback panelu bez formułek kosztorysu.
  const panelInput = sanitizeDiagnosisChatInput({
    history: [{ role: 'user', text: 'Czy pali tyle, ile założył producent?' }],
    panel: 'koszty-podrozy', panelLabel: 'Koszty podróży',
    panelTask: 'Porównaj katalogowe zużycie producenta z realnym.',
    make: 'Fiat', model: 'Freemont', expertUnlocked: true });
  assert.equal(panelInput.panel, 'koszty-podrozy');
  const panelPrompt = diagnosisChatPrompt(panelInput);
  assert.match(panelPrompt, /asystentem AI PRO \(pełna wiedza\) w panelu „Koszty podróży”/);
  assert.match(panelPrompt, /Porównaj katalogowe zużycie producenta z realnym/);
  const panelFallback = degradedDiagnosisChatReply(panelInput);
  assert.equal(panelFallback.reply, AI_UNAVAILABLE_MESSAGE);
  assert.doesNotMatch(panelFallback.reply, /gemini|groq|cloudflare|deepseek|429|quota|timeout|ai_|Koszty podróży|kosztorys|mStłuczk/i);
});
test('diagnosis-chat: padnięte AI (ai_bad_json) daje 200 degraded z akcją kosztorys', async () => {
  const input = sanitizeDiagnosisChatInput({
    history: [{ role: 'user', text: 'Stwórz kosztorys naprawy' }],
    category: 'szkoda', make: 'Skoda', model: 'Fabia', photoCount: 2, expertUnlocked: true });
  const out = await handleDiagnosisChat(input, {
    mock: false,
    callAiText: async () => { throw new Error('ai_bad_json'); },
  });
  assert.equal(out.degraded, true);
  assert.equal(out.aiError, 'ai_bad_json');
  assert.equal(out.result.degraded, true);
  assert.equal(out.result.action, 'kosztorys');
  assert.equal(out.result.reply, AI_UNAVAILABLE_MESSAGE);
  assert.doesNotMatch(out.result.reply, /gemini|groq|cloudflare|deepseek|429|quota|timeout|ai_bad_json|mStłuczk|offline/i);
});
test('diagnosis-chat: timeout/abort AI daje degraded, dowolne pytanie uczciwie', async () => {
  const mk = (q) => sanitizeDiagnosisChatInput({
    history: [{ role: 'user', text: q }], make: 'Skoda', model: 'Fabia',
    photoCount: 2, expertUnlocked: true,
    assessment: { summary: 'Szkoda komunikacyjna.', canDrive: 'ostroznie' } });
  const abort = new Error('This operation was aborted'); abort.name = 'AbortError';
  const drive = await handleDiagnosisChat(mk('Czy mogę tym jeździć?'), {
    mock: false, callAiText: async () => { throw abort; } });
  assert.equal(drive.degraded, true);
  assert.equal(drive.aiError, 'ai_timeout');
  assert.equal(drive.result.reply, AI_UNAVAILABLE_MESSAGE);
  assert.doesNotMatch(drive.result.reply, /gemini|groq|cloudflare|deepseek|429|quota|timeout|ai_timeout/i);
  const anyQ = degradedDiagnosisChatReply(mk('Jaki kolor lakieru najlepiej pasuje?'));
  assert.equal(anyQ.degraded, true);
  assert.equal(anyQ.action, 'none');
  assert.equal(anyQ.reply, AI_UNAVAILABLE_MESSAGE);
  assert.doesNotMatch(anyQ.reply, /gemini|groq|cloudflare|deepseek|429|quota|timeout|ai_|Tryb offline/i);
});
test('diagnosis-chat: normalna odpowiedź AI bez degraded, prompt krótki', async () => {
  const input = sanitizeDiagnosisChatInput({
    history: [{ role: 'user', text: 'Czy mogę tym jeździć?' }],
    make: 'Skoda', model: 'Fabia', photoCount: 2, expertUnlocked: true });
  let seenOpts;
  const out = await handleDiagnosisChat(input, {
    mock: false,
    callAiText: async (prompt, strong, deps) => {
      seenOpts = deps.opts;
      assert.match(prompt, /maksymalnie 600 znaków/);
      return { result: { reply: 'Jedź ostrożnie prosto do warsztatu.', action: 'warsztat', question: null },
        model: 'mock-chat', provider: 'cloudflare' };
    },
  });
  assert.equal(out.degraded, undefined);
  assert.equal(out.result.reply, 'Jedź ostrożnie prosto do warsztatu.');
  assert.equal(seenOpts.timeoutMs, 60_000);
  assert.match(seenOpts.cloudflareModel, /llama-3\.1-8b/);
  // Abort jest ponawiany w callAiText, nie pada po pierwszej próbie.
  let calls = 0;
  const retried = await callAiText('prompt', false, {
    callOnce: async (prompt, strong, attempt) => {
      calls += 1;
      if (attempt === 0) { const e = new Error('This operation was aborted'); e.name = 'AbortError'; throw e; }
      return { result: { ok: true }, model: 'mock', provider: 'mock' };
    },
  });
  assert.equal(calls, 2);
  assert.equal(retried.result.ok, true);
});
test('sprzedaz PRO: mocny Gemini, opis HTML bez ucinania do 1200 znakow', async () => {
  const input = sanitizeDiagnosisChatInput({
    history: [{ role: 'user', text: 'Auto ma wyłączoną ekologię i podniesione osiągi programowo' }],
    panel: 'sprzedaz', panelLabel: 'Sprzedaż pojazdu',
    panelTask: 'Ułóż opis auta w HTML.',
    panelContext: 'OBECNY OPIS OGŁOSZENIA W HTML: <p>Opel Vectra</p>',
    make: 'Opel', model: 'Vectra', year: 2006, expertUnlocked: true });
  const prompt = diagnosisChatPrompt(input);
  assert.match(prompt, /CAŁY opis ogłoszenia w bezpiecznym HTML/);
  assert.match(prompt, /maksymalnie 7000 znaków/);
  const longHtml = '<p>' + 'Opis auta w akapitach. '.repeat(120) + '</p>\n<h3>Wyposażenie</h3>\n<ul><li>klimatyzacja</li></ul>';
  const validated = validateDiagnosisChatResult({ reply: longHtml, action: 'none', question: null }, input);
  assert.equal(validated.reply, longHtml);
  assert.ok(validated.reply.length > 1200);
  let seenStrong; let seenOpts;
  const out = await handleDiagnosisChat(input, {
    mock: false,
    callAiText: async (promptArg, strong, deps) => {
      seenStrong = strong; seenOpts = deps.opts;
      return { result: { reply: longHtml, action: 'none', question: null },
        model: 'gemini-3.8-flash', provider: 'gemini' };
    },
  });
  assert.equal(seenStrong, true);
  assert.deepEqual(seenOpts.providerOrder, ['gemini', 'groq', 'cloudflare', 'deepseek']);
  assert.match(seenOpts.cloudflareModel, /qwen/i);
  assert.equal(out.provider, 'gemini');
  assert.equal(out.result.reply, longHtml);
});
test('diagnosis-chat: health ogłasza rozmowę bota', async () => {
  const j = await (await fetch(base + '/health')).json();
  assert.equal(j.diagnosisChat, true);
  assert.equal(j.deepseekConfigured, true);
  assert.equal(j.deepseekModel, 'deepseek/deepseek-v4.1-flash:free');
  assert.equal(j.chatProvider, 'deepseek');
});

test('czat bot: darmowy DeepSeek pierwszy, zapas przy limicie', async () => {
  const ok = await callAiText('prompt', false, {
    deepseekConfigured: true, geminiConfigured: true,
    cloudflareConfigured: false, groqConfigured: false,
    opts: { providerOrder: ['deepseek', 'gemini', 'cloudflare', 'groq'] },
    callDeepSeekText: async () => ({ result: { reply: 'DeepSeek odpowiada.' },
      model: 'deepseek/deepseek-v4.1-flash:free', provider: 'deepseek' }),
    callGeminiText: async () => { throw new Error('nie wolac gemini'); },
  });
  assert.equal(ok.provider, 'deepseek');
  const limit = new Error('ai_http_429'); limit.status = 429;
  const fallback = await callAiText('prompt', false, {
    deepseekConfigured: true, geminiConfigured: true,
    cloudflareConfigured: false, groqConfigured: false,
    opts: { providerOrder: ['deepseek', 'gemini', 'cloudflare', 'groq'] },
    callDeepSeekText: async () => { throw limit; },
    callGeminiText: async () => ({ result: { reply: 'Zapas odpowiada.' },
      model: 'gemini-3.5-flash-lite', provider: 'gemini' }),
  });
  assert.equal(fallback.provider, 'gemini');
  assert.equal(fallback.fallbackFrom, 'deepseek');
  assert.equal(fallback.deepseekError, 'ai_http_429');
});

test('deepseek: darmowa trasa Vaaya, model free, JSON z odpowiedzi', async () => {
  const realFetch = globalThis.fetch;
  let seenUrl; let seenBody;
  globalThis.fetch = async (url, init) => {
    seenUrl = String(url); seenBody = JSON.parse(init.body);
    return { ok: true, json: async () => ({ choices: [{ message: {
      content: '{"reply":"Gdzie sprawdzić:\\n• bagnet oleju","action":"none","question":null}' } }] }) };
  };
  try {
    const out = await callDeepSeekText('prompt', 5000, 1000);
    assert.equal(seenUrl, 'https://vaaya.ai/api/llm/v1/chat/completions');
    assert.equal(seenBody.model, 'deepseek/deepseek-v4.1-flash:free');
    assert.equal(out.provider, 'deepseek');
    assert.match(out.result.reply, /bagnet oleju/);
  } finally { globalThis.fetch = realFetch; }
});

test('asystent instrukcji: sekcje i kroki, nie jeden ciag znakow', () => {
  const input = sanitizeDiagnosisChatInput({
    history: [{ role: 'user', text: 'Gdzie w tym aucie sprawdza się poziom oleju i jaki olej jest właściwy?' }],
    panel: 'instrukcja-obslugi', panelLabel: 'Instrukcja obsługi',
    panelTask: 'Odpowiadaj na podstawie fragmentów instrukcji obsługi zapisanej przy aucie.',
    panelContext: 'Instrukcja obsługi zapisana przy aucie.\nPoziom oleju:\nbagnet w komorze silnika.\nOlej: 5W-30, norma producenta.',
    make: 'Fiat', model: 'Freemont', year: 2012, engineCode: '939B5.000',
  });
  assert.match(input.panelContext, /Poziom oleju:\nbagnet/);
  const prompt = diagnosisChatPrompt(input);
  assert.match(prompt, /Gdzie sprawdzić:/);
  assert.match(prompt, /Jak sprawdzić krok po kroku:/);
  assert.match(prompt, /Nigdy jeden długi akapit/);
  const validated = validateDiagnosisChatResult({
    reply: 'Według instrukcji obsługi:\n\nGdzie sprawdzić:\n• bagnet oleju w komorze silnika\n\nJak sprawdzić krok po kroku:\n1. Wyłącz silnik.\n2. Wyjmij bagnet i wytrzyj go.\n\nWłaściwy olej:\n• 5W-30 według instrukcji',
    action: 'none', question: null }, input);
  assert.match(validated.reply, /Gdzie sprawdzić:\n• bagnet/);
  assert.match(validated.reply, /1\. Wyłącz silnik\.\n2\. Wyjmij bagnet/);
  assert.ok(validated.reply.split('\n').length >= 8);
});

test('estimate: typ kosztorysu EXPERT znany, walidacja operacji', async () => {
  const r = await post({type:'estimate', imageBase64: img, consent:true, consentVersion:'2026-12-20'});
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.type, 'estimate');
  assert.equal(j.stored, false);
  const v = validateResult('estimate', {
    operations: [
      {name:'Wymiana zderzaka przedniego', hours:2.5, partsPln:1400, paintPln:800},
      {name:'', hours:1, partsPln:100, paintPln:0},
      {name:'Absurd', hours:9999, partsPln:99999999, paintPln:-5},
      {name:'Reflektor lewy', hours:'1', partsPln:'900', paintPln:0},
    ],
    summary: 'Uszkodzony przód. Kosztorys orientacyjny.',
    uncertain: ['chłodnica'],
  });
  assert.equal(v.operations.length, 2);
  assert.equal(v.operations[0].partsPln, 1400);
  assert.equal(v.operations[1].hours, 1);
  assert.match(v.summary, /orientacyjny/);
  // 5.20: wytypowane części z cenami, widełki węższe niż 2x, pewność.
  const v2 = validateResult('estimate', {
    operations: [
      {part:'Błotnik przedni', side:'lewa', action:'wymiana', name:'Błotnik przedni lewy',
       hours:2, partsPln:600, paintPln:700, totalLowPln:1400, totalHighPln:1900,
       confidence:'wysoka', confidenceReason:'uszkodzenie dobrze widoczne na zdjęciu'},
      {part:'Wzmocnienie czołowe', side:'', action:'naprawa', name:'Wzmocnienie czołowe',
       hours:3, partsPln:500, paintPln:0, totalLowPln:100, totalHighPln:9000,
       confidence:'niska', confidenceReason:'możliwe uszkodzenie ukryte — do sprawdzenia na oględzinach'},
      {part:'Reflektor', side:'prawa', action:'wymiana', name:'Reflektor prawy',
       hours:1, partsPln:900, paintPln:0, confidence:'dziwna'},
    ],
    summary: 'Kosztorys orientacyjny.', uncertain: [],
  });
  assert.equal(v2.operations.length, 3);
  const [fender, beam, lamp] = v2.operations;
  assert.equal(fender.part, 'Błotnik przedni');
  assert.equal(fender.side, 'lewa');
  assert.equal(fender.action, 'wymiana');
  assert.equal(fender.confidence, 'wysoka');
  assert.equal(fender.totalLowPln, 1400);
  assert.equal(fender.totalHighPln, 1900);
  assert.ok(fender.totalHighPln < fender.totalLowPln * 2);
  // Absurdalne widełki 100-9000 zastąpione widełkami z pewności niskiej.
  const beamTotal = 3 * 150 + 500;
  assert.equal(beam.totalLowPln, Math.round(beamTotal * 0.8));
  assert.equal(beam.totalHighPln, Math.round(beamTotal * 1.45));
  assert.ok(beam.totalHighPln < beam.totalLowPln * 2);
  assert.match(beam.confidenceReason, /oględzinach/);
  // Nieznana pewność = średnia, widełki policzone lokalnie.
  assert.equal(lamp.confidence, 'srednia');
  assert.ok(lamp.totalLowPln < 1050 && lamp.totalHighPln > 1050);
});

test('fuel-receipt i trip-computer: typy spalania znane, walidacja liczb', async () => {
  for (const type of ['fuel-receipt', 'trip-computer']) {
    const r = await post({type, imageBase64: img, consent:true, consentVersion:'2026-12-20'});
    assert.equal(r.status, 200);
    const j = await r.json();
    assert.equal(j.type, type);
    assert.equal(j.stored, false);
  }
  const v = validateResult('fuel-receipt', {
    liters: 48.2, pricePerLiter: 6.19, totalCost: 298.36,
    fuelType: 'Diesel', date: '24.12.2026', uncertain: [],
  });
  assert.equal(v.liters, 48.2);
  assert.equal(v.date, '2026-12-24');
  const bad = validateResult('trip-computer', {
    averageConsumption: 620, mileageKm: 116604, uncertain: [],
  });
  assert.equal(bad.averageConsumption, null);
  assert.ok(bad.uncertain.includes('averageConsumption'));
  assert.equal(bad.mileageKm, 116604);
});

test.after(() => server.close());

// Koszty podróży 5.28: obwieszczenia CPN i ceny ładowania (Michał 2026-12-25).
const fuelPrices = await import('../src/fuelPrices.mjs');

test('5.28 obwieszczenie gov.pl 24-28 grudnia 2026 (zapisany przykład)', () => {
  const html = `<html><body><p>23.12.2026</p>
    <p>Benzyna 95 – 5,93 zł/l, benzyna 98 – 6,57 zł/l, olej napędowy – 6,97 zł/l.
    Maksymalne ceny detaliczne paliw obowiązujące w dniach 24-28 grudnia 2026 r.</p>
    <p>Minister Energii podał maksymalne ceny paliw, które będą obowiązywać w dniach 24-28 grudnia 2026 r.:</p>
    <ul><li>benzyna 95 – 5,93 zł/l</li><li>benzyna 98 – 6,57 zł/l</li>
    <li>olej napędowy – 6,97 zł/l</li></ul></body></html>`;
  const parsed = fuelPrices.parseGovCpnArticle(html);
  assert.deepEqual(parsed, {
    from: '2026-12-24', to: '2026-12-28',
    prices: { pb95: 5.93, pb98: 6.57, diesel: 6.97 }, source: 'gov.pl',
  });
});

test('5.28 tekst Monitora Polskiego poz. 1257: ceny brutto po VAT', () => {
  const text = `dla benzyny silnikowej bezołowiowej 95 (CN 2710 12 45):
    a) wynosi 5,48 zł za 1 dm3, b) powiększona o podatek od towarów i usług wynosi 5,92 zł za 1 l;
    dla benzyny silnikowej bezołowiowej 98 (CN 2710 12 49):
    a) wynosi 6,07 zł za 1 dm3, b) powiększona o podatek od towarów i usług wynosi 6,55 zł za 1 l;
    dla oleju napędowego (CN 2710 19 42): a) wynosi 6,39 zł za 1 dm3,
    b) powiększona o podatek od towarów i usług wynosi 6,91 zł za 1 l.`;
  assert.deepEqual(fuelPrices.parseMonitorPolskiText(text),
    { pb95: 5.92, pb98: 6.55, diesel: 6.91 });
});

test('5.28 lista REFLEX: limity CPN i link prognozy', () => {
  const html = `<a href="/wiadomosci/reflex-olej-napedowy-ponownie-podrozeje">REFLEX: Olej napędowy ponownie podrożeje</a>
    <p>Maksymalne ceny paliw ciekłych na stacjach paliw od czwartku 24 do poniedziałku 28 grudnia br.:
    Pb95 - 5,93 zł za 1 l; Pb98 - 6,57 zł za 1 l; ON - 6,97 zł za 1 l. 23 gru 2026</p>
    <p>Maksymalne ceny paliw ciekłych na stacjach paliw od środy 23 br.:
    Pb95 - 5,92 zł za 1 l; Pb98 - 6,55 zł za 1 l; ON - 6,91 zł za 1 l. 22 gru 2026</p>`;
  const parsed = fuelPrices.parseReflexNews(html, 2026);
  assert.equal(parsed.announcements.length, 1);
  assert.deepEqual(parsed.announcements[0], {
    from: '2026-12-24', to: '2026-12-28',
    prices: { pb95: 5.93, pb98: 6.57, diesel: 6.97 }, source: 'reflex.com.pl',
  });
  assert.match(parsed.forecastLink, /reflex-olej/);
});

test('5.28 prognoza tygodniowa REFLEX oznaczona jako prognoza', () => {
  const html = `<p>Prognoza średnich cen detalicznych na tydzień 52 (21 - 25.12.2026)
    • Benzyna bezołowiowa 95: 5,76 zł/l ( -5 gr/l)
    • Benzyna bezołowiowa 98: 6,40 zł/l ( -5 gr/l)
    • Olej napędowy: 6,87 zł/l (+13 gr/l)
    • Autogaz: 3,78 zł/l (-7 gr/l)</p>`;
  const forecast = fuelPrices.parseReflexForecast(html);
  assert.equal(forecast.forecast, true);
  assert.equal(forecast.from, '2026-12-21');
  assert.equal(forecast.to, '2026-12-25');
  assert.deepEqual(forecast.prices, { pb95: 5.76, pb98: 6.4, diesel: 6.87, lpg: 3.78 });
});

test('5.28 ceny ładowania EIPA z historią do wykresu', () => {
  const html = `<p>Według rejestru EIPA prowadzonego przez UDT na 24 grudnia 2026
    mediana ceny ładowania bez abonamentu i umowy z operatorem wynosi w Polsce
    1,95 zł/kWh na ładowarkach AC, 2,40 zł/kWh na stacjach DC do 149 kW
    i 2,99 zł/kWh na stacjach HPC od 150 kW.</p>
    <p>Mediany dzień po dniu (31 ostatnich zestawień) Dzień AC DC do 149 kW HPC od 150 kW
    24.12.2026 1,95 zł 2,40 zł 2,99 zł 23.12.2026 1,95 zł 2,40 zł 2,99 zł</p>`;
  const charging = fuelPrices.parseChargingPrices(html);
  assert.equal(charging.date, '2026-12-24');
  assert.deepEqual([charging.ac, charging.dc, charging.hpc], [1.95, 2.4, 2.99]);
  assert.equal(charging.history.length, 2);
});

test('5.28 raport: dziś, jutro, różnica, historia, koniec CPN = prognoza', () => {
  const announcements = [
    { from: '2026-12-24', to: '2026-12-28', prices: { pb95: 5.93, pb98: 6.57, diesel: 6.97 }, source: 'gov.pl' },
    { from: '2026-12-29', to: '2026-12-29', prices: { pb95: 5.99, pb98: 6.63, diesel: 7.05 }, source: 'gov.pl' },
  ];
  const report = fuelPrices.buildFuelPriceReport({ announcements, today: '2026-12-28' });
  assert.equal(report.today.prices.diesel, 6.97);
  assert.equal(report.tomorrow.prices.diesel, 7.05);
  assert.equal(report.diffTomorrow.diesel, 0.08);
  assert.equal(report.cpnActive, true);
  assert.ok(report.history.length >= 5);
  const ended = fuelPrices.buildFuelPriceReport({
    announcements,
    forecast: { from: '2027-01-04', to: '2027-01-10', prices: { diesel: 7.2 }, source: 'REFLEX', forecast: true },
    today: '2027-01-05',
  });
  assert.equal(ended.cpnActive, false);
  assert.equal(ended.forecast.prices.diesel, 7.2);
});

test('5.28 endpoint /v1/fuel-prices wymaga autoryzacji instalacji', async () => {
  const r = await fetch(base + '/v1/fuel-prices');
  assert.equal(r.status, 401);
});

const knowledge = await import('../src/knowledgeBase.mjs');
const kbHeaders = { 'X-PilnujAuto-Install': 'test-install-123456', 'Content-Type': 'application/json' };

test('5.29 baza wiedzy: seed Freemonta i Vectry, szukanie po kodzie silnika', () => {
  const kb = new knowledge.KnowledgeBase({ dataPath: `/tmp/pilnujauto-test-knowledge-none-${process.pid}.json` });
  const freemont = kb.find({ make: 'Fiat', model: 'Freemont', year: 2012, engineCode: '939B5.000' });
  assert.equal(freemont.facts.oil.viscosity, '5W-30');
  assert.match(freemont.facts.oil.spec, /9\.55535-S1/);
  assert.equal(kb.find({ make: 'Opel', model: 'Vectra C', year: 2006, engineCode: 'Z19DT' }).facts.oil.capacity, '4,3 l z wymianą filtra');
  // 5.40: model z dowodu „Vectra” znajduje wpis „Vectra C”
  // z katalogowym zużyciem producenta ze źródłem (koszt trasy A-B).
  const vectra540 = kb.find({ make: 'Opel', model: 'Vectra', year: 2006, engineCode: 'Z19DT' });
  assert.match(vectra540.facts.guideData.zuzycie['Zużycie katalogowe (cykl mieszany)'].value, /5,8 l\/100 km/);
  assert.ok(vectra540.facts.guideData.zuzycie['Zużycie katalogowe (cykl mieszany)'].source);
  assert.match(freemont.facts.guideData.zuzycie['Zużycie katalogowe (cykl mieszany)'].value, /6,4 l\/100 km/);
  assert.equal(kb.findExactEngine({ make: 'Opel', model: 'Vectra', year: 2006, engineCode: 'Z19DTH' }), null);
  assert.equal(kb.find({ make: 'Fiat', model: 'Freemont', year: 2020, engineCode: '939B5.000' }), null);
  assert.equal(kb.find({ make: 'Seat', model: 'Ibiza', year: 2018, engineCode: '' }), null);
});

test('5.29 baza wiedzy: dopisanie faktow, laczenie bez nadpisywania, odrzucanie VIN i dlugich tekstow', () => {
  const kb = new knowledge.KnowledgeBase({ seedPath: '/tmp/brak-seeda.json', dataPath: `/tmp/pilnujauto-test-knowledge-none-${process.pid}.json` });
  const saved = kb.contribute({
    make: 'Seat', model: 'Ibiza', year: 2018, engineCode: 'CHZL', engine: '1.0 TSI 95 KM',
    facts: { oil: { viscosity: '0W-20', spec: 'VW 508.00', capacity: '4,0 l z wymianą filtra' } },
    source: 'instrukcja obsługi Seat Ibiza 2018',
  });
  assert.equal(saved.facts.oil.spec, 'VW 508.00');
  const merged = kb.contribute({
    make: 'Seat', model: 'Ibiza', year: 2018, engineCode: 'CHZL',
    facts: { oil: { viscosity: '5W-30', spec: '', capacity: '' }, intervals: { 'Filtr powietrza': 'wymiana co 60000 km' } },
    source: 'instrukcja obsługi Seat Ibiza 2018',
  });
  assert.equal(merged.facts.oil.viscosity, '0W-20');
  assert.equal(merged.facts.intervals['Filtr powietrza'], 'wymiana co 60000 km');
  assert.equal(merged.contributions, 2);
  assert.equal(kb.contribute({ make: 'Seat', model: 'Ibiza', facts: { oil: { viscosity: 'WVWZZZ1KZAW000001', spec: '', capacity: '' } } }), null);
  assert.equal(kb.contribute({ make: 'Seat', model: 'Ibiza', facts: { intervals: { X: 'a'.repeat(300) } } }), null);
  assert.equal(kb.contribute({ make: '', model: 'Ibiza', facts: { oil: { viscosity: '0W-20' } } }), null);
});

test('5.29 endpointy /v1/knowledge: autoryzacja, odczyt, dopisanie, eksport JSON i CSV', async () => {
  assert.equal((await fetch(base + '/v1/knowledge?make=Fiat&model=Freemont')).status, 401);
  const found = await (await fetch(base + '/v1/knowledge?make=Fiat&model=Freemont&year=2012&engineCode=939B5.000', { headers: kbHeaders })).json();
  assert.equal(found.found, true);
  assert.equal(found.entry.facts.oil.viscosity, '5W-30');
  const missing = await (await fetch(base + '/v1/knowledge?make=Seat&model=Arona&year=2019', { headers: kbHeaders })).json();
  assert.equal(missing.found, false);
  const post = await fetch(base + '/v1/knowledge', {
    method: 'POST', headers: kbHeaders,
    body: JSON.stringify({ make: 'Seat', model: 'Arona', year: 2019, engineCode: 'DKJA', facts: { oil: { viscosity: '0W-20', spec: 'VW 508.00', capacity: '' } }, source: 'instrukcja obsługi Seat Arona 2019' }),
  });
  assert.equal(post.status, 200);
  const bad = await fetch(base + '/v1/knowledge', { method: 'POST', headers: kbHeaders, body: JSON.stringify({ make: 'Seat' }) });
  assert.equal(bad.status, 400);
  const exported = await (await fetch(base + '/v1/knowledge/export', { headers: kbHeaders })).json();
  assert.ok(exported.entries.some((e) => e.model === 'Arona'));
  const csv = await (await fetch(base + '/v1/knowledge/export?format=csv', { headers: kbHeaders })).text();
  assert.match(csv, /marka;model;rocznik_od/);
  assert.match(csv, /Freemont/);
});

test('5.30 aktualności rynku: CPN, jutro, trend, prognoza, EIPA, Niemcy', () => {
  const announcements = [
    { from: '2026-12-10', to: '2026-12-10', prices: { pb95: 5.9, pb98: 6.5, diesel: 6.8 }, source: 'gov.pl' },
    { from: '2026-12-24', to: '2026-12-28', prices: { pb95: 5.93, pb98: 6.57, diesel: 6.97 }, source: 'gov.pl' },
    { from: '2026-12-29', to: '2026-12-29', prices: { pb95: 5.99, pb98: 6.63, diesel: 7.05 }, source: 'gov.pl' },
  ];
  const news = fuelPrices.buildMarketNews({
    announcements,
    forecast: { from: '2026-12-21', to: '2026-12-25', prices: { pb95: 5.76, diesel: 6.87, lpg: 3.78 }, source: 'REFLEX', forecast: true },
    charging: {
      date: '2026-12-24', ac: 1.95, dc: 2.4, hpc: 2.99,
      history: [
        { date: '2026-12-10', ac: 1.9, dc: 2.3, hpc: 2.9 },
        { date: '2026-12-24', ac: 1.95, dc: 2.4, hpc: 2.99 },
      ],
      source: 'rejestr EIPA (UDT), zestawienie tylkoelektryki.pl',
    },
    today: '2026-12-28',
  });
  assert.ok(news.length >= 6 && news.length <= 8);
  assert.ok(news.every((n) => n.title && n.date && n.source && n.url.startsWith('https://')));
  assert.equal(news[0].date, '2027-01-01');
  const de = news.find((n) => n.country === 'DE');
  assert.match(de.title, /16,7 centa/);
  assert.equal(de.trend, 'up');
  const tomorrow = news.find((n) => n.id.startsWith('cpn-jutro'));
  assert.match(tomorrow.title, /rosną/);
  assert.match(tomorrow.summary, /olej napędowy \+8 gr\/l/);
  const trend = news.find((n) => n.id.startsWith('trend-cpn'));
  assert.equal(trend.trend, 'up');
  assert.match(trend.summary, /olej napędowy: rośnie/);
  const forecastNews = news.find((n) => n.id.startsWith('prognoza-reflex'));
  assert.match(forecastNews.summary, /nie pewnik/);
  const eipa = news.find((n) => n.id.startsWith('eipa-'));
  assert.match(eipa.summary, /DC 2,40 zł\/kWh/);
  assert.ok(news.some((n) => n.id === 'cpn-do-2026-12-31'));
  const sorted = [...news].sort((a, b) => b.date.localeCompare(a.date));
  assert.deepEqual(news.map((n) => n.date), sorted.map((n) => n.date));
});

test('5.30 trend cen i brak źródeł: bez zgadywania aktualności', () => {
  assert.equal(fuelPrices.priceTrend([{ date: '2026-12-24', value: 6.97 }]), null);
  const down = fuelPrices.priceTrend([
    { date: '2026-12-10', value: 7.1 }, { date: '2026-12-24', value: 6.9 },
  ]);
  assert.equal(down.direction, 'down');
  assert.equal(down.change, -0.2);
  const stable = fuelPrices.priceTrend([
    { date: '2026-12-10', value: 6.97 }, { date: '2026-12-24', value: 6.98 },
  ]);
  assert.equal(stable.direction, 'stable');
  const empty = fuelPrices.buildMarketNews({ announcements: [], today: '2026-06-01' });
  assert.deepEqual(empty, []);
});

test('5.34 endpoint /v1/pro-guides: autoryzacja, statusy i źródła przy punktach', async () => {
  assert.equal((await fetch(base + '/v1/pro-guides')).status, 401);
  const data = await (await fetch(base + '/v1/pro-guides', { headers: kbHeaders })).json();
  assert.equal(data.ok, true);
  assert.ok(data.version);
  assert.ok(Array.isArray(data.guides) && data.guides.length > 0);
  const verified = data.guides.filter((g) => g.verification.status === 'zweryfikowana');
  const drafts = data.guides.filter((g) => g.verification.status === 'w-weryfikacji');
  assert.ok(verified.length > 0);
  // 2026-12-25.3: wszystkie instrukcje zatwierdzone, szkiców może nie być.
  const vectraTiming = data.guides.find((g) => g.id === 'pro-vectra-rozrzad');
  const vectraBelt = data.guides.find((g) => g.id === 'pro-vectra-pasek-osprzetu');
  assert.equal(vectraTiming.verification.status, 'zweryfikowana');
  assert.equal(vectraBelt.verification.status, 'zweryfikowana');
  // Zweryfikowana tylko z zaliczonymi punktami ze źródłami.
  assert.ok(verified.every((g) => g.verification.checklist.every(
    (c) => c.done === true && typeof c.source === 'string' && c.source.trim())));
  // Szkice bez zaliczonych punktów z góry.
  assert.ok(drafts.every((g) => g.verification.checklist.every((c) => c.done === false)));
  const klima = data.guides.find((g) => g.id === 'pro-klimatyzacja');
  assert.equal(klima.verification.status, 'zweryfikowana');
  assert.ok(klima.sources.length > 0 && klima.full.steps.length > 0);
  const cabin = data.guides.find((g) => g.id === 'pro-vectra-filtr-kabinowy');
  assert.equal(cabin.verification.status, 'zweryfikowana');
});

const engineGuides = await import('../src/engineGuides.mjs');
const { loadProGuides } = await import('../src/proGuides.mjs');

test('5.36 baza wiedzy: dane silnika guideData tylko ze źródłem, dokładny kod silnika', () => {
  const kb = new knowledge.KnowledgeBase({ seedPath: '/tmp/brak-seeda.json', dataPath: `/tmp/pilnujauto-test-knowledge-none-${process.pid}.json` });
  const saved = kb.contribute({
    make: 'Seat', model: 'Ibiza', year: 2018, engineCode: 'CHZL',
    facts: { guideData: { olej: {
      'Filtr oleju': { value: 'MANN W 712/95', source: 'katalog MANN Seat Ibiza CHZL' },
      'Moment korka spustowego': { value: '30 Nm', source: '' },
    } } },
    source: 'katalog MANN',
  });
  assert.equal(saved.facts.guideData.olej['Filtr oleju'].value, 'MANN W 712/95');
  // Dana bez źródła nie wchodzi do bazy.
  assert.equal(saved.facts.guideData.olej['Moment korka spustowego'], undefined);
  assert.equal(kb.findExactEngine({ make: 'Seat', model: 'Ibiza', year: 2018, engineCode: 'CHZL' }).engineCode, 'CHZL');
  // Inny kod silnika i brak kodu: brak wpisu, dane nie przechodzą.
  assert.equal(kb.findExactEngine({ make: 'Seat', model: 'Ibiza', year: 2018, engineCode: 'CHZJ' }), null);
  assert.equal(kb.findExactEngine({ make: 'Seat', model: 'Ibiza', year: 2018, engineCode: '' }), null);
  // Seed: Freemont 939B5.000 i Vectra Z19DT z danymi instrukcji.
  const seeded = new knowledge.KnowledgeBase({ dataPath: `/tmp/pilnujauto-test-knowledge-none-${process.pid}.json` });
  assert.match(seeded.findExactEngine({ make: 'Fiat', model: 'Freemont', year: 2012, engineCode: '939B5.000' }).facts.guideData.olej['Olej'].value, /9\.55535-S1/);
  assert.match(seeded.findExactEngine({ make: 'Opel', model: 'Vectra C', year: 2006, engineCode: 'Z19DT' }).facts.guideData.rozrzad['Zestaw rozrządu z pompą wody'].value, /INA 530 0624 30/);
  assert.equal(seeded.findExactEngine({ make: 'Opel', model: 'Vectra C', year: 2006, engineCode: 'Z19DTH' }), null);
});

test('5.36 generowanie instrukcji pod silnik: procedura ogólna + dane ze źródłami, braki oznaczone', () => {
  const kb = new knowledge.KnowledgeBase({ dataPath: `/tmp/pilnujauto-test-knowledge-none-${process.pid}.json` });
  const guides = loadProGuides().guides;
  const car = { make: 'Fiat', model: 'Freemont', year: 2012, engineCode: '939B5.000' };
  const result = engineGuides.generateEngineGuide(guides, kb.findExactEngine(car), { ...car, service: 'olej' });
  assert.equal(result.generated, true);
  assert.equal(result.guide.generatedForEngineCode, '939B5.000');
  assert.ok(result.guide.engineData.every((d) => d.value && d.source));
  assert.match(result.guide.engineData[0].value, /5W-30/);
  // Brakująca dana oznaczona wprost, bez zgadywania.
  assert.ok(result.guide.missingData.includes('Filtr oleju'));
  assert.ok(result.guide.full.checkpoints.some((c) => c.includes('Brak danej w bazie wiedzy: Filtr oleju')));
  assert.ok(result.guide.full.checkpoints.some((c) => c.includes('Dane silnika 939B5.000')));
  assert.equal(result.guide.verification.status, 'zweryfikowana');
  assert.ok(result.guide.verification.checklist.every((c) => c.done && c.source));
  // Ręczna instrukcja modelowa ma pierwszeństwo (rozrząd Freemonta, olej Vectry).
  assert.deepEqual(
    engineGuides.generateEngineGuide(guides, kb.findExactEngine(car), { ...car, service: 'rozrzad' }),
    { generated: false, reason: 'manual_guide', manualGuideId: 'pro-rozrzad-freemont' });
  const vectra = { make: 'Opel', model: 'Vectra C', year: 2006, engineCode: 'Z19DT' };
  assert.equal(
    engineGuides.generateEngineGuide(guides, kb.findExactEngine(vectra), { ...vectra, service: 'olej' }).manualGuideId,
    'pro-vectra-olej');
  // Z19DTH nie dostaje danych Z19DT.
  const stronger = { ...vectra, engineCode: 'Z19DTH' };
  assert.equal(kb.findExactEngine(stronger), null);
  assert.equal(
    engineGuides.generateEngineGuide(guides, kb.findExactEngine(stronger), { ...stronger, service: 'olej' }).generated,
    false);
  // Wpis innego silnika odrzucony także przy bezpośrednim wywołaniu.
  assert.equal(
    engineGuides.generateEngineGuide(guides, kb.findExactEngine(vectra), { ...stronger, service: 'plyn-chlodniczy' }).reason,
    'engine_code_mismatch');
});

test('5.36 endpoint /v1/pro-guides/engine: autoryzacja, generowanie, pierwszeństwo ręcznych', async () => {
  assert.equal((await fetch(base + '/v1/pro-guides/engine?make=Fiat&model=Freemont&engineCode=939B5.000')).status, 401);
  const one = await (await fetch(base + '/v1/pro-guides/engine?make=Fiat&model=Freemont&year=2012&engineCode=939B5.000&service=olej', { headers: kbHeaders })).json();
  assert.equal(one.generated, true);
  assert.equal(one.guide.generatedForEngineCode, '939B5.000');
  const all = await (await fetch(base + '/v1/pro-guides/engine?make=Opel&model=Vectra%20C&year=2006&engineCode=Z19DT', { headers: kbHeaders })).json();
  assert.equal(all.found, true);
  assert.equal(all.manual.olej, 'pro-vectra-olej');
  assert.ok(all.guides.every((g) => g.generated && g.generatedForEngineCode === 'Z19DT'));
  assert.ok(!all.guides.some((g) => g.service === 'olej'));
  const other = await (await fetch(base + '/v1/pro-guides/engine?make=Opel&model=Vectra%20C&year=2006&engineCode=Z19DTH&service=olej', { headers: kbHeaders })).json();
  assert.equal(other.generated, false);
  const bad = await fetch(base + '/v1/pro-guides/engine?make=Fiat&model=Freemont', { headers: kbHeaders });
  assert.equal(bad.status, 400);
  const health = await (await fetch(base + '/health')).json();
  assert.equal(health.engineGuides, true);
});

// 5.38 tryb autora: hasło administratora sprawdza serwer (Michał
// 2026-12-25). Pierwsze ustawienie przez autora, limit błędnych prób,
// token autora i unieważnienie od razu bez nowej APK. Hasła testowe
// poniżej są fikcyjne i nie mają związku z hasłem autora.
const authorHeaders = { 'Content-Type': 'application/json', 'X-PilnujAuto-Install': 'test-install-author-538' };
const authorPost = (path, body, headers = authorHeaders) =>
  fetch(base + path, { method: 'POST', headers, body: JSON.stringify(body) });

test('5.38 autor: status, pierwsze ustawienie hasła, token i zamknięcie ustawiania', async () => {
  assert.equal((await fetch(base + '/v1/author/status')).status, 401);
  const before = await (await fetch(base + '/v1/author/status', { headers: authorHeaders })).json();
  assert.equal(before.configured, false);
  assert.equal(before.setupOpen, true);
  const weak = await authorPost('/v1/author/setup', { password: 'krotkie' });
  assert.equal(weak.status, 400);
  const setup = await authorPost('/v1/author/setup', { password: 'fikcyjne-haslo-testowe-538' });
  const setupJson = await setup.json();
  assert.equal(setup.status, 200);
  assert.ok(setupJson.token && setupJson.expiresAt);
  assert.match(setupJson.record, /^scrypt:[0-9a-f]{32}:[0-9a-f]{64}$/);
  const again = await authorPost('/v1/author/setup', { password: 'inne-fikcyjne-haslo-538' });
  assert.equal(again.status, 409);
  const after = await (await fetch(base + '/v1/author/status', { headers: authorHeaders })).json();
  assert.equal(after.configured, true);
  assert.equal(after.setupOpen, false);
  const health = await (await fetch(base + '/health')).json();
  assert.equal(health.authorAuth, true);
});

test('5.38 autor: błędne hasło nie odblokowuje, poprawne zwraca ważny token', async () => {
  const bad = await authorPost('/v1/author/unlock', { password: 'zle-fikcyjne-haslo' });
  assert.equal(bad.status, 401);
  const ok = await authorPost('/v1/author/unlock', { password: 'fikcyjne-haslo-testowe-538' });
  const okJson = await ok.json();
  assert.equal(ok.status, 200);
  const verify = await (await authorPost('/v1/author/verify', { token: okJson.token })).json();
  assert.equal(verify.valid, true);
  const forged = await (await authorPost('/v1/author/verify', { token: okJson.token + 'x' })).json();
  assert.equal(forged.valid, false);
});

test('5.38 autor: limit błędnych prób blokuje dalsze zgadywanie', async () => {
  const headers = { 'Content-Type': 'application/json', 'X-PilnujAuto-Install': 'test-install-author-lock' };
  let last;
  for (let i = 0; i < 5; i++) {
    last = await authorPost('/v1/author/unlock', { password: 'zgadywane-haslo-' + i }, headers);
  }
  assert.equal(last.status, 429);
  const lockedJson = await last.json();
  assert.equal(lockedJson.error, 'locked');
  assert.ok(lockedJson.retryAfterSeconds > 0);
  // Nawet poprawne hasło czeka do końca blokady dla tej instalacji.
  const during = await authorPost('/v1/author/unlock', { password: 'fikcyjne-haslo-testowe-538' }, headers);
  assert.equal(during.status, 429);
});

test('5.38 autor: unieważnienie hasła działa od razu i kasuje tokeny', async () => {
  const ok = await (await authorPost('/v1/author/unlock', { password: 'fikcyjne-haslo-testowe-538' })).json();
  const badRevoke = await authorPost('/v1/author/revoke', { password: 'zle-fikcyjne-haslo' });
  assert.equal(badRevoke.status, 401);
  const revoke = await authorPost('/v1/author/revoke', { password: 'fikcyjne-haslo-testowe-538' });
  assert.equal(revoke.status, 200);
  const verify = await (await authorPost('/v1/author/verify', { token: ok.token })).json();
  assert.equal(verify.valid, false);
  assert.equal(verify.configured, false);
  const unlock = await authorPost('/v1/author/unlock', { password: 'fikcyjne-haslo-testowe-538' });
  assert.equal(unlock.status, 409);
  // Po unieważnieniu autor ustawia nowe hasło; stare nie działa.
  const setup = await authorPost('/v1/author/setup', { password: 'nowe-fikcyjne-haslo-538' });
  assert.equal(setup.status, 200);
  const oldPassword = await authorPost('/v1/author/unlock', { password: 'fikcyjne-haslo-testowe-538' });
  assert.equal(oldPassword.status, 401);
});

test('5.43 odczyty bazy wiedzy nie wpadają w limit AI: 40 pobrań katalogowego zużycia bez 401', async () => {
  const headers = { 'X-PilnujAuto-Install': 'inst-test-limit-odczytow-543' };
  let last = null;
  for (let i = 0; i < 40; i += 1) {
    const r = await fetch(
      base + '/v1/knowledge?make=Opel&model=Vectra&year=2006&engineCode=Z19DT',
      { headers },
    );
    assert.equal(r.status, 200, `pobranie ${i + 1}`);
    last = await r.json();
  }
  assert.equal(last.found, true);
  assert.match(last.entry.facts.guideData.zuzycie['Zużycie katalogowe (cykl mieszany)'].value, /5,8 l\/100 km/);
  const freemont = await (await fetch(
    base + '/v1/knowledge?make=Fiat&model=Freemont&year=2012&engineCode=939B5.000',
    { headers },
  )).json();
  assert.match(freemont.entry.facts.guideData.zuzycie['Zużycie katalogowe (cykl mieszany)'].value, /6,4 l\/100 km/);
  // Zły identyfikator instalacji nadal 401, a nie 429.
  const bad = await fetch(base + '/v1/knowledge?make=Opel&model=Vectra', {
    headers: { 'X-PilnujAuto-Install': 'krotki' },
  });
  assert.equal(bad.status, 401);
});

test('5.45 kosztorys EXPERT z opisu usterki: walidacja, prompt pod silnik, operacje z widełkami', async () => {
  const headers = { 'Content-Type': 'application/json', 'X-PilnujAuto-Install': 'inst-test-kosztorys-opis-545' };
  // Bez opisu: 400 bad_description, AI nie jest wołane.
  const bad = await fetch(base + '/v1/estimate-text', {
    method: 'POST', headers, body: JSON.stringify({ description: '' }),
  });
  assert.equal(bad.status, 400);
  assert.equal((await bad.json()).error, 'bad_description');
  // Health ogłasza kosztorys z opisu.
  const health = await (await fetch(base + '/health')).json();
  assert.equal(health.estimateText, true);
  // Sanityzacja: VIN i tablica nie przechodzą, opis przycięty.
  const input = sanitizeEstimateTextInput({
    description: '  Głośne koło dwumasowe, stuka na postoju i cichnie po wciśnięciu sprzęgła  ',
    make: 'Opel', model: 'Vectra', year: 2006, engine: '1,9 l 120 KM',
    engineCode: 'Z19DT', fuel: 'Diesel', vin: 'W0L0ZCF0000000000',
    plate: 'XXX00000', photoCount: 9,
  });
  assert.equal(input.engineCode, 'Z19DT');
  assert.equal(input.vin, undefined);
  assert.equal(input.plate, undefined);
  assert.equal(input.photoCount, 4);
  const prompt = estimateTextPrompt(input);
  assert.match(prompt, /kod silnika Z19DT/);
  assert.match(prompt, /Głośne koło dwumasowe/);
  assert.match(prompt, /zestaw sprzęgła/);
  assert.match(prompt, /bez numerów części\/OEM/);
  assert.doesNotMatch(prompt, /W0L0ZCF|XXX00000/);
  // Wynik AI walidowany jak kosztorys ze zdjęć: części, robocizna,
  // widełki węższe niż 2x, pewność z powodem.
  const out = await handleEstimateText(input, {
    callAiText: async () => ({ model: 'test', provider: 'test', result: {
      operations: [
        { part: 'Koło dwumasowe', side: '', action: 'wymiana', name: 'Koło dwumasowe',
          hours: 6, partsPln: 1600, paintPln: 0, totalLowPln: 2200, totalHighPln: 3000,
          confidence: 'srednia', confidenceReason: 'objawy typowe dla koła dwumasowego' },
        { part: 'Zestaw sprzęgła', side: '', action: 'wymiana', name: 'Zestaw sprzęgła',
          hours: 0, partsPln: 900, paintPln: 0, totalLowPln: 750, totalHighPln: 1100,
          confidence: 'srednia', confidenceReason: 'wymieniany razem z kołem dwumasowym' },
        { part: 'Absurd', side: '', action: 'wymiana', name: 'Absurd',
          hours: 9999, partsPln: 99999999, paintPln: -5 },
      ],
      summary: 'Kosztorys orientacyjny z opisu, ostateczna cena po oględzinach.',
      uncertain: [], notes: [],
    } }),
  });
  assert.equal(out.result.operations.length, 2);
  const [dmf, clutch] = out.result.operations;
  assert.equal(dmf.hours, 6);
  assert.equal(dmf.partsPln, 1600);
  assert.ok(dmf.totalHighPln < dmf.totalLowPln * 2);
  assert.match(dmf.confidenceReason, /dwumasowego/);
  assert.equal(clutch.hours, 0);
  // Mock endpointu: opis przechodzi, stored:false.
  const ok = await fetch(base + '/v1/estimate-text', {
    method: 'POST', headers,
    body: JSON.stringify({ description: 'Głośne koło dwumasowe', make: 'Opel', model: 'Vectra', engineCode: 'Z19DT' }),
  });
  assert.equal(ok.status, 200);
  const okJson = await ok.json();
  assert.equal(okJson.stored, false);
  assert.ok(Array.isArray(okJson.result.operations));
});

test('5.46 Tankerkönig: sortowanie po cenie, cache i limit 1/min, bez klucza panel jak dotąd', async () => {
  const tk = await import('../src/tankerkoenig.mjs');
  tk._resetTankerkoenigForTests();
  // Bez klucza: configured:false, zero zapytań do Tankerkönig.
  let calls = 0;
  const noKey = await tk.getGermanStations({
    lat: 48.8, lng: 9.82, type: 'diesel', apiKey: '',
    fetchImpl: async () => { calls += 1; throw new Error('nie wołać'); },
  });
  assert.equal(noKey.configured, false);
  assert.equal(calls, 0);
  const payload = { ok: true, stations: [
    { id: 'b', name: 'Droższa', brand: 'B', street: 'Hauptstr.', houseNumber: '2',
      postCode: '73525', place: 'Schwäbisch Gmünd', dist: 1.2, diesel: 1.899, isOpen: true },
    { id: 'a', name: 'Tańsza', brand: 'A', street: 'Lorcher Str.', houseNumber: '108',
      postCode: '73529', place: 'Schwäbisch Gmünd', dist: 4.5, diesel: 1.799, isOpen: true },
    { id: 'c', name: 'Bez ceny', brand: 'C', dist: 0.5, diesel: false, isOpen: false },
  ] };
  let seenUrl = '';
  const fetchImpl = async (url) => {
    calls += 1; seenUrl = url;
    return { ok: true, json: async () => payload };
  };
  const t0 = Date.now();
  const first = await tk.getGermanStations({
    lat: 48.799, lng: 9.819, type: 'diesel', apiKey: 'test-key',
    fetchImpl, now: t0,
  });
  assert.equal(first.configured, true);
  assert.match(seenUrl, /rad=25&sort=price&type=diesel/);
  assert.deepEqual(first.stations.map((s) => s.id), ['a', 'b']);
  assert.equal(first.stations[0].priceEur, 1.799);
  // Cache: to samo zapytanie bez drugiego wywołania Tankerkönig.
  const cached = await tk.getGermanStations({
    lat: 48.801, lng: 9.821, type: 'diesel', apiKey: 'test-key',
    fetchImpl, now: t0 + 1000,
  });
  assert.equal(cached.cached, true);
  assert.equal(calls, 1);
  // Limit 1/min: inny typ w tej samej minucie = rate_limited.
  await assert.rejects(
    tk.getGermanStations({ lat: 48.8, lng: 9.82, type: 'e5',
      apiKey: 'test-key', fetchImpl, now: t0 + 2000 }),
    (e) => e.code === 'rate_limited' && e.retryAfterSec > 0);
  await assert.rejects(
    tk.getGermanStations({ lat: 52.2, lng: 21.0, type: 'diesel',
      apiKey: 'test-key', fetchImpl, now: t0 + 120000 }),
    (e) => e.code === 'bad_coords');
  tk._resetTankerkoenigForTests();
});

test('5.46 endpoint /v1/fuel-prices/de: autoryzacja i walidacja bez wołania Tankerkönig', async () => {
  const noAuth = await fetch(base + '/v1/fuel-prices/de?lat=48.8&lng=9.82&type=diesel');
  assert.equal(noAuth.status, 401);
  const bad = await fetch(base + '/v1/fuel-prices/de?lat=48.8&lng=9.82&type=lpg',
    { headers: { 'X-PilnujAuto-Install': 'test-install-123456' } });
  assert.equal(bad.status, 400);
  assert.equal((await bad.json()).error, 'bad_type');
  const h = await (await fetch(base + '/health')).json();
  assert.equal(typeof h.germanFuelPrices, 'boolean');
});

test('quota mocnego Gemini (429) = lekki model Gemini, kosztorys z opisu działa', async () => {
  // 2026-12-25: gemini-3.8-flash wyczerpał quotę (429), lekki działał,
  // a kosztorys z opisu padał „AI przeciążone”, bo serwer nie próbował
  // drugiego modelu Gemini i spadał na wyczerpane Cloudflare.
  const origFetch = globalThis.fetch;
  const urls = [];
  globalThis.fetch = async (url) => {
    urls.push(String(url));
    if (String(url).includes('gemini-3.8-flash')) {
      return { ok: false, status: 429,
        json: async () => ({ error: { message: 'You exceeded your current quota' } }) };
    }
    return { ok: true, json: async () => ({ candidates: [{ content: { parts: [
      { text: '{"operations":[],"summary":"ok","uncertain":[],"notes":[]}' }] } }] }) };
  };
  try {
    const out = await handleEstimateText(
      sanitizeEstimateTextInput({ description: 'Głośne koło dwumasowe, stuka na postoju',
        make: 'Opel', model: 'Vectra', year: 2006, engineCode: 'Z19DT' }),
      { mock: false });
    assert.equal(out.provider, 'gemini');
    assert.equal(out.model, 'gemini-3.5-flash-lite');
    assert.ok(urls[0].includes('gemini-3.8-flash'));
    assert.ok(urls[1].includes('gemini-3.5-flash-lite'));
    // Skan dokumentu (mocny model) też schodzi na lekki przy 429.
    urls.length = 0;
    const scan = await callAi('registration', 'image/jpeg', img,
      { geminiConfigured: true, cloudflareConfigured: false });
    assert.equal(scan.provider, 'gemini');
    assert.equal(scan.model, 'gemini-3.5-flash-lite');
    // Ping pokazuje działający lekki model, nie błąd quoty mocnego.
    const ping = await pingAi({ geminiConfigured: true, cloudflareConfigured: false });
    assert.equal(ping.aiOk, true);
    assert.equal(ping.model, 'gemini-3.5-flash-lite');
  } finally { globalThis.fetch = origFetch; }
});

test('vehicle-history: walidacja strony raportu, liczby i listy bez zgadywania', () => {
  const out = validateResult('vehicle-history', {
    found: true, registrationPlate: 'rst 44625', vin: 'W0L0ZCF3561084492',
    firstRegistrationDate: '2006-05-10', reportDate: '25.12.2026',
    ownersCount: 4, registrationsCount: 3, ownerChangesCount: 2,
    ownerType: 'osoba-prywatna', stolen: 'nie', deregistered: 'nie-widac',
    significantDamage: 'nie', significantDamages: [{ date: '2021-01-01', description: 'x' }],
    registrationDates: ['2006-05-10', '2015-03-02', '2015-03-02', 'zla-data'],
    disposalDates: ['2015-02-20', '2020-06-01'],
    withdrawnPeriods: [{ from: '2019-01-01', to: null }],
    readings: [
      { date: '2024-01-10', mileage: 340000, source: 'badanie techniczne' },
      { date: '2023-01-10', mileage: 320000, source: 'kontrola drogowa' },
      { date: '2024-01-10', mileage: 340000, source: 'badanie techniczne' },
    ],
    ownerName: 'Jan Kowalski', pesel: '123', uncertain: [], notes: [],
  });
  assert.equal(out.found, true);
  assert.equal(out.registrationsCount, 3);
  assert.equal(out.ownerChangesCount, 2);
  assert.deepEqual(out.registrationDates, ['2006-05-10', '2015-03-02']);
  assert.deepEqual(out.disposalDates, ['2015-02-20', '2020-06-01']);
  assert.equal(out.readings.length, 2);
  assert.equal(out.readings[0].source, 'kontrola drogowa');
  assert.deepEqual(out.significantDamages, []);
  assert.equal(out.ownerName, undefined);
  assert.equal(out.pesel, undefined);
  const bad = validateResult('vehicle-history', {
    found: 'tak', ownersCount: 999, stolen: 'moze', ownerType: 'ktos',
    readings: [{ date: 'x', mileage: -5 }], uncertain: [], notes: [],
  });
  assert.equal(bad.found, false);
  assert.equal(bad.ownersCount, null);
  assert.equal(bad.stolen, 'nie-widac');
  assert.equal(bad.ownerType, '');
  assert.deepEqual(bad.readings, []);
});

test('asystent panelu: panelContext z calym raportem trafia do promptu bez VIN', () => {
  const input = sanitizeDiagnosisChatInput({
    history: [{ role: 'user', text: 'Przeczytaj wszystkie strony raportu' }],
    panel: 'historia-pojazdu', panelLabel: 'Historia pojazdu',
    panelTask: 'Przeanalizuj cały zapisany raport',
    panelContext: 'Liczba rejestracji pojazdu: 3. Liczba zmian właściciela: 2. VIN W0L0ZCF3561084492 nie powinien przejść.',
    make: 'Opel', model: 'Vectra', year: 2006, engineCode: 'Z19DT', proUnlocked: true,
  });
  assert.ok(input.panelContext.includes('Liczba rejestracji pojazdu: 3'));
  assert.ok(!input.panelContext.includes('W0L0ZCF3561084492'));
  const prompt = diagnosisChatPrompt(input);
  assert.ok(prompt.includes('Liczba zmian właściciela: 2'));
  assert.ok(prompt.includes('nie twierdź, że danych brakuje'));
  assert.ok(prompt.includes('maksymalnie 1200 znaków'));
});

test('5.66 trasa TomTom z ruchem, zapas OSRM i health', async () => {
  const { planRoute, parseTomTomRoute, parseOsrmRoute, _resetRouteCacheForTests } =
    await import('../src/tomtomRoute.mjs');
  const tt = parseTomTomRoute({ routes: [{ summary: {
    lengthInMeters: 295432, travelTimeInSeconds: 11400, trafficDelayInSeconds: 900 },
    legs: [{ points: [{ latitude: 52.23, longitude: 21.01 }, { latitude: 50.06, longitude: 19.94 }] }] }] });
  assert.equal(tt.provider, 'tomtom');
  assert.equal(tt.distanceKm, 295.4);
  assert.equal(tt.durationMin, 190);
  assert.equal(tt.trafficDelayMin, 15);
  assert.equal(tt.points.length, 2);
  const osrm = parseOsrmRoute({ routes: [{ distance: 10000, duration: 900,
    geometry: { coordinates: [[21.01, 52.23], [19.94, 50.06]] } }] });
  assert.equal(osrm.provider, 'osrm');
  assert.equal(osrm.traffic, false);
  _resetRouteCacheForTests();
  let calls = 0;
  const fallback = await planRoute({
    from: { lat: 52.23, lon: 21.01 }, to: { lat: 50.06, lon: 19.94 },
    apiKey: 'test-key',
    fetchImpl: async (url) => {
      calls += 1;
      if (String(url).includes('api.tomtom.com')) return { ok: false, status: 429, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => ({ routes: [{ distance: 295432, duration: 10620,
        geometry: { coordinates: [[21.01, 52.23], [19.94, 50.06]] } }] }) };
    },
  });
  assert.equal(fallback.provider, 'osrm');
  assert.equal(fallback.fallbackFrom, 'tomtom');
  assert.equal(calls, 2);
  const bad = await fetch(base + '/v1/route', { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-PilnujAuto-Install': 'inst-test-1234567890' },
    body: JSON.stringify({ from: {}, to: {} }) });
  assert.equal(bad.status, 400);
  const h = await (await fetch(base + '/health')).json();
  assert.equal(h.routePlanner, true);
  assert.equal(typeof h.tomtomConfigured, 'boolean');
});

test('5.67 ocena korozji: prog bez dziur nie oznacza auta niejezdnego', async () => {
  const { SCAN_TYPES } = await import('../src/prompts.mjs');
  const extra = SCAN_TYPES.corrosion.extra;
  assert.match(extra, /jedna spróchniała część progu/);
  assert.match(extra, /NIE oznacza auta niejezdnego/);
  assert.match(extra, /tylko przy dziurach na wylot w elementach nośnych/);
});

test('5.70 warsztaty EXPERT z ocenami Google: parsowanie, brak klucza, walidacja, health', async () => {
  const { fetchGoogleWorkshops, parseGoogleWorkshops, _resetGoogleUsageForTests } =
    await import('../src/googleWorkshops.mjs');
  const parsed = parseGoogleWorkshops({ places: [
    { id: 'a', displayName: { text: 'Warsztat Słaby' }, formattedAddress: 'ul. A 1, Warszawa',
      location: { latitude: 52.24, longitude: 21.02 }, rating: 3.9, userRatingCount: 40,
      businessStatus: 'OPERATIONAL' },
    { id: 'b', displayName: { text: 'Warsztat Dobry' }, formattedAddress: 'ul. B 2, Warszawa',
      location: { latitude: 52.25, longitude: 21.03 }, rating: 4.8, userRatingCount: 512,
      nationalPhoneNumber: '600 100 200', googleMapsUri: 'https://maps.google.com/?cid=1',
      regularOpeningHours: { openNow: true, weekdayDescriptions: ['poniedziałek: 08:00–17:00'] },
      currentOpeningHours: { openNow: true },
      businessStatus: 'OPERATIONAL' },
    { id: 'c', displayName: { text: 'Zamknięty' },
      location: { latitude: 52.25, longitude: 21.03 }, rating: 5, userRatingCount: 9,
      businessStatus: 'CLOSED_PERMANENTLY' },
  ] }, { lat: 52.23, lon: 21.01 });
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].name, 'Warsztat Dobry');
  assert.equal(parsed[0].rating, 4.8);
  assert.equal(parsed[0].userRatingCount, 512);
  assert.ok(parsed[0].distanceKm > 0);
  // Bez klucza: configured:false, bez wołania Google i bez zgadywania ocen.
  _resetGoogleUsageForTests();
  let calls = 0;
  const noKey = await fetchGoogleWorkshops({
    lat: 52.23, lon: 21.01, radiusKm: 10, apiKey: '',
    fetchImpl: async () => { calls += 1; throw new Error('nie wolno wołać'); },
  });
  assert.equal(noKey.configured, false);
  assert.deepEqual(noKey.workshops, []);
  assert.equal(calls, 0);
  // Z kluczem testowym: jedno zapytanie Nearby Search z maską pól oceny.
  let seenMask = '';
  let seenBody = null;
  const withKey = await fetchGoogleWorkshops({
    lat: 52.23, lon: 21.01, radiusKm: 10, apiKey: 'test-key',
    fetchImpl: async (url, opts) => {
      seenMask = opts.headers['X-Goog-FieldMask'];
      seenBody = JSON.parse(opts.body);
      assert.ok(String(url).includes('places:searchNearby'));
      return { ok: true, status: 200, json: async () => ({ places: [
        { id: 'b', displayName: { text: 'Warsztat Dobry' },
          location: { latitude: 52.25, longitude: 21.03 },
          rating: 4.8, userRatingCount: 512, businessStatus: 'OPERATIONAL' },
      ] }) };
    },
  });
  assert.equal(withKey.configured, true);
  assert.equal(withKey.workshops[0].rating, 4.8);
  assert.match(seenMask, /places\.rating/);
  assert.match(seenMask, /places\.userRatingCount/);
  assert.match(seenMask, /places\.regularOpeningHours/);
  assert.equal(parsed[0].openNow, true);
  assert.match(parsed[0].openingHours, /08:00/);
  assert.deepEqual(seenBody.includedTypes, ['car_repair']);
  await assert.rejects(
    fetchGoogleWorkshops({ lat: 'x', lon: 21, apiKey: 'test-key' }),
    (e) => e.code === 'bad_coords');
  const bad = await fetch(base + '/v1/google-workshops', { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-PilnujAuto-Install': 'inst-test-1234567890' },
    body: JSON.stringify({ lat: 'x', lon: 'y' }) });
  assert.equal(bad.status, 400);
  const h = await (await fetch(base + '/health')).json();
  assert.equal(h.googleWorkshops, true);
  assert.equal(typeof h.googlePlacesConfigured, 'boolean');
});

test('asystent instrukcji: polski prompt bez canDrive i fragmenty instrukcji z linka', () => {
  const input = sanitizeDiagnosisChatInput({
    history: [{ role: 'user', text: 'Widzisz instrukcje auta? Gdzie sprawdza się poziom oleju?' }],
    panel: 'instrukcja-obslugi', panelLabel: 'Instrukcja obsługi',
    panelTask: 'Odpowiadaj na podstawie instrukcji.',
    panelContext: 'Instrukcja obsługi zapisana przy aucie: link użytkownika. Fragmenty instrukcji: bagnet oleju, olej 0W-20.',
    make: 'Toyota', model: 'Yaris', year: 2013, photoCount: 0, expertUnlocked: true,
  });
  const prompt = diagnosisChatPrompt(input);
  assert.ok(prompt.includes('poprawną polszczyzną'));
  assert.ok(prompt.includes('powinieneś'));
  assert.ok(prompt.includes('fragmenty instrukcji obsługi zapisanej przy aucie z linka użytkownika'));
  assert.ok(prompt.includes('bagnet oleju'));
  assert.ok(!prompt.includes('według oceny canDrive'));
  assert.ok(!prompt.includes('Stwórz kosztorys z tej diagnozy'));
  const cleaned = validateDiagnosisChatResult(
    { reply: 'Powinnoś sprawdzić ocenę canDrive.', action: 'none', question: null }, input);
  assert.ok(cleaned.reply.includes('powinieneś'));
  assert.ok(!cleaned.reply.includes('canDrive'));
  assert.ok(!/powinnoś/i.test(cleaned.reply));
});

test('ocena stanu elementu: prompt bez naklejki i walidacja werdyktu', async () => {
  const { buildPrompt, SCAN_TYPES } = await import('../src/prompts.mjs');
  assert.ok(SCAN_TYPES['element-state']);
  const prompt = buildPrompt('element-state', 'Zdjęcie aktualnego stanu elementu: Wymiana paska osprzętu');
  assert.ok(prompt.includes('AKTUALNEGO STANU'));
  assert.ok(prompt.includes('Wymiana paska osprzętu'));
  assert.ok(prompt.includes('nie pisz o naklejce kontrolnej na szybie ani o polisie sprawcy'));
  const ok = validateResult('element-state', {
    visible: true, verdict: 'wymien',
    summary: 'Na pasku widać głębokie pęknięcia.', recommendation: 'Wymień pasek.',
    policyNumber: '123', uncertain: [], notes: [],
  });
  assert.equal(ok.verdict, 'wymien');
  assert.equal(ok.policyNumber, undefined);
  const bad = validateResult('element-state', {
    visible: false, verdict: 'wymien', summary: 'x', recommendation: 'y',
    uncertain: [], notes: [],
  });
  assert.equal(bad.verdict, 'nie-widac');
  assert.equal(bad.visible, false);
});

test('komunikaty skanu bez nazw pol z kodu (Michal 2026-12-26)', async () => {
  const { buildPrompt } = await import('../src/prompts.mjs');
  const prompt = buildPrompt('element-sticker', 'Wymiana paska osprzętu');
  assert.ok(prompt.includes('nigdy nie wpisuj do nich nazw pól z kodu'));
  const out = validateResult('element-sticker', {
    serviceDate: null, mileageKm: null, nextMileageKm: null, nextDate: null,
    detail: null,
    uncertain: ['serviceDate', 'mileageKm', 'nextMileageKm', 'nextDate', 'detail'],
    notes: ['Brakuje serviceDate, mileageKm, nextMileageKm, nextDate i detail.'],
  });
  const text = out.notes.join(' ');
  for (const f of ['serviceDate', 'mileageKm', 'nextMileageKm', 'nextDate', 'detail']) {
    assert.ok(!text.includes(f), f);
  }
  assert.ok(text.includes('data wymiany'));
  assert.ok(text.includes('data następnej wymiany'));
  const state = validateResult('element-state', {
    visible: true, verdict: 'wymien',
    summary: 'Pasek do wymiany, detail widać na zdjęciu.',
    recommendation: 'Wymień pasek.', uncertain: [], notes: [],
  });
  assert.ok(!state.summary.includes('detail'));
});

test('5.79 mapa Google pod pinezki: walidacja, brak klucza, obraz, route', async () => {
  const { fetchGoogleWorkshopMap, _resetGoogleUsageForTests } =
    await import('../src/googleWorkshops.mjs');
  _resetGoogleUsageForTests();
  await assert.rejects(
    fetchGoogleWorkshopMap({ lat: 'x', lon: 21, apiKey: 'test-key' }),
    (e) => e.code === 'bad_coords');
  await assert.rejects(
    fetchGoogleWorkshopMap({ lat: 52.23, lon: 21.01, zoom: 99, apiKey: 'test-key' }),
    (e) => e.code === 'bad_coords');
  let calls = 0;
  await assert.rejects(
    fetchGoogleWorkshopMap({
      lat: 52.23, lon: 21.01, apiKey: '',
      fetchImpl: async () => { calls += 1; throw new Error('nie wolno wołać'); },
    }),
    (e) => e.code === 'not_configured');
  assert.equal(calls, 0);
  let seenUrl = '';
  const img = await fetchGoogleWorkshopMap({
    lat: 52.23, lon: 21.01, zoom: 12, width: 400, height: 400,
    apiKey: 'test-key',
    fetchImpl: async (url) => {
      seenUrl = String(url);
      return {
        ok: true, status: 200,
        headers: { get: () => 'image/png' },
        arrayBuffer: async () => new Uint8Array([137, 80, 78, 71]).buffer,
      };
    },
  });
  assert.ok(seenUrl.includes('maps.googleapis.com/maps/api/staticmap'));
  assert.ok(seenUrl.includes('center=52.23%2C21.01'));
  assert.equal(img.contentType, 'image/png');
  assert.equal(img.body.length, 4);
  const bad = await fetch(base + '/v1/google-workshops-map', { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-PilnujAuto-Install': 'inst-test-1234567890' },
    body: JSON.stringify({ lat: 'x', lon: 'y' }) });
  assert.equal(bad.status, 400);
  const h = await (await fetch(base + '/health')).json();
  assert.equal(h.googleWorkshopMap, true);
});

test('5.82 ulubiony warsztat: wyszukiwanie po wpisanych danych, walidacja, health', async () => {
  const { searchWorkshopContact, scoreWorkshopContact, _resetGoogleUsageForTests } =
    await import('../src/googleWorkshops.mjs');
  _resetGoogleUsageForTests();
  await assert.rejects(
    searchWorkshopContact({ name: '', city: 'Warszawa', apiKey: 'test-key' }),
    (e) => e.code === 'bad_query');
  let calls = 0;
  const noKey = await searchWorkshopContact({
    name: 'Auto-blak', city: 'Warszawa', apiKey: '',
    fetchImpl: async () => { calls += 1; throw new Error('nie wolno wołać'); },
  });
  assert.equal(noKey.configured, false);
  assert.equal(noKey.found, false);
  assert.equal(calls, 0);
  // Zapytanie Text Search zawiera wszystkie wpisane dane.
  let seenBody = null;
  let seenMask = '';
  const found = await searchWorkshopContact({
    make: 'Toyota', name: 'Auto-blak', phone: '600 100 200',
    website: 'www.auto-blak.pl', city: 'Warszawa', kind: 'warsztat',
    apiKey: 'test-key',
    fetchImpl: async (url, opts) => {
      assert.ok(String(url).includes('places:searchText'));
      seenBody = JSON.parse(opts.body);
      seenMask = opts.headers['X-Goog-FieldMask'];
      return { ok: true, status: 200, json: async () => ({ places: [
        { id: 'x', displayName: { text: 'Auto-blak Serwis' },
          formattedAddress: 'ul. Przykładowa 10, 00-001 Warszawa, Polska',
          addressComponents: [
            { longText: '10', types: ['street_number'] },
            { longText: 'ul. Przykładowa', types: ['route'] },
            { longText: 'Warszawa', types: ['locality'] },
            { longText: '00-001', types: ['postal_code'] },
          ],
          nationalPhoneNumber: '600 100 200',
          websiteUri: 'https://auto-blak.pl/',
          googleMapsUri: 'https://maps.google.com/?cid=9',
          businessStatus: 'OPERATIONAL' },
        { id: 'y', displayName: { text: 'Inny Warsztat' },
          formattedAddress: 'ul. Obca 1, Kraków',
          addressComponents: [{ longText: 'Kraków', types: ['locality'] }],
          businessStatus: 'OPERATIONAL' },
      ] }) };
    },
  });
  assert.match(seenBody.textQuery, /Auto-blak/);
  assert.match(seenBody.textQuery, /Warszawa/);
  // Michal 2026-12-26 11:11: wyszukiwanie po nazwie w Google —
  // telefon i strona wzmacniaja dopasowanie, nie zapytanie.
  assert.doesNotMatch(seenBody.textQuery, /600 100 200/);
  assert.doesNotMatch(seenBody.textQuery, /auto-blak\.pl/);
  assert.match(seenMask, /places\.addressComponents/);
  assert.equal(found.found, true);
  assert.equal(found.asoName, 'Auto-blak Serwis');
  assert.equal(found.asoAddress, 'ul. Przykładowa 10');
  assert.equal(found.city, 'Warszawa');
  assert.equal(found.postalCode, '00-001');
  assert.equal(found.asoPhone, '600 100 200');
  assert.match(found.note, /po nazwie/);
  // Słabe dopasowanie: found:false, bez zgadywania cudzego warsztatu.
  const weak = await searchWorkshopContact({
    name: 'Auto-blak', city: 'Warszawa', kind: 'warsztat', apiKey: 'test-key',
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ places: [
      { id: 'z', displayName: { text: 'Zupełnie Inny Serwis' },
        formattedAddress: 'ul. Obca 2, Gdańsk',
        addressComponents: [{ longText: 'Gdańsk', types: ['locality'] }],
        businessStatus: 'OPERATIONAL' },
    ] }) }),
  });
  assert.equal(weak.found, false);
  assert.equal(weak.asoName, null);
  assert.ok(scoreWorkshopContact(
    { name: 'Auto-blak', city: 'Warszawa', phone: '', website: '' },
    { name: 'Auto-blak', city: 'Warszawa', phone: '', website: '' }).score >= 45);
  const bad = await fetch(base + '/v1/workshop-contact', { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-PilnujAuto-Install': 'inst-test-1234567890' },
    body: JSON.stringify({ name: '', city: 'Warszawa' }) });
  assert.equal(bad.status, 400);
  assert.equal((await bad.json()).error, 'bad_query');
  const h = await (await fetch(base + '/health')).json();
  assert.equal(h.workshopContact, true);
});

test('5.85 warsztat po nazwie w Google: lista podobnych nazw do wyboru', async () => {
  const { searchWorkshopContact, scoreWorkshopContact, _resetGoogleUsageForTests } =
    await import('../src/googleWorkshops.mjs');
  _resetGoogleUsageForTests();
  const branch = (name, route, phone) => ({
    displayName: { text: name },
    formattedAddress: `${route} 1, 03-808 Warszawa, Polska`,
    addressComponents: [
      { longText: '1', types: ['street_number'] },
      { longText: route, types: ['route'] },
      { longText: 'Warszawa', types: ['locality'] },
      { longText: '03-808', types: ['postal_code'] },
    ],
    nationalPhoneNumber: phone,
    websiteUri: 'https://auto-blak.pl/',
    googleMapsUri: 'https://maps.google.com/?cid=1',
    businessStatus: 'OPERATIONAL',
  });
  const branches = [
    branch('Auto-blak Farbiarska', 'ul. Farbiarska', '22 111 22 33'),
    branch('Auto-blak Modlińska', 'ul. Modlińska', '22 444 55 66'),
    branch('Auto-blak Połczyńska', 'ul. Połczyńska', '22 777 88 99'),
  ];
  const fetchImpl = async () => ({ ok: true, status: 200,
    json: async () => ({ places: branches }) });
  // Kilka oddzialow tej samej nazwy: lista do wyboru, bez zgadywania.
  const ambiguous = await searchWorkshopContact({
    name: 'Auto-blak', city: 'Warszawa', kind: 'warsztat',
    apiKey: 'test-key', fetchImpl,
  });
  assert.equal(ambiguous.found, false);
  assert.equal(ambiguous.ambiguous, true);
  assert.equal(ambiguous.candidates.length, 3);
  assert.equal(ambiguous.candidates[0].asoName, 'Auto-blak Farbiarska');
  assert.match(ambiguous.note, /wybierz z listy/);
  // Subdomena oddzialu (z literowka) wskazuje wlasciwy oddzial.
  const picked = await searchWorkshopContact({
    name: 'Auto-blak', website: 'Fsrbiarska.auto-blak.pl',
    city: 'Warszawa', kind: 'warsztat', apiKey: 'test-key', fetchImpl,
  });
  assert.equal(picked.found, true);
  assert.equal(picked.asoName, 'Auto-blak Farbiarska');
  // Kazdy warsztat, nie tylko Auto-blak: nazwa generyczna tez dziala.
  const generic = scoreWorkshopContact(
    { name: 'Auto Serwis', city: 'Łódź', phone: '', website: '', address: '' },
    { name: 'Auto Serwis', city: 'Łódź', phone: '', website: '' });
  assert.ok(generic.nameScore >= 0.5 && generic.score >= 45);
  // Strona oddzialu i glowna to ta sama domena; portal spolecznosciowy nie.
  assert.equal(scoreWorkshopContact(
    { name: 'Warsztat Kowalski', city: '', phone: '', website: 'https://kowalski.pl', address: '' },
    { name: 'Warsztat Kowalski', city: '', phone: '', website: 'oddzial.kowalski.pl' }).websiteMatch, true);
  assert.equal(scoreWorkshopContact(
    { name: 'Warsztat Kowalski', city: '', phone: '', website: 'https://facebook.com/inny', address: '' },
    { name: 'Warsztat Kowalski', city: '', phone: '', website: 'facebook.com/kowalski' }).websiteMatch, false);
});

test('VIN: Opel Leon odrzucony, Aztec/dowod wygrywa z serwerem VIN', async () => {
  const { validateVinResult, vinPrompt } = await import('../src/server.mjs');
  // Zgloszenie Michala 2026-12-26: Vectra z dowodu, serwer zwrocil Leon + TSI/TDI.
  const bad = validateVinResult(
    { make: 'Opel', model: 'Leon', year: 2006, uncertain: [],
      engineVariants: [{ engine: '1.0 TSI 110 KM', fuel: 'Benzyna' },
        { engine: '2.0 TDI 115 KM', fuel: 'Diesel' }] },
    'W0L0ZCF3561084492');
  assert.equal(bad.make, 'Opel');
  // Sam VIN koduje Vectre (ZCF) — Leon AI odrzucony deterministycznie.
  assert.equal(bad.model, 'Vectra');
  assert.deepEqual(bad.engineVariants, []);
  // Dane z Aztec/dowodu: marka i model zostaja, warianty cudzego auta odpadaja.
  const known = validateVinResult(
    { make: 'Seat', model: 'Leon', year: 2006, uncertain: [],
      engineVariants: [{ engine: '1.0 TSI 110 KM', fuel: 'Benzyna' },
        { engine: '1.9 CDTI 120 KM', fuel: 'Diesel' }] },
    'W0L0ZCF3561084492', { make: 'Opel', model: 'Vectra' });
  assert.equal(known.make, 'Opel');
  assert.equal(known.model, 'Vectra');
  assert.deepEqual(known.engineVariants.map((v) => v.engine), ['1.9 CDTI 120 KM']);
  // Poprawny Leon (Seat) przechodzi, prompt niesie dane z dowodu.
  const seat = validateVinResult(
    { make: 'Seat', model: 'Leon', year: 2021, uncertain: [],
      engineVariants: [{ engine: '1.5 TSI 150 KM', fuel: 'Benzyna' }] },
    'VSSZZZKLZMR000001');
  assert.equal(seat.model, 'Leon');
  assert.equal(seat.engineVariants.length, 1);
  assert.match(vinPrompt('W0L0ZCF3561084492', { make: 'Opel', model: 'Vectra' }),
    /Aztec.*pewniejsze|pewniejsze.*Aztec/s);
});

test('VIN: sam VIN Opla daje poprawny model bez dowodu', async () => {
  const { validateVinResult, vinOpelModel } = await import('../src/server.mjs');
  assert.equal(vinOpelModel('W0L0ZCF3561084492'), 'Vectra');
  assert.equal(vinOpelModel('W0L0AHL4862000001'), 'Astra');
  assert.equal(vinOpelModel('W0LGM57M0A1000001'), 'Insignia');
  const out = validateVinResult(
    { make: 'Opel', model: 'Leon', year: 2006, uncertain: [],
      engineVariants: [{ engine: '1.9 CDTI 120 KM', fuel: 'Diesel' }] },
    'W0L0ZCF3561084492');
  assert.equal(out.model, 'Vectra');
  assert.deepEqual(out.engineVariants.map((v) => v.engine), ['1.9 CDTI 120 KM']);
});

test('VIN: serwer rozpoznaje auto ze struktury VIN bez AI', async () => {
  const { vinStructureDecode, validateVinResult } = await import('../src/server.mjs');
  // Zgloszenie Michala 2026-12-26 16:54: Opel 2006 bez modelu, gdy
  // AI padlo — rozpoznanie nie moze zalezec od AI.
  assert.deepEqual(vinStructureDecode('W0L0ZCF3561084492'),
    { make: 'Opel', model: 'Vectra', year: 2006 });
  assert.deepEqual(vinStructureDecode('VSSZZZKLZMR000001'),
    { make: 'Seat', model: 'Leon', year: 2021 });
  assert.equal(vinStructureDecode('VF1RJA00000000001').model, 'Clio');
  // Pusta odpowiedz AI (fallback endpointu po bledzie AI) nadal daje auto.
  const fallback = validateVinResult(
    { make: null, model: null, year: null, engineVariants: [], uncertain: [] },
    'W0L0ZCF3561084492');
  assert.equal(fallback.make, 'Opel');
  assert.equal(fallback.model, 'Vectra');
  assert.equal(fallback.year, 2006);
});

test('8.0 baza wiedzy w kazdym czacie: panel, diagnoza, czesci, kosztorys', () => {
  const vectra = { make: 'Opel', model: 'Vectra', year: 2006, engine: '1.9 CDTI 120 KM', engineCode: 'Z19DT', fuel: 'Diesel', proUnlocked: true };
  const ctx = knowledgeContextFor(vectra);
  assert.match(ctx, /Baza wiedzy PilnujAuto o tym aucie/);
  assert.match(ctx, /Z19DT/);
  // Inny silnik tego samego modelu: danych Z19DT nie wolno podac.
  assert.equal(knowledgeContextFor({ ...vectra, engineCode: 'Z19DTH' }), '');
  const panel = diagnosisChatPrompt(sanitizeDiagnosisChatInput({
    history: [{ role: 'user', text: 'Jaki olej do tego auta?' }],
    panel: 'terminy', panelLabel: 'Terminy', panelTask: 'Plan serwisu.',
    panelContext: 'Przebieg zapisany w aplikacji: 360200 km', ...vectra,
    knowledgeContext: ctx,
  }));
  assert.match(panel, /Baza wiedzy PilnujAuto/);
  assert.match(panel, /360200 km/);
  const diag = diagnosisChatPrompt({ history: [{ role: 'user', text: 'Stuka' }],
    category: '', symptom: 'stuka', photoCount: 0, expertUnlocked: false,
    assessment: {}, panel: '', knowledgeContext: ctx, ...vectra });
  assert.match(diag, /Baza wiedzy PilnujAuto/);
  assert.match(partsPrompt({ query: 'filtr oleju', knowledgeContext: ctx, ...vectra }), /Baza wiedzy PilnujAuto/);
  assert.match(estimateTextPrompt({ description: 'wymiana oleju', knowledgeContext: ctx, ...vectra }), /Baza wiedzy PilnujAuto/);
});

test('8.1 pelna wiedza asystentow tylko PRO, darmowa obcieta', async () => {
  const vectra = { make: 'Opel', model: 'Vectra', year: 2006, engine: '1.9 CDTI 120 KM', engineCode: 'Z19DT', fuel: 'Diesel' };
  // Darmowa: baza wiedzy nie wchodzi do zadnego czatu.
  assert.equal(knowledgeContextFor(vectra), '');
  assert.match(knowledgeContextFor({ ...vectra, proUnlocked: true }), /Baza wiedzy PilnujAuto/);
  assert.match(knowledgeContextFor({ ...vectra, expertUnlocked: true }), /Baza wiedzy PilnujAuto/);
  const freePanel = diagnosisChatPrompt(sanitizeDiagnosisChatInput({
    history: [{ role: 'user', text: 'Jaki olej i co ile wymiana?' }],
    panel: 'terminy', panelLabel: 'Terminy', panelTask: 'Plan serwisu.',
    panelContext: '', ...vectra, engineCode: '',
  }));
  assert.match(freePanel, /wersji darmowej \(wiedza ogólna, obcięta\)/);
  assert.match(freePanel, /maksymalnie 450 znaków/);
  assert.doesNotMatch(freePanel, /Baza wiedzy PilnujAuto o tym aucie/);
  const proPanel = diagnosisChatPrompt(sanitizeDiagnosisChatInput({
    history: [{ role: 'user', text: 'Jaki olej i co ile wymiana?' }],
    panel: 'terminy', panelLabel: 'Terminy', panelTask: 'Plan serwisu.',
    panelContext: 'Przebieg zapisany w aplikacji: 360200 km',
    ...vectra, proUnlocked: true,
  }));
  assert.match(proPanel, /PRO \(pełna wiedza\)/);
  assert.match(proPanel, /Baza wiedzy PilnujAuto/);
  assert.match(proPanel, /360200 km/);
  // Serwer obcina kontekst darmowej wersji niezaleznie od aplikacji:
  // dane panelu i kod silnika wyslane przez darmowa wersje znikaja.
  let seenPrompt = '';
  const free = await handleDiagnosisChat(sanitizeDiagnosisChatInput({
    history: [{ role: 'user', text: 'Jaki olej?' }],
    panel: 'instrukcja-obslugi', panelLabel: 'Instrukcja obsługi',
    panelTask: 'Obsługa auta.', panelContext: 'FRAGMENT INSTRUKCJI 5W-30',
    ...vectra,
  }), { mock: false, callAiText: async (prompt) => { seenPrompt = prompt;
    throw new Error('nie wolno wolac AI bez PRO'); } });
  assert.equal(seenPrompt, '');
  assert.match(free.result.reply, /Asystenci AI są tylko w PilnujAuto PRO/);
  assert.match(free.result.reply, /tylko podstawowe dane/);
  // Sprzedaz PRO w calosci: darmowa nie tworzy opisu.
  const sale = await handleDiagnosisChat(sanitizeDiagnosisChatInput({
    history: [{ role: 'user', text: 'Ułóż opis auta' }],
    panel: 'sprzedaz', panelLabel: 'Sprzedaż pojazdu', panelTask: 'Opis.',
    panelContext: 'FAKTY', ...vectra,
  }), { mock: false, callAiText: async () => { throw new Error('nie wolno wolac AI'); } });
  assert.match(sale.result.reply, /pakiecie PilnujAuto PRO/);
  // Czesci i kosztorys: baza wiedzy tylko z pakietem.
  assert.doesNotMatch(partsPrompt({ query: 'filtr oleju', ...vectra }),
    /Baza wiedzy PilnujAuto o tym aucie/);
  assert.match(partsPrompt({ query: 'filtr oleju', ...vectra, proUnlocked: true }),
    /Baza wiedzy PilnujAuto/);
  assert.doesNotMatch(estimateTextPrompt({ description: 'wymiana oleju', ...vectra }),
    /Baza wiedzy PilnujAuto o tym aucie/);
  assert.match(estimateTextPrompt({ description: 'wymiana oleju', ...vectra, expertUnlocked: true }),
    /Baza wiedzy PilnujAuto/);
});

test('8.5 myjnie samochodowe Google: kategoria car_wash, walidacja, wspolny limit', async () => {
  const { fetchGoogleWorkshops, _resetGoogleUsageForTests } =
    await import('../src/googleWorkshops.mjs');
  _resetGoogleUsageForTests();
  let seenBody = null;
  const wash = await fetchGoogleWorkshops({
    lat: 52.23, lon: 21.01, radiusKm: 10, category: 'myjnie',
    apiKey: 'test-key',
    fetchImpl: async (url, opts) => {
      seenBody = JSON.parse(opts.body);
      assert.ok(String(url).includes('places:searchNearby'));
      return { ok: true, status: 200, json: async () => ({ places: [
        { id: 'w1', displayName: { text: 'Myjnia Testowa' },
          formattedAddress: 'ul. Czysta 1, Warszawa',
          location: { latitude: 52.25, longitude: 21.03 },
          rating: 4.7, userRatingCount: 321,
          nationalPhoneNumber: '600 100 200',
          regularOpeningHours: { openNow: true, weekdayDescriptions: ['poniedziałek: 06:00–22:00'] },
          currentOpeningHours: { openNow: true },
          businessStatus: 'OPERATIONAL' },
      ] }) };
    },
  });
  assert.deepEqual(seenBody.includedTypes, ['car_wash']);
  assert.equal(wash.category, 'myjnie');
  assert.equal(wash.workshops[0].name, 'Myjnia Testowa');
  assert.equal(wash.workshops[0].rating, 4.7);
  assert.match(wash.attribution, /myjni samochodowych: Google Maps/);
  await assert.rejects(
    fetchGoogleWorkshops({ lat: 52.23, lon: 21.01, category: 'stacje-paliw', apiKey: 'test-key' }),
    (e) => e.code === 'bad_category');
  const badCat = await fetch(base + '/v1/google-workshops', { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-PilnujAuto-Install': 'inst-test-1234567890' },
    body: JSON.stringify({ lat: 52.23, lon: 21.01, radiusKm: 10, category: 'stacje-paliw' }) });
  assert.equal(badCat.status, 400);
  assert.equal((await badCat.json()).error, 'bad_category');
  // Ten sam limit ochronny co warsztaty: jedna pula Places.
  _resetGoogleUsageForTests();
  const prevCap = process.env.GOOGLE_PLACES_MONTHLY_CAP;
  process.env.GOOGLE_PLACES_MONTHLY_CAP = '1';
  try {
    const okFetch = async () => ({ ok: true, status: 200,
      json: async () => ({ places: [] }) });
    await fetchGoogleWorkshops({ lat: 52.23, lon: 21.01, category: 'myjnie',
      apiKey: 'test-key', fetchImpl: okFetch });
    await assert.rejects(
      fetchGoogleWorkshops({ lat: 52.23, lon: 21.01, category: 'warsztaty',
        apiKey: 'test-key', fetchImpl: okFetch }),
      (e) => e.code === 'rate_limited');
  } finally {
    if (prevCap === undefined) delete process.env.GOOGLE_PLACES_MONTHLY_CAP;
    else process.env.GOOGLE_PLACES_MONTHLY_CAP = prevCap;
    _resetGoogleUsageForTests();
  }
});

test('9.1 zamienniki czesci z internetu: bez VIN, walidacja normy oleju', async () => {
  const { buildSubstituteQueries, searchPartsSubstitutes, stripVin } =
    await import('../src/partsWebSearch.mjs');
  const input = { query: 'Dobierz mi filtry i olej motul ABCDEFGHJKLMNPRST',
    make: 'Fiat', model: 'Freemont', year: 2012, engine: '2.0 MultiJet 140 KM',
    engineCode: '939B5.000' };
  const queries = buildSubstituteQueries(input, ['Olej silnikowy', 'Filtr oleju'],
    'olej 5W-30 FIAT 9.55535-S1 ACEA C1/C2 silnik 939B5.000');
  assert.ok(queries.every((q) => !q.query.includes('ABCDEFGH')));
  assert.match(queries[0].query, /Motul 5W-30 FIAT 9\.55535-S1/);
  assert.equal(stripVin('auto ABCDEFGHJKLMNPRST koniec'), 'auto koniec');
  const html = `<a class="result-link" href="//duckduckgo.com/l/?uddg=${encodeURIComponent('https://www.motul.com/pl/products/8100-eco-clean-5w-30')}">Motul 8100 ECO-CLEAN 5W-30 ACEA C2 FIAT 9.55535-S1</a>
    <td class="result-snippet">Olej Motul 8100 ECO-CLEAN 5W-30 ACEA C2 FIAT 9.55535-S1</td>
    <a class="result-link" href="https://www.motul.com/bad">Motul 8100 X-CLEAN+ 5W-30 ACEA C3</a>
    <td class="result-snippet">ACEA C3 BMW LL-04</td>`;
  const found = await searchPartsSubstitutes({
    input, items: ['Olej silnikowy'],
    knowledgeContext: '939B5.000 FIAT 9.55535-S1',
    fetchImpl: async (url) => {
      assert.ok(!String(url).includes('ABCDEFGH'));
      return { ok: true, status: 200, text: async () => html };
    },
  });
  assert.equal(found.webSearch.status, 'ok');
  assert.equal(found.substitutes.length, 1);
  assert.match(found.substitutes[0].productName, /ECO-CLEAN/);
  assert.match(found.substitutes[0].whyFits, /potwierdź dopasowanie po VIN/);
  const limited = await searchPartsSubstitutes({
    input, items: ['Filtr oleju'], knowledgeContext: '',
    fetchImpl: async () => ({ ok: false, status: 429, text: async () => '' }),
  });
  assert.equal(limited.webSearch.status, 'limit');
  assert.match(limited.webSearch.message, /Limit wyszukiwania/);
});

test('9.2 bot sprzedazy: jasny komunikat niedostepnosci przy limit/timeout, zapasowi dostawcy, duzy opis', async () => {
  const saleInput = sanitizeDiagnosisChatInput({
    panel: 'sprzedaz', panelLabel: 'Sprzedaż pojazdu', proUnlocked: true,
    make: 'Opel', model: 'Vectra', year: 2006, engine: '1.9 CDTI 120 KM',
    engineCode: 'Z19DT', fuel: 'diesel',
    panelContext: '<p>' + 'Opis Vectry C z polskimi znakami ąćęłńóśźż. '.repeat(220) + '</p>',
    history: [{ role: 'user', text: 'Polecenie: dodaj zdrową podłogę i progi oraz dobre zabezpieczenie antykorozyjne Vectry C. ' + 'Instrukcja HTML. '.repeat(60) }],
  });
  assert.ok(saleInput.history[0].text.length > 600);
  const limited = await handleDiagnosisChat(saleInput, {
    mock: false,
    callAiText: async () => { const e = new Error('ai_http_429'); e.status = 429; throw e; },
  });
  assert.equal(limited.degraded, true);
  assert.equal(limited.result.reply, AI_UNAVAILABLE_MESSAGE);
  assert.doesNotMatch(limited.result.reply, /gemini|groq|cloudflare|deepseek|429|quota|limit|timeout|ai_/i);
  const timedOut = degradedDiagnosisChatReply(saleInput, 'ai_timeout');
  assert.equal(timedOut.reply, AI_UNAVAILABLE_MESSAGE);
  assert.doesNotMatch(timedOut.reply, /gemini|groq|cloudflare|deepseek|429|quota|limit|timeout|ai_/i);
  let seenOpts = null;
  const ok = await handleDiagnosisChat(saleInput, {
    mock: false,
    callAiText: async (prompt, strong, deps) => {
      seenOpts = deps.opts;
      assert.match(prompt, /zdrową podłogę i progi/);
      return { model: 'test', provider: 'gemini', fallbackFrom: 'deepseek',
        fallbackError: 'ai_http_429',
        result: { reply: '<p>Opel Vectra C kombi 1.9 CDTI 120 KM.</p><h3>Stan nadwozia</h3><ul><li>Zdrowa podłoga i progi</li><li>Dobre zabezpieczenie antykorozyjne</li></ul>', action: 'none', question: null } };
    },
  });
  assert.deepEqual(seenOpts.providerOrder, ['gemini', 'groq', 'cloudflare', 'deepseek']);
  assert.equal(seenOpts.attempts, 1);
  assert.equal(seenOpts.timeoutMs, 30000);
  assert.equal(ok.fallbackFrom, 'deepseek');
  assert.match(ok.result.reply, /Zdrowa podłoga i progi/);
  assert.doesNotMatch(ok.result.reply, /Uwaga użytkownika/);
  const src = await import('node:fs').then((fs) =>
    fs.readFileSync(new URL('../src/server.mjs', import.meta.url), 'utf8'));
  assert.match(src, /bytes <= 32768/);
});

test('9.3 bot sprzedazy: DeepSeek 403 ostatni, jasny komunikat bez przyczyny', async () => {
  const saleInput = sanitizeDiagnosisChatInput({
    panel: 'sprzedaz', panelLabel: 'Sprzedaż pojazdu', proUnlocked: true,
    make: 'Opel', model: 'Vectra', year: 2006, engine: '1.9 CDTI 120 KM',
    engineCode: 'Z19DT', fuel: 'diesel',
    panelContext: '<p>Opis Vectry C.</p>',
    history: [{ role: 'user', text: 'Polecenie: popraw opis sprzedaży Vectry.' }],
  });
  const out = await handleDiagnosisChat(saleInput, {
    mock: false,
    callAiText: async () => {
      const e = new Error('ai_http_403');
      e.geminiError = 'ai_http_429';
      e.groqError = 'ai_http_429';
      e.cloudflareError = 'ai_timeout';
      e.deepseekError = 'ai_http_403';
      throw e;
    },
  });
  assert.equal(out.degraded, true);
  assert.match(out.aiError, /deepseek:ai_http_403/);
  assert.equal(out.result.reply, AI_UNAVAILABLE_MESSAGE);
  assert.doesNotMatch(out.result.reply, /gemini|groq|cloudflare|deepseek|429|quota|limit|timeout|ai_|przyczyna/i);
});


test('10.6 format odpowiedzi AI: werdykt na gorze, bez formuly i VIN', async () => {
  const panel = sanitizeDiagnosisChatInput({
    panel: 'czesci', panelLabel: 'Części', proUnlocked: true,
    make: 'Fiat', model: 'Freemont', year: 2012, engineCode: '939B5.000',
    history: [{ role: 'user', text: 'Czy moge zalac ten olej GM Dexos2?' }],
  });
  const prompt = diagnosisChatPrompt(panel);
  assert.match(prompt, /pierwsza linia to krótki, bezpośredni werdykt/);
  assert.match(prompt, /Nigdy nie zaczynaj od „Asystent AI rozumie”/);
  assert.match(prompt, /nie podawaj w tekście numeru VIN/);
  const parts = partsPrompt({ query: 'Czy moge zalac ten olej GM Dexos2?', make: 'Fiat', model: 'Freemont', year: 2012, engineCode: '939B5.000' });
  assert.match(parts, /Pytanie o zgodność konkretnego produktu/);
  assert.match(parts, /Nie zalewaj tego oleju/);
  const cleaned = validateDiagnosisChatResult(
    { reply: 'Asystent AI rozumie: Nie zalewaj tego oleju. VIN 3C4PFABY9CT308202, telefon 600 100 200.', action: 'none' }, panel);
  assert.match(cleaned.reply, /^Nie zalewaj tego oleju/);
  assert.doesNotMatch(cleaned.reply, /Asystent AI rozumie|3C4PFABY9CT308202|600 100 200/);
  const partsOut = validatePartsResult({
    partName: 'Olej silnikowy',
    interpretation: 'Asystent AI rozumie: Nie zalewaj tego oleju do VIN 3C4PFABY9CT308202.',
    whyThisPart: 'Wymagana norma FIAT 9.55535-S1 ACEA C1/C2.',
  });
  assert.match(partsOut.interpretation, /^Nie zalewaj tego oleju/);
  assert.doesNotMatch(partsOut.interpretation, /Asystent AI rozumie|3C4PFABY9CT308202/);
});
