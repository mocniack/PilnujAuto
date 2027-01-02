// Prompty odczytu. Zasada Michała: nigdy nie zgaduj. Niepewne pole = null
// i wpis na liście "uncertain". Dane właściciela (imię, adres, PESEL, telefon,
// e-mail) NIE są odczytywane ani zwracane, poza numerem polisy i tablicą
// sprawcy, które są potrzebne do odnalezienia sprawcy.
export const BODY_TERMINOLOGY_RULE =   'TERMINOLOGIA BŁOTNIK/NADKOLE: kontrolujemy tylko błotniki i ranty błotników, bo one korodują. Błotnik to zewnętrzny element nadwozia nad kołem (przedni/tylny, lewy/prawy); jego rant może korodować. Nadkole to wyłącznie wewnętrzna, zazwyczaj plastikowa osłona pod błotnikiem — może być pęknięte, brakujące albo źle zamocowane, ale nie koroduje i nie ma rantu. Korozję widoczną przy kołach przypisuj rantowi błotnika, nigdy nadkolu. Strony ani osi nie zgaduj: przedni/tylny i lewy/prawy podaj tylko, gdy wynika to ze zdjęcia albo opisu, inaczej pisz ogólnie „rant błotnika”. Nadkoli nie ma w punktach auta w Antykorozji ani Sprzedaży. REGUŁA TYLNYCH BŁOTNIKÓW: tylne błotniki są zwykle zintegrowane z nadwoziem i spawane albo zgrzewane, więc ich wymiana oznacza wycięcie uszkodzonego fragmentu i wspawanie reperaturki rantu błotnika albo poszycia boku, a nie odkręcenie panelu. Przykręcane są zwykle błotniki przednie. Niektóre auta mają demontowalne tylne błotniki, ale to wyjątek: twierdź tak tylko, gdy masz źródło potwierdzające to dla dokładnego modelu (i rocznika/wersji nadwozia, jeśli ma znaczenie), i wskaż to źródło. Bez takiego źródła nie twierdź, że tylny błotnik trzymają śruby albo klipsy, nie opisuj jego odkręcania ani wymiany jak przedniego i każ sprawdzić dokumentację nadwozia dla dokładnego modelu. W szczególności Opel Vectra C kombi i Fiat Freemont mają tylne błotniki zintegrowane z nadwoziem. Potwierdzony wyjątek: Saturn S-Series z lat 1997–2002 ma demontowalne tylne błotniki; ten wyjątek dotyczy wyłącznie tego modelu i tych roczników.';

export const CHASSIS_SCHEME = [
  'Schemat podwozia auta osobowego (nadwozie samonośne), widok od spodu, przód auta u góry:',
  'progi biegną wzdłuż auta po bokach, tuż pod drzwiami, między przednim a tylnym kołem;',
  'podłużnice to mocne belki wzdłuż auta, od przodu do tyłu, po lewej i prawej stronie podłogi — nigdy w poprzek;',
  'belki poprzeczne (sanki z przodu, belka/sanki z tyłu) łączą podłużnice w poprzek auta przy osiach kół;',
  'podłoga to płaska blacha na środku, między podłużnicami, z tunelem pośrodku;',
  'wahacze to ramiona zawieszenia od belek/sanek do kół, przy każdym kole;',
  'półosie to wałki z gumowymi osłonami przegubów, od skrzyni biegów/dyferencjału w środku auta do kół napędowych;',
  'błotniki są nad kołami, na bokach auta, nie pod spodem — to zewnętrzne elementy nadwozia (przednie/tylne, lewe/prawe), których ranty korodują; nadkola wewnętrzne to zazwyczaj plastikowe osłony pod błotnikami, mogą być pęknięte/brakujące/źle zamocowane, ale nie korodują.',
  'Strona lewa/prawa zawsze z perspektywy kierowcy siedzącego w aucie; na zdjęciu spodu robionym od dołu lewa strona auta wypada po prawej stronie kadru.',
].join(' ');

export const SCAN_TYPES = {
  registration: {
    label: 'Polski dowód rejestracyjny',
    fields: 'make (D.1), model (D.3, a gdy puste D.2), year, firstRegistrationDate (pole B, format YYYY-MM-DD), fuel (jedna z wartości: Benzyna, Diesel, Benzyna + LPG, Hybryda, Elektryczny), engineCapacityCm3 (P.1, liczba całkowita cm3), enginePowerKw (P.2, kW), vin (pole E, dokładnie 17 znaków), plate (pole A), inspectionValidUntil (tylko wyraźny wpis/pieczątka badania technicznego SKP), maxMassKg',
    extra: [
      'Zdjęcie bywa obrócone o 90 stopni i pokazuje jedną albo obie strony dowodu — czytaj pola po wydrukowanych kodach (A, B, D.1, D.2, D.3, E, P.1, P.2, P.3), niezależnie od orientacji zdjęcia.',
      'Numery (VIN, tablica, daty, P.1, P.2) przepisuj znak po znaku, powoli, dokładnie jak wydrukowano. VIN ma dokładnie 17 znaków i nigdy nie zawiera liter I, O ani Q — taki znak w polu E to cyfra 1 albo 0.',
      'Jeśli pole jest widoczne i da się je odczytać, zwróć odczytaną wartość nawet przy wątpliwości co do pojedynczego znaku i dodaj nazwę pola do uncertain — aplikacja pokaże ją użytkownikowi do sprawdzenia z dokumentem. Null zwracaj tylko, gdy pola nie widać na zdjęciu albo nie da się go odczytać wcale.',
      'Data pierwszej rejestracji wyłącznie z pola B. Data wydania dowodu (pole I) i okres ważności (pole H) nigdy nie są datą pierwszej rejestracji ani terminem badania. Daty z dowodu (dzień.miesiąc.rok) zwróć jako YYYY-MM-DD.',
      'VIN wyłącznie jako samodzielny 17-znakowy numer z pola E; seria i numer dowodu (napis SERIA DR/... na marginesie) to nie VIN i nie wolno z niej składać VIN. Tablica wyłącznie z pola A.',
      'Pojemność tylko z P.1 (np. 1910,00 cm3 = 1910), moc tylko z P.2 w kW (nie przeliczaj na KM), paliwo z P.3 (D = Diesel, P = Benzyna). Masy F.1/F.2/G, homologacja K, numer silnika P.5 i obroty P.4 to nie te dane.',
      'Nie odczytuj danych właściciela.',
    ].join(' '),
  },
  policy: {
    label: 'Polisa OC/AC (własna)',
    fields: 'insurer, policyNumber, validFrom, validTo, scope (OC, AC, OC+AC), plate, vin',
    extra: 'Nie odczytuj imienia, nazwiska, adresu, PESEL, telefonu ani e-maila ubezpieczającego.',
  },
  'policy-terms': {
    label: 'Warunki polisy OC/AC',
    fields: 'insurer, policyNumber, validFrom, validTo, oc: {present}, ac: {present, variant, sumInsured, ownContribution, integralFranchise, deductibleFranchise, partsDepreciation, fixedSum, discountProtection}, assistance: {present, replacementCar, replacementCarDays, towingLimitKm}, nnw: {present, sumInsured}, glass: {present, limit}, replacementCarVerdict, clauses: [{name, value, meaning}]',
    extra: 'OC i AC analizuj osobno. Pojazd zastępczy z własnej polisy oddziel od pojazdu zastępczego z OC sprawcy. Brak zapisu w dokumencie = null i uncertain, nigdy „nie przysługuje”. Każdą wartość oprzyj na widocznym zapisie. Nie odczytuj danych osobowych ubezpieczającego.',
  },
  'culprit-policy': {
    label: 'Polisa sprawcy',
    fields: 'insurer, policyNumber, plate, validFrom, validTo',
    extra: 'To dane krytyczne do odnalezienia sprawcy: numer polisy i tablicę przepisz znak po znaku tylko, gdy są jednoznaczne. Przy jakiejkolwiek wątpliwości null i uncertain. Nie odczytuj imienia, adresu ani PESEL sprawcy.',
  },
  'oil-sticker': {
    label: 'Naklejka wymiany oleju',
    fields: 'serviceDate (YYYY-MM-DD), mileageKm, oilType, nextMileageKm, nextDate, filtersChanged: {oil, fuel, cabin, air} (true tylko przy wyraźnie odhaczonym polu, false przy pustym, null przy niepewnym)',
    extra: 'Sprawdź sekcję WYMIENIONE FILTRY i odczytaj każde odhaczone pole. Następna wymiana to nie przebieg wymiany.',
  },
  'element-sticker': {
    label: 'Naklejka/kartka serwisowa elementu',
    fields: 'serviceDate (YYYY-MM-DD), mileageKm, nextMileageKm, nextDate, detail, filtersChanged: {oil, fuel, cabin, air}',
    extra: 'Jeśli naklejka dotyczy innego elementu niż oczekiwany, wpisz to w uncertain zamiast zgadywać daty. Wyjątek — badanie techniczne SKP: datę ważności badania przyjmuj wyłącznie z dowodu rejestracyjnego z wpisem/pieczątką badania albo z zaświadczenia SKP. Sama naklejka kontrolna na szybie (numer, miesiąc/rok) nigdy nie jest podstawą daty: zwróć wtedy pola dat jako null, a w notes wpisz dokładnie: „To naklejka kontrolna na szybie — zeskanuj dowód rejestracyjny z wpisem badania albo zaświadczenie SKP.” Miesiąca/roku z naklejki nie przeliczaj na datę ważności.',
  },
  invoice: {
    label: 'Faktura/paragon warsztatowy',
    fields: 'serviceDate (YYYY-MM-DD), mileageKm, amountPln, items: [{name, amountPln}], filtersChanged: {oil, fuel, cabin, air}',
    extra: 'Nie odczytuj danych klienta ani warsztatu poza nazwami usług i kwotami.',
  },
  odometer: {
    label: 'Licznik przebiegu',
    fields: 'mileageKm (pełna liczba kilometrów, bez ucinania cyfr)',
    extra: 'Połącz cyfry w jednej linii. Jeśli pierwsza cyfra jest niepewna albo odczyt mógł zgubić cyfrę, zwróć null i uncertain. Przebieg dzienny (trip) to nie przebieg całkowity.',
  },
  nameplate: {
    label: 'Tabliczka znamionowa',
    fields: 'paintCode, colorName, paintType, trim, vin',
    extra: 'Kod lakieru tylko, gdy jest wyraźnie oznaczony; nie zgaduj kodu z koloru.',
  },
  'warning-light': {
    label: 'Kontrolka na desce rozdzielczej',
    fields: 'lights: [{name, color, meaning, urgency}]',
    extra: 'Nazwij tylko kontrolki faktycznie świecące na zdjęciu.',
  },
  damage: {
    label: 'Uszkodzenie pojazdu',
    fields: 'damagedParts: [{part, side, severity}], description',
    extra: 'Strona lewa/prawa z perspektywy kierowcy siedzącego w aucie. Przy niepewności strony wpisz null. ' + BODY_TERMINOLOGY_RULE + ' ' + CHASSIS_SCHEME,
  },
  'corrosion-element': {
    label: 'Rozpoznanie miejsca auta na zdjęciu do Antykorozji EXPERT',
    fields: 'element (jedna z: prog, podluznica, podloga, blotnik, belka-poprzeczna, wahacz, polos, inne, nie-widac), side (lewa, prawa albo null), axle (przednia, tylna albo null), confidence (wysoka, srednia, niska), confidenceReason (krótki powód po polsku, co konkretnie widać), candidates: [{element, side, axle}]',
    extra: [
      CHASSIS_SCHEME,
      BODY_TERMINOLOGY_RULE,
      'Nazwij JEDNO główne miejsce auta widoczne na zdjęciu. Rozróżniaj po kształcie i sąsiedztwie: próg to długa listwa pod drzwiami na boku auta; podłużnica to gruba belka wzdłuż auta pod podłogą; podłoga to szeroka płaska blacha; błotnik to zewnętrzny łuk blachy nad kołem (przedni/tylny, lewy/prawy), którego rant koroduje, a nadkole wewnętrzne to zazwyczaj plastikowa osłona pod błotnikiem (pęknięta/brakująca/źle zamocowana, nie skorodowana); belka poprzeczna idzie w poprzek auta przy osi kół; wahacz to ramię od belki do koła; półoś to wałek z gumową osłoną przegubu do koła.',
      'Stronę (lewa/prawa) i oś (przednia/tylna) podaj tylko, gdy widać punkt odniesienia: koło, drzwi, reflektor/lampę, zderzak albo układ podwozia. Sam zbliżony fragment blachy bez odniesienia = side null, axle null, confidence niska — nigdy nie zgaduj strony ani osi.',
      'confidence wysoka tylko, gdy element i strona są jednoznaczne; srednia, gdy element pewny, a strona/oś wątpliwa; niska, gdy nie widać, co to za miejsce. candidates to inne możliwe miejsca, gdy wahasz się między dwoma.',
      'Gdy zdjęcia nie da się przypisać (ciemne, nieostre, sam fragment rdzy bez kształtu elementu), element nie-widac i confidence niska.',
    ].join(' '),
  },
  'element-state': {
    label: 'Ocena aktualnego stanu elementu auta ze zdjęcia',
    fields: 'visible (true/false), verdict (jedna z: ok, wkrotce, wymien, nie-widac), summary, recommendation',
    extra: [
      'To zdjęcie AKTUALNEGO STANU elementu auta (np. pasek osprzętu, pasek rozrządu, opona, klocek hamulcowy, akumulator, filtr, zbiorniczek płynu), a NIE naklejka, kartka serwisowa ani dokument. Nie odczytuj dat, przebiegów ani numerów polis i nie pisz o naklejce kontrolnej na szybie ani o polisie sprawcy.',
      'Nazwę ocenianego elementu podaje kontekst zapytania. Oceń wyłącznie to, co faktycznie widać na zdjęciu: zużycie, pęknięcia, przetarcia, nalot, wycieki, poziom płynu, stan bieżnika, korozję styków itp. — zależnie od elementu.',
      'visible=false i verdict nie-widac tylko, gdy elementu nie widać, widać inny element albo zdjęcie jest nieostre/ciemne; wtedy w summary napisz po polsku, co widać, a w recommendation, jak zrobić dobre zdjęcie tego elementu z bliska.',
      'Gdy element widać: verdict ok = stan dobry, element nadaje się do dalszej jazdy/użytkowania; wkrotce = widać zużycie, wymianę/kontrolę zaplanuj wkrótce; wymien = element nadaje się do wymiany teraz (np. głębokie pęknięcia paska, bieżnik na granicy, klocek prawie bez materiału, mocny wyciek).',
      'summary 1-2 zdania poprawną polszczyzną, co konkretnie widać. recommendation konkretny następny krok prostym językiem. Nie strasz i nie bagatelizuj; nie zgaduj stanu miejsc spoza kadru ani daty ostatniej wymiany.',
    ].join(' '),
  },
  corrosion: {
    label: 'Ocena korozji elementu auta ze zdjęcia',
    fields: 'visible (true/false), severity (jedna z: brak, nalot, zaawansowana, dziury, nie-widac), summary, recommendation',
    extra: BODY_TERMINOLOGY_RULE + ' Oceń wyłącznie to, co widać. visible=false i severity nie-widac tylko, gdy elementu nie widać albo zdjęcie jest nieostre/ciemne. Gdy element widać: brak = blacha czysta bez rdzy; nalot = powierzchniowy nalot/pęcherze lakieru; zaawansowana = głęboka korozja, łuszcząca się blacha, mocne wżery bez dziur na wylot; dziury = przegnicie na wylot. summary 1-2 zdania po polsku, co konkretnie widać; recommendation konkretny następny krok prostym językiem. Surowość proporcjonalna: jedna spróchniała część progu albo inny jeden element bez dziur na wylot NIE oznacza auta niejezdnego i nie każ od razu przestać jeździć ani pilnie jechać do warsztatu — zalecaj zaplanowanie naprawy i kontrolę na podnośniku przy okazji. O niejezdności i realnym zagrożeniu konstrukcji pisz tylko przy dziurach na wylot w elementach nośnych (podłużnice, mocowania zawieszenia, podłoga przy mocowaniach) albo gdy widać pęknięcia/odkształcenie konstrukcji. Pisz poprawną polszczyzną, z właściwą odmianą: np. „nalot na blasze” (nie „na blachie”), „rdza na progu”, „pęcherze lakieru”.',
  },
  estimate: {
    label: 'Kosztorys naprawy EXPERT ze zdjęcia uszkodzeń pojazdu',
    fields: 'operations: [{part, side, action, name, hours, partsPln, paintPln, totalLowPln, totalHighPln, confidence, confidenceReason}], summary',
    extra: [
      BODY_TERMINOLOGY_RULE,
      'W kosztorysie część „nadkole” to wyłącznie wewnętrzna, zazwyczaj plastikowa osłona pod błotnikiem, bez lakierowania; błotnik to element zewnętrzny (przód/tył, lewa/prawa) z ewentualnym lakierowaniem. Nie mieszaj cen ani robocizny błotnika i nadkola wewnętrznego — to osobne pozycje.',
      'Ułóż orientacyjny kosztorys naprawy wyłącznie z uszkodzeń widocznych na zdjęciu. Każda pozycja to wytypowana część do wymiany albo naprawy: part = nazwa elementu po polsku (np. błotnik przedni, zderzak przedni, reflektor), side = strona lewa/prawa z perspektywy kierowcy (przy niepewności strony puste), action = jedna z: wymiana, naprawa, lakierowanie, name = krótka nazwa pozycji po polsku.',
      'Ceny każdej pozycji: hours = czas robocizny w roboczogodzinach (liczba), partsPln = orientacyjna cena części netto w zł (liczba, 0 przy samej naprawie/lakierowaniu bez wymiany), paintPln = orientacyjny koszt lakierowania netto w zł (liczba, 0 gdy elementu się nie lakieruje). Ceny typowe dla niezależnego warsztatu blacharsko-lakierniczego w Polsce, bez danych Audatex i bez numerów części/OEM — numerów części nigdy nie wymyślaj.',
      'Widełki i pewność przy każdej pozycji: totalLowPln i totalHighPln = przedział ceny całej pozycji netto w zł (część + robocizna przy stawce 150 zł/rbh + lakierowanie), góra przedziału mniej niż 2× dół, suma pozycji wewnątrz przedziału. confidence = jedna z: wysoka (uszkodzenie dobrze widoczne), srednia, niska (możliwe uszkodzenie ukryte). confidenceReason = krótki powód po polsku, np. „uszkodzenie dobrze widoczne na zdjęciu” albo „możliwe uszkodzenie ukryte — do sprawdzenia na oględzinach”.',
      'Ten sam element widoczny raz = jedna pozycja; nie dubluj pozycji. Uszkodzeń ukrytych (pod zderzakiem, w komorze silnika, zawieszenie) nie zgaduj jako pewnych: pozycja z confidence niska i powodem o oględzinach albo wpis do uncertain. Gdy na zdjęciu nie widać uszkodzeń, operations = [] i summary mówi o tym wprost.',
      'summary: 1-2 zdania po polsku, co widać i że kosztorys jest orientacyjny, ostateczna cena po oględzinach. Pisz poprawną polszczyzną.',
    ].join(' '),
  },
  'fuel-receipt': {
    label: 'Dystrybutor paliwa albo paragon ze stacji paliw',
    fields: 'liters (ilość paliwa w litrach, liczba), pricePerLiter (cena za litr w zł, liczba), totalCost (kwota do zapłaty w zł, liczba), fuelType (nazwa paliwa, np. Diesel, Benzyna 95, LPG), date (YYYY-MM-DD)',
    extra: 'Czytaj tylko wartości faktycznie widoczne na dystrybutorze albo paragonie. Litrów nie przeliczaj z kwoty i ceny — jeśli nie widać ilości, liters = null i uncertain. Nie odczytuj danych klienta, numeru karty ani NIP nabywcy.',
  },
  'trip-computer': {
    label: 'Komputer pokładowy auta — średnie spalanie',
    fields: 'averageConsumption (średnie spalanie w l/100 km, liczba), mileageKm (przebieg całkowity, jeśli widoczny)',
    extra: 'Średnie spalanie to wartość z jednostką l/100km (albo L/100), nie spalanie chwilowe i nie zasięg w km. Jeśli widać tylko chwilowe albo nie da się odróżnić, averageConsumption = null i uncertain. Przebieg dzienny (trip) to nie przebieg całkowity.',
  },
  'vehicle-history': {
    label: 'Strona raportu Historii pojazdu z historiapojazdu.gov.pl (dane CEPiK)',
    fields: 'found (true, gdy strona jest raportem Historii pojazdu), registrationPlate (numer rejestracyjny), vin, firstRegistrationDate (data pierwszej rejestracji, YYYY-MM-DD), reportDate (data wygenerowania raportu, YYYY-MM-DD), inspectionValidUntil (ważność badania technicznego SKP, YYYY-MM-DD), ocValidUntil (koniec ważności OC, YYYY-MM-DD), ownersCount (liczba właścicieli podana wprost jako liczba), registrationsCount (liczba rejestracji pojazdu podana wprost jako liczba), ownerChangesCount (liczba zmian właściciela podana wprost jako liczba), ownerType (jedna z: osoba-prywatna, firma, organizacja, albo puste), stolen (jedna z: tak, nie, nie-widac), deregistered (jedna z: tak, nie, nie-widac), significantDamage (jedna z: tak, nie, nie-widac), significantDamages: [{date (YYYY-MM-DD albo null), description}], registrationDates: [daty zdarzeń rejestracji pojazdu widoczne na tej stronie, YYYY-MM-DD], disposalDates: [daty zbycia pojazdu widoczne na tej stronie, YYYY-MM-DD], withdrawnPeriods: [{from (YYYY-MM-DD), to (YYYY-MM-DD albo null)}], readings: [{date (YYYY-MM-DD), mileage (stan licznika w km, liczba), source (np. badanie techniczne, kontrola drogowa, wymiana licznika)}]',
    extra: [
      'Czytaj CAŁĄ stronę raportu, nie tylko nagłówek: dane pojazdu, właściciele, zdarzenia (rejestracje, zbycia, zmiany właściciela), badania techniczne i wszystkie stany licznika, szkoda istotna, wycofanie z ruchu, kradzież i wyrejestrowanie. Aplikacja wysyła każdą stronę raportu osobno i łączy wyniki ze wszystkich stron, więc zwracaj wyłącznie to, co widać na TEJ stronie — list nie uzupełniaj z innych stron ani z wiedzy o aucie.',
      'Liczby właścicieli, rejestracji i zmian właściciela zwracaj tylko, gdy raport podaje je wprost jako liczby. Nie licz ich sam z listy zdarzeń — daty zdarzeń rejestracji i zbycia zwróć w registrationDates i disposalDates, a aplikacja policzy je po połączeniu wszystkich stron.',
      'readings: WSZYSTKIE stany licznika widoczne na stronie — z badań technicznych, kontroli drogowej, po wymianie licznika i przy innych zdarzeniach; nie pomijaj i nie poprawiaj odczytów, nawet gdy przebieg maleje.',
      'significantDamage: "tak" tylko przy wpisie o szkodzie istotnej zgłoszonej przez ubezpieczyciela (dane CEPiK od 1.03.2020), wtedy significantDamages to wszystkie takie wpisy ze strony; "nie" tylko, gdy raport wprost informuje o braku wpisu; inaczej "nie-widac". Brak wpisu o szkodzie istotnej NIGDY nie znaczy „bezwypadkowy”.',
      'stolen/deregistered: "tak" albo "nie" tylko przy wyraźnej informacji w raporcie, inaczej "nie-widac" (nie znalazłem w raporcie — to nie jest odpowiedź „nie”). Wycofanie z ruchu to nie wyrejestrowanie.',
      'Ignoruj dane osobowe właścicieli i współwłaścicieli: imiona, nazwiska, adresy, PESEL — z właścicieli zwracasz tylko liczby i typ. Dat ważności badania i OC nie wyliczaj z innych dat.',
      'Jeśli strona nie jest raportem Historii pojazdu, found=false, pola null, flagi "nie-widac", listy puste i uwaga w notes, co widać.',
    ].join(' '),
  },
'auto-document': {     label: 'Skaner AI EXPERT',     fields:       'found (true/false), detectedType (registration, policy, policy-terms, culprit-policy, oil-sticker, element-sticker, invoice, odometer, dashboard, engine-bay, invoice-or-service, service-book, inspection-certificate, form, other), confidence (0-1), make, model, year, vin, plate, firstRegistrationDate (YYYY-MM-DD), inspectionValidUntil (YYYY-MM-DD), engine, fuel, paintCode, serviceDate (YYYY-MM-DD), mileage (number, km), nextDueMileage (number, km), nextDueDate (YYYY-MM-DD), oilType, filtersChanged, amountPln (number), title, insurer, policyNumber, validFrom (YYYY-MM-DD), validTo (YYYY-MM-DD), scope, detail',     extra: [       'Sam rozpoznaj typ zdjęcia albo dokumentu i zwróć go w detectedType; nie zgaduj — gdy typu nie da się pewnie rozpoznać, ustaw found=false, detectedType=other i niskie confidence.',       'Wypełniaj tylko pola właściwe dla rozpoznanego typu; pozostałe pola ustaw na null.',       'Nie odczytuj danych osobowych: imienia, nazwiska, adresu, PESEL, telefonu ani e-maila.',     ].join(' '),   },   'mandaty-case': {     label: 'Zdjęcie w sprawie kierowcy',     fields: 'title, issuer, date (YYYY-MM-DD), dueDate (YYYY-MM-DD), amountPln (number), city, detail',     extra: [       'Opisz tylko fakty widoczne na zdjęciu lub dokumencie sprawy kierowcy (np. mandat, wezwanie, pismo).',       'Rozróżniaj wystawcę dokumentu (issuer) od innych podmiotów wymienionych w treści; nie zgaduj wystawcy, jeśli nie jest widoczny.',       'Nie odczytuj danych osobowych: imienia, nazwiska, adresu, PESEL, telefonu ani e-maila.',     ].join(' '),   },   form: {
    label: 'Zdjęcie do formularza',
    fields: 'fields: [{label, value}]',
    extra: 'Odczytaj tylko pola widoczne na zdjęciu, bez danych osobowych.',
  },
};

export function buildPrompt(type, context = '') {
  const spec = SCAN_TYPES[type];
  return [
    'Jesteś precyzyjnym odczytem dokumentów samochodowych dla aplikacji PilnujAuto.',
    `Typ dokumentu: ${spec.label}.`,
    `Zwróć wyłącznie JSON o polach: ${spec.fields}, uncertain: [nazwy pól niepewnych], notes: [krótkie uwagi po polsku].`,
    'Uwagi w notes pisz wyłącznie poprawną polszczyzną i nigdy nie wpisuj do nich nazw pól z kodu (np. serviceDate, mileageKm, nextDate, detail) — nazywaj dane po polsku: data wymiany, przebieg, data następnej wymiany, opis.',
    'Nigdy nie zgaduj ani nie uzupełniaj z wiedzy o aucie. Pole nieobecne albo nieczytelne = null i nazwa pola w uncertain. Pole widoczne, ale wątpliwe co do znaku: zwróć odczytaną wartość i dodaj nazwę pola do uncertain, żeby użytkownik sprawdził ją z dokumentem (wyjątek: polisa sprawcy — tam wątpliwy numer zawsze null).',
    spec.extra,
    context ? `Kontekst zapytania: ${context}` : '',
    'Nie zwracaj żadnego tekstu poza JSON.',
  ].join('\n');
}
