// Instrukcje napraw PRO na serwerze (Michał 2026-12-25): aplikacja
// pobiera listę instrukcji ze statusem weryfikacji przy uruchomieniu
// i cache'uje ją na telefonie, więc zatwierdzenie nowej instrukcji
// na serwerze pokazuje ją użytkownikom PRO bez kompilowania nowej
// wersji APK. Bez sieci aplikacja używa cache, bez cache wersji
// wbudowanej w APK.
//
// Dane: proGuides.json w repozytorium (generowane z tego samego
// źródła co APK: apk15/server-src/proGuides.ts). Zatwierdzenie
// instrukcji = zmiana statusu weryfikacji ze źródłami przy punktach
// w proGuides.ts, regeneracja JSON i deploy serwera. Szkice mają
// status w-weryfikacji i punkty niezaliczone; aplikacja pokazuje ich
// pełną treść tylko w trybie autora, jak dotąd.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const DATA_PATH = join(here, 'proGuides.json');

let cache = null;

export function loadProGuides() {
  if (cache) return cache;
  const raw = JSON.parse(readFileSync(DATA_PATH, 'utf8'));
  if (!raw || !Array.isArray(raw.guides) || raw.guides.length === 0) {
    throw new Error('pro_guides_empty');
  }
  for (const guide of raw.guides) {
    const status = guide?.verification?.status;
    if (!guide?.id || (status !== 'zweryfikowana' && status !== 'w-weryfikacji')) {
      throw new Error('pro_guides_invalid');
    }
    // Zweryfikowana tylko z zaliczonymi punktami ze źródłami.
    if (status === 'zweryfikowana') {
      const checklist = guide.verification.checklist;
      const ok = Array.isArray(checklist) && checklist.length > 0 &&
        checklist.every((c) => c.done === true && typeof c.source === 'string' && c.source.trim());
      if (!ok) throw new Error('pro_guides_unverified_points');
    }
  }
  cache = { ok: true, version: String(raw.version || ''), guides: raw.guides };
  return cache;
}
