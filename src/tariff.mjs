// Taryfikator wykroczeń drogowych pobierany online przez aplikację
// (Michał 2027-01-02: „Maja sie pobierac online a nie offline”).
// Dane w tariff.json obok tego pliku — aktualizację robi się przez
// podmianę pliku danych na serwerze, bez nowej wersji APK.
// Źródło kwot: rozporządzenie Prezesa Rady Ministrów Dz.U. 2021
// poz. 2484 (tabela B, zmiana 2023); punkty wg wykazu MSWiA
// obowiązującego od 3.06.2026. Pomoc informacyjna, nie porada prawna.
import { readFile } from 'node:fs/promises';

let cache = null;

export async function getTariff() {
  if (cache) return cache;
  const raw = await readFile(new URL('./tariff.json', import.meta.url), 'utf8');
  const data = JSON.parse(raw);
  if (!data || !Array.isArray(data.offenses) || data.offenses.length === 0) {
    throw new Error('tariff_empty');
  }
  cache = data;
  return cache;
}
