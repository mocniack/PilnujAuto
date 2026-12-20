// Fragment do wpięcia w APK/prototyp po wdrożeniu serwera.
// Zdjęcie najpierw zmniejsz na telefonie (max 1600 px, JPEG) i usuń EXIF/GPS.
export const SCAN_CONSENT_TEXT =
  'Zdjęcie zostanie wysłane jednorazowo do odczytu AI. Serwer nie przechowuje zdjęcia, polisy ani dokumentów — wynik wraca tylko na Twój telefon. Możesz zamiast tego wpisać dane ręcznie.';
export async function scanOnServer({ baseUrl, appToken, type, imageBase64, mimeType = 'image/jpeg' }) {
  const r = await fetch(baseUrl.replace(/\/$/, '') + '/v1/scan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${appToken}` },
    body: JSON.stringify({ type, imageBase64, mimeType, consent: true, consentVersion: '2026-12-20' }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.message || 'Odczyt niedostępny. Wpisz dane ręcznie.');
  return j.result; // pola z listy result.uncertain użytkownik wpisuje ręcznie
}
