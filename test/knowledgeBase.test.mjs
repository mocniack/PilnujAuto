// Limit długości pól bazy wiedzy (Michał 2026-12-29: „poprawiaj ten
// limit", bez nowej APK). Długie wartości faktów (np. opis zagrożenia
// smokiem olejowym, 1436 znaków) nie mogą znikać ani kasować wpisu;
// pola identyfikacyjne zostają krótkie (160 znaków).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizeEntry, KnowledgeBase } from '../src/knowledgeBase.mjs';

test('długi fakt guideData przechodzi walidację', () => {
  const entry = normalizeEntry({
    make: 'Toyota',
    model: 'Yaris (XP130)',
    engineCode: '1NR-FE',
    engine: '1.3 Dual VVT-i 99 KM benzynowy',
    facts: {
      guideData: {
        rozrzad: {
          Rozrząd: {
            value: 'Łańcuch — brak planowej wymiany. ' + 'x'.repeat(400),
            source: 'AutoKarma, wybrany wariant Toyota Yaris (XP130)',
          },
        },
      },
    },
  });
  assert.ok(entry);
  assert.ok(entry.facts.guideData.rozrzad.Rozrząd.value.length > 400);
});

test('pole identyfikacyjne dłuższe niż 160 znaków jest odrzucane', () => {
  const entry = normalizeEntry({
    make: 'x'.repeat(161),
    model: 'Yaris',
    facts: { intervals: { olej: '15000 km' } },
  });
  assert.equal(entry, null);
});

test('fakt dłuższy niż 3000 znaków jest odrzucany', () => {
  const entry = normalizeEntry({
    make: 'Toyota',
    model: 'Yaris (XP130)',
    facts: {
      guideData: {
        rozrzad: { Rozrząd: { value: 'x'.repeat(3001), source: 'test' } },
      },
    },
  });
  assert.equal(entry, null);
});

test('cały lokalny seed (27 wpisów) przechodzi walidację', () => {
  const seed = JSON.parse(
    readFileSync(new URL('../src/knowledge-seed.json', import.meta.url), 'utf8'),
  );
  const list = Array.isArray(seed) ? seed : seed.entries;
  assert.equal(list.length, 27);
  const rejected = list.filter((raw) => !normalizeEntry(raw));
  assert.deepEqual(
    rejected.map((raw) => `${raw.make} ${raw.model} ${raw.engineCode}`),
    [],
  );
  const kb = new KnowledgeBase({
    seedPath: new URL('../src/knowledge-seed.json', import.meta.url).pathname,
    dataPath: '/tmp/pilnujauto-knowledge-test-none.json',
  });
  assert.equal(kb.entries.size, 27);
  const toyota = kb.findExactEngine({
    make: 'Toyota',
    model: 'Yaris (XP130)',
    engineCode: '1NR-FE',
  });
  assert.ok(toyota);
  assert.match(
    toyota.facts.guideData.rozrzad.Rozrząd.value,
    /Łańcuch — brak planowej wymiany/,
  );
  const freemont = kb.findExactEngine({
    make: 'Fiat',
    model: 'Freemont',
    engineCode: '940A5.000',
  });
  assert.ok(freemont);
  assert.ok(
    freemont.facts.guideData['smok-olejowy']['ZAGROŻENIE ZATARCIEM'].value
      .length > 1000,
  );
});
