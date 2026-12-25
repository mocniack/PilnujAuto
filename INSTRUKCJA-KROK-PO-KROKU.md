# PilnujAuto — wdrożenie krok po kroku (decyzje Michała)

Nic nie założono na dane Michała, nic nie kupiono. Poniżej tylko kroki wymagające jego konta/płatności.

## 1. Hosting serwera odczytu (Render, Frankfurt, darmowy start)
1. Załóż konto na render.com (logowanie Google/GitHub Michała).
2. New → Blueprint / Web Service → wgraj folder `pilnujauto-serwer` (jest `render.yaml`, region Frankfurt, plan free, health `/health`).
3. W Environment ustaw: `APP_TOKEN` (długi losowy, wygeneruj menedżerem haseł), `GEMINI_API_KEY` (główne AI), `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN` (zapas), `RATE_SALT` (długi losowy). Nie wpisuj ich do kodu ani czatu.
4. Deploy. Otwórz `https://<adres-render>/` — ma pokazać wizytówkę PilnujAuto,
   a `https://<adres-render>/health` ma zwrócić OK.
5. Uwaga: darmowy Render usypia po ~15 min, pierwszy skan może czekać ok. minuty.

## 2. Klucz AI — główne Gemini, zapas Cloudflare Workers AI
1. Załóż darmowe konto na dash.cloudflare.com (bez karty). W panelu:
   Workers AI → Use REST API → Create a Workers AI API Token.
   Skopiuj Account ID i token (token pokazuje się raz).
2. Pierwsze użycie modelu Llama wymaga zgody na licencję Meta (prompt
   `agree`, raz na konto). Michał zgodził się na nią 2026-12-21, więc
   serwer sam wysyła `agree` przy pierwszym błędzie licencji (test
   połączenia albo skan) i ponawia zapytanie — ręcznie nic nie trzeba.
3. Wklej w panelu Render: `CLOUDFLARE_ACCOUNT_ID` i `CLOUDFLARE_API_TOKEN`
   (zapas; darmowa pula 10 000 neuronów/dobę).
4. Główne Gemini (decyzja Michała 2026-12-25): Google AI Studio na
   koncie Michała (aistudio.google.com) → Get API key → Create API key
   w projekcie PilnujAuto → klucz wyłącznie w Render jako
   `GEMINI_API_KEY` (Environment → Add Environment Variable), potem
   Manual Deploy. Bez klucza głównym zostaje Cloudflare. Przy limicie
   Gemini serwer sam przechodzi na zapasowy Cloudflare. PDF-y polis
   czyta zawsze Gemini. Do danych klientów nie używaj darmowego
   poziomu Gemini; przed produkcją płatny klucz z limitem wydatków
   i potwierdź DPA (to nie porada prawna).

## 3. Strona wizytówka (bez domeny na start)
1. Strona z `site/` jest serwowana przez ten sam Web Service pod adresem
   głównym Rendera; osobny hosting statyczny nie jest potrzebny.
2. Sprawdź stronę główną i `prywatnosc.html` na telefonie.

## 4. Domena — decyzja
- `pilnujauto.pl` była zajęta przy sprawdzeniu 2026-12-20 w home.pl; nie kupować w ciemno, status alternatyw trzeba potwierdzić u rejestratora w momencie zakupu (RDAP/DNS z tego środowiska nie dał wiarygodnego statusu).
- Kolejność do sprawdzenia u rejestratora: `pilnujauto.auto.pl`, `pilnuj-auto.pl`, `pilnujauto.com.pl`, `pilnujauto.app`, `pilnujauto.eu`.
- Po zakupie: podepnij domenę w Cloudflare Pages/Render i włącz HTTPS (hosting robi to sam).

## 5. Po wdrożeniu (robi Muse po podaniu adresu serwera, bez kluczy)
1. Wpiąć adres serwera w APK, zgodę przed skanem, zmniejszanie zdjęcia i usuwanie EXIF/GPS na telefonie.
2. Test: dowód (pole B/E), naklejka olejowa z filtrami, polisa sprawcy znak po znaku.
3. Testerom dopiero po teście Michała.

## Bezpieczeństwo danych
Serwer: bez bazy, bez zapisu na dysk, zdjęcie tylko w RAM, logi techniczne bez treści/IP, dane osobowe usuwane z wyniku, niepewne = ręczne wpisanie. Dane klientów, polis i dokumentów zostają na telefonie.
