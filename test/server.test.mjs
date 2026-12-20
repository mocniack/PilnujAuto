import test from 'node:test';
import assert from 'node:assert/strict';
process.env.MOCK_AI = '1';
process.env.APP_TOKEN = 'test-token';
const { server } = await import('../src/server.mjs');
const { validateResult } = await import('../src/validate.mjs');
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;
const img = Buffer.alloc(300, 1).toString('base64');
const post = (body, token='test-token') => fetch(base + '/v1/scan', {method:'POST', headers:{'Content-Type':'application/json', Authorization:`Bearer ${token}`}, body: JSON.stringify(body)});

test('strona główna pokazuje wizytówkę PilnujAuto', async () => {
  const r = await fetch(base + '/');
  const html = await r.text();
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/html/);
  assert.match(html, /Kompleksowa obsługa auta w jednej aplikacji/);
  assert.match(html, /assets\/logo\.png/);
});
test('polityka prywatności i logo są dostępne', async () => {
  const privacy = await fetch(base + '/prywatnosc.html');
  assert.equal(privacy.status, 200);
  assert.match(await privacy.text(), /Polityka prywatności PilnujAuto/);

  const logo = await fetch(base + '/assets/logo.png');
  assert.equal(logo.status, 200);
  assert.equal(logo.headers.get('content-type'), 'image/png');
  assert.ok((await logo.arrayBuffer()).byteLength > 1000);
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
test.after(() => server.close());
