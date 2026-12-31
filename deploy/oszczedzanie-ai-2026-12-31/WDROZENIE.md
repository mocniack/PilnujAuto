# Wdrożenie: oszczędzanie limitów AI i licznik zużycia (2026-12-31)

Decyzja Michała 2026-12-31 12:37 CET: „Wdróż oszczędzanie limitów
i licznik zużycia bez płatnego AI”. Bez płatnego AI, bez karty,
bez subskrypcji, bez domowego serwera OpenClaw. Koszt 0 zł.

## Co zawiera zmiana (tylko serwerowa trasa AI, bez APK i prototypu)

- Nowy plik `src/aiBudget.mjs` (SHA-256
  `ecdac98fccfecc83010d1402b5ba8e527bcc8b20c2ae04b24032044611f5e4ab`):
  cache identycznych zapytań tekstowych w RAM (12 h, maks. 200),
  deduplikacja identycznych zapytań w toku, jedno zapytanie w toku
  na użytkownika i funkcję, globalna kolejka maks. 2 wywołań AI,
  licznik zużycia w RAM, polityka zadań, krótki kontekst,
  tryb testowy z zapisanymi odpowiedziami.
- Patch `server-oszczedzanie-ai.patch` na `src/server.mjs`:
  - cache/deduplikacja/kolejka/licznik w `callAi` i `callAiText`;
  - tokeny z odpowiedzi dostawcy (Gemini usageMetadata, Groq/DeepSeek
    usage, Cloudflare usage), inaczej szacunek oznaczony estimated;
  - limit długości odpowiedzi per zadanie, także `maxOutputTokens`
    w Gemini (wcześniej bez limitu);
  - lekki model domyślnie: części i rozmowa diagnozy lekkie,
    mocny tylko kosztorys, dyskusja o zakresie naprawy i opis
    sprzedaży; dokumenty skanów jak dotąd;
  - limit minutowy 429: przejście na kolejnego dostawcę, a gdy nie
    ma kolejnego — jedno oczekiwanie w kolejce (Retry-After,
    maks. 15 s) i ponowienie, zamiast od razu błędu;
  - krótki kontekst: baza wiedzy/AutoKarma maks. 3000 znaków,
    długi kontekst panelu przycinany do fragmentów pytania;
  - tryb testowy: nagłówek `X-PilnujAuto-Ai-Test: 1` albo
    `MOCK_AI=1` — zapisane odpowiedzi oznaczone „Tryb testowy”,
    bez wołania AI i bez zużycia limitu;
  - `GET /health` dokłada `aiSaving: true` i `aiUsage` (agregaty);
  - nowy `GET /v1/ai-usage` (autoryzacja instalacji, kubełek read):
    agregaty i ostatnie 50 wpisów, bez VIN, tablic i danych
    osobowych;
  - naprawa istniejącego błędu: blok pytania o konstrukcję
    nadwozia stał w `/v1/vin` i odwoływał się do niezdefiniowanego
    `input` (każde poprawne zapytanie VIN padało); przeniesiony
    do `/v1/parts`, gdzie `input` istnieje.

Cache NIE obejmuje skanów ani VIN — serwer nie przechowuje danych
klientów, polis ani dokumentów; zdjęcia tylko w pamięci zapytania.

## Backup

`~/workspace/pilnujauto-serwer-backupy/pilnujauto-serwer-przed-oszczedzaniem-ai-2026-12-31-1138.tar.gz`
+ `.sha256`, `sha256sum -c` OK (bez `.secrets-local`).
Cofanie: przywrócenie backupu albo wcześniejszego commita GitHub,
nie ręczne przepisywanie.

## Weryfikacja lokalna (przed wdrożeniem)

- `node --check` server.mjs i aiBudget.mjs: OK.
- Nowe testy `test/aiBudget.test.mjs`: 8/8.
- Cały zestaw: 133/136. Trzy błędy sprzed zmiany, w plikach
  z 2026-12-29 nietkniętych tą zmianą: dwa testy kopii w `deploy/`
  i test bazy wiedzy 5.29 (dopisanie faktów z VIN).
- Lokalny serwer `MOCK_AI=1`: /health OK, kosztorys i VIN
  w trybie testowym bez AI, pytanie o tylne błotniki odpowiada
  reguła bez AI, `/v1/ai-usage` pokazuje wpisy test-mode.
- Checklista połączeń przeciw żywemu serwerowi przed wdrożeniem:
  WSZYSTKO OK (19 punktów, bez wołania AI).

## Kroki wdrożenia przez rodzica w przeglądarce (koszt 0 zł)

Uwaga: publikacja 11.8-test trwa równolegle. Nie nadpisuj żywych
plików lokalnymi kopiami. Lokalny serwer różni się od żywego:
lokalnie `contactForm.mjs`, na żywo `contactBrevo.mjs`; żywy
`site/index.html` może już pokazywać 11.8 — tej zmiany nie ruszać.

1. GitHub `mocniack/PilnujAuto`, `main`: dodaj nowy plik
   `src/aiBudget.mjs` (dokładnie ten z tego folderu, suma wyżej).
2. W żywym `src/server.mjs` zastosuj `server-oszczedzanie-ai.patch`.
   Import formularza kontaktowego ma zostać żywy
   (`contactBrevo.mjs`), a wpis instrukcji PDF w `STATIC_FILES`
   i `robots.txt` bez zmian. Jeśli patch nie pasuje do żywego
   pliku, zastosuj zmiany ręcznie według patcha, nie wgrywaj
   lokalnego `server.mjs` w całości.
3. Render `srv-dck3iuivcj2c73fllcmg`: Manual Deploy, poczekaj
   na Live.
4. Sprawdź na żywo bez spalania limitów:
   - `GET https://pilnujauto.onrender.com/health` pokazuje
     `aiSaving: true` i `aiUsage`;
   - `GET /v1/ai-usage` z nagłówkiem instalacji zwraca agregaty;
   - kosztorys z nagłówkiem `X-PilnujAuto-Ai-Test: 1` zwraca
     odpowiedź „Tryb testowy” bez wołania AI;
   - checklista połączeń: WSZYSTKO OK.
5. Dopiero potem prawdziwe zapytanie AI Michała na telefonie
   i ponowne `/v1/ai-usage`: wpis z zadaniem, dostawcą, modelem
   i tokenami; drugie identyczne zapytanie kosztorysu/części ma
   trafić w cache (`cacheHits` rośnie, bez nowego wywołania).

## Jak Michał sprawdzi licznik zużycia

Po wdrożeniu: otworzyć `https://pilnujauto.onrender.com/health`
i znaleźć `aiUsage` (wywołania, trafienia cache, tokeny wejścia
i wyjścia, podział na zadania i dostawców od startu serwera).
Szczegóły ostatnich 50 wywołań: `GET /v1/ai-usage` z nagłówkiem
instalacji aplikacji. Licznik jest w RAM, więc restart serwera
zeruje go — to pomiar do wyboru ewentualnego płatnego limitu
po tygodniu testów, nie księgowość.
