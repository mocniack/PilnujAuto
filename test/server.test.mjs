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

test('health bez przechowywania', async () => {
  const r = await fetch(base + '/health'); const j = await r.json();
  assert.equal(j.storage, 'none');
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
test.after(() => server.close());
