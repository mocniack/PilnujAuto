# PilnujAuto — serwer odczytu zdjęć + strona wizytówka

Zasada Michała (2026-12-20): **serwer nie przechowuje żadnych danych klientów,
polis OC ani dokumentów z danymi klientów.** Zdjęcie jest przetwarzane tylko
w pamięci RAM, wynik wraca na telefon, nic nie trafia do bazy ani na dysk.

## Co jest gotowe

- `src/server.mjs` — serwer Node bez zależności i bez bazy danych.
  - `GET /` — strona wizytówka z `site/`, `GET /health`, `POST /v1/scan`
  - typy skanów: dowód rejestracyjny, polisa OC/AC, warunki polisy, polisa
    sprawcy, naklejka olejowa (z odhaczonymi filtrami), naklejka elementu,
    faktura, licznik, tabliczka znamionowa, kontrolki, uszkodzenia, formularz
  - wymagana zgoda użytkownika (`consent` + wersja zgody), token aplikacji,
    limit zapytań na godzinę, limit rozmiaru zdjęcia, timeout AI
  - logi bez treści: typ skanu, status, czas, rozmiar w KB — bez IP, bez zdjęć,
    bez danych z dokumentów
  - walidacja wyniku: VIN tylko 17 znaków, daty i przebiegi sprawdzane,
    dane osobowe (imię, adres, PESEL, telefon, e-mail) usuwane z wyniku,
    niepewne pola = `null` + lista `uncertain` do ręcznego wpisania
- `site/` — strona wizytówka PilnujAuto (index, polityka prywatności, logo),
  serwowana przez ten sam proces pod `/`, opis kompleksowej obsługi:
  ubezpieczenia, mechanika, blacharka, zgłaszanie szkód. Serwer udostępnia
  tylko zamkniętą listę plików wizytówki.
- `docs/klient-apk.js` — fragment do wpięcia w APK + tekst zgody.
- `Dockerfile`, `render.yaml` (Frankfurt), `fly.toml` (Frankfurt).
- Testy: `npm test` — 17 testów, wszystkie przechodzą (tryb MOCK_AI,
  w tym Gemini jako główne i zapas Cloudflare przy limicie).

## Wdrożenie serwera (darmowy hosting w UE)

Rekomendacja na start: **Render, region Frankfurt** — darmowy web service
(512 MB, usypia po 15 min bez ruchu, budzi się ok. minutę; na testy wystarczy).
Alternatywa: Fly.io Frankfurt (darmowy limit wymaga karty).

1. Załóż konto Render (wymaga konta Michała) i podepnij repozytorium z tym folderem
   albo wgraj go jako nowy Web Service z `render.yaml`.
2. Ustaw zmienne środowiskowe w panelu hostingu (nie w kodzie):
   `APP_TOKEN` (długi losowy), `GEMINI_API_KEY` (główne AI),
   `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN` (zapas), `RATE_SALT`.
3. Hosting sam daje HTTPS. Sprawdź `https://<adres>/` (wizytówka) oraz
   `https://<adres>/health` (API).
4. W APK ustaw adres serwera i token, pokaż zgodę przed pierwszym skanem.

### Klucz AI — ważne

- Główne AI (decyzja Michała 2026-12-25 „To zmien na Gemini”):
  **Google Gemini** (`GEMINI_API_KEY` na Renderze), bo darmowa pula
  Cloudflare 10 000 neuronów/dobę dla całej aplikacji wyczerpywała się
  przy testowaniu i nie starczyłaby dla 14 testerów. Lekki model
  `gemini-3.5-flash-lite` czyta zwykłe skany i rozmowę, mocniejszy
  `gemini-3.8-flash` dokumenty z drobnymi numerami (dowód, polisy),
  kosztorys i asystenta części. PDF-y polis idą do Gemini zawsze
  (modele wizyjne Cloudflare nie przyjmują PDF).
- **Cloudflare zostaje zapasem**: przy limicie/błędzie Gemini serwer sam
  ponawia odczyt na Cloudflare Workers AI (lekki
  `@cf/meta/llama-3.2-11b-vision-instruct`, dokumenty
  `@cf/qwen/qwen3.8-27b`, rozmowa `@cf/meta/llama-3.1-8b-instruct`).
  Bez klucza Gemini głównym zostaje Cloudflare, jak przed zmianą.
  Darmowy poziom Gemini nie nadaje się do danych osobowych z EOG —
  przed produkcją płatny klucz z limitem wydatków i DPA.
- Cloudflare deklaruje brak retencji danych inferencji Workers AI
  i nietrenowanie na treści klientów; serwer PilnujAuto nadal niczego
  nie przechowuje (zdjęcie tylko w RAM, `stored:false`).
- Przed startem produkcyjnym: umowy powierzenia (DPA) z Cloudflare,
  Google i hostingiem, rejestr czynności przetwarzania. To nie jest
  porada prawna — przy skali PRO warto potwierdzić z prawnikiem RODO.

### Bezpieczeństwo — uczciwe ograniczenia

- `APP_TOKEN` w APK da się wyciągnąć z aplikacji; chroni przed przypadkowym
  ruchem, nie przed zdeterminowanym nadużyciem. Limity zapytań ograniczają koszt.
  Docelowo: konto użytkownika + Play Integrity / App Attest.
- Telefon ma zmniejszać zdjęcie i usuwać EXIF/GPS przed wysyłką.
- Serwer nie zapisuje zdjęć, ale zdjęcie przechodzi przez hosting i dostawcę AI —
  dlatego zgoda użytkownika i płatne API z DPA są obowiązkowe.

## Strona i domena

- Strona w `site/` działa pod tym samym adresem Rendera co API; osobny
  hosting statyczny nie jest potrzebny.
- **pilnujauto.pl była zajęta** przy sprawdzeniu 2026-12-20 w home.pl
  (https://home.pl/szukaj-domeny/#d:pilnujauto.pl) — nie da się jej po prostu
  zarejestrować. Opcje: odkupienie od właściciela (giełda premium.pl /
  monitoring opcji w NASK), albo inna końcówka.
- Alternatywy do sprawdzenia u rejestratora przed zakupem (statusu nie
  potwierdzono w tym zadaniu, nie kupować w ciemno): `pilnujauto.auto.pl`,
  `pilnuj-auto.pl`, `pilnujauto.com.pl`, `pilnujauto.app`, `pilnujauto.eu`.
  Najbliższa marce i polska: `pilnujauto.auto.pl`.
- Do czasu wyboru domeny strona może działać pod darmowym adresem hostingu,
  a serwer skanów pod adresem hostingu — domena nie blokuje startu.

## Co wymaga konta / decyzji Michała

1. Konto hostingu (Render albo Fly.io) i wdrożenie — dane logowania Michała.
2. Klucz Gemini API z Google AI Studio (główne AI; darmowy poziom na
   testy, przed produkcją płatny z limitem wydatków — karta Michała)
   oraz konto Cloudflare (darmowe, bez karty): Account ID + token
   Workers AI jako zapas.
3. Decyzja o domenie: odkup pilnujauto.pl czy alternatywa, i zakup.
4. Konto Cloudflare Pages, jeśli strona ma iść tam.
5. Po wdrożeniu: wpięcie adresu serwera w APK i test na prawdziwym dowodzie,
   naklejce olejowej i polisie sprawcy.
