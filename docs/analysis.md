# Jak powstaje wiedza o rutynie

[Projekt](../README.md) · [Tabele](data.md) · [Ocena](demo.md)

System aktualizuje co dobę rozkłady, grupy miejsc, warianty tras i statystyki par. Nie otrzymuje planu dnia ani identyfikatorów pojazdów. Poniższe progi są propozycją do kalibracji na symulacji.

## 1. Od pomiarów do miejsc

1. Posortować pomiary i policzyć przerwy. Rozdzielać odcinki przy luce powyżej 3 minut. Nie przypisywać całej luki do ostatniego miejsca. Minuta jest obserwowana, gdy zawiera wiarygodną próbkę. Raportować udział takich minut i rozkład dokładności.
2. Szukać pobytów od 5 minut wokół odpornego środka pozycji. Punkt startowy to 90% próbek w promieniu 35 m. Uwzględnić deklarowaną dokładność przy ważeniu punktów i osobno oznaczać niepewne pobyty. Nie zwiększać promienia bez ograniczenia przy słabym GPS.
3. Grupować środki wizyt każdego telefonu w przestrzeni, zaczynając od sąsiedztwa 50 m i trzech różnych dni do uznania miejsca za powtarzalne. Zachować pojedyncze wizyty. Położone blisko siebie lokale mogą pozostać jednym nierozstrzygniętym obszarem.
4. Rozcinać czas pobytu na dni do agregacji, zachowując jeden visit_id. Zliczać sekundy pobytu, odrębne dni, rozkład godzin i miejsca poprzedzające oraz następne. Nie premiować telefonu tylko dlatego, że raportuje częściej.

## 2. Dom, praca i rytm

Dom oceniamy na podstawie regularnych powrotów po długiej nieobecności, długich pobytów w różnych typach dni i rozpoczynania tam powtarzalnych podróży. Dla pracy szukamy regularnych długich wizyt, cyklicznych zmian i przejść z prawdopodobnego domu. Porównujemy kandydatów łącznie, dopuszczając brak pracy poza domem i kilka lokalizacji pracy. Sama pora nocna nie rozstrzyga roli.

- **Pracownik nocny.** Dopasować rytm wokół najczęstszych długich pobytów i wyjść. Zdarzenia 23:55 i 00:05 powinny leżeć blisko siebie. Wybrać początek doby aktywności w rzadko występującej porze wyjścia, liczyć kwantyle względem tej kotwicy. Grupować dni według przebiegu aktywności, a następnie porównywać z dniem tygodnia.
- **Pierwszy ruch.** Rejestrować pierwsze trwałe przemieszczenie przekraczające rozrzut GPS po długim postoju. Wyjście z domu wymaga opuszczenia strefy miejsca na co najmniej 5 min. Przy luce podać przedział między ostatnią obecnością a pierwszą pozycją poza domem. Ruch wewnątrz mieszkania i pobudka mogą być niewidoczne.
- **Telefon zostawiony w biurze.** Zachować faktyczny postój urządzenia. Pojedyncza nietypowa noc daje słaby dowód zmiany domu. Pokazać alternatywy, w tym pozostawienie urządzenia. Bez dodatkowego sygnału nie przypisywać osobie pewnego pobytu.
- **Zakupy.** Szukać regularnych krótszych postojów na drodze powrotnej i w weekendy. W wariancie GPS-only opisywać wzorzec wizyt. Dopiero osobne dopasowanie do obrysów lokali daje kategorię handlową. Przy kilku lokalach w promieniu błędu pokazać alternatywy.

## 3. Typowe drogi

Dla każdej uporządkowanej pary miejsc wyodrębnić przejazdy. Dojazd z postojem w sklepie zachować jako łańcuch dwóch odcinków. Porównać trasy bezpośrednie osobno. Odrzucić z grupowania przejazdy o zbyt dużych lukach, ale pokazać ich liczbę.

Uprościć geometrię, próbkować po odległości co 50 m i zapisać kolejność przecinanych komórek. Najpierw porównać udział wspólnych komórek, potem dla podobnych kandydatów obliczyć dyskretną odległość Frécheta uwzględniającą kolejność punktów. Grupować podobne przejazdy i wybrać rzeczywisty przejazd o najmniejszej sumie odległości od pozostałych. Dla wariantu pokazać udział, liczbę dni, pory wyjazdu i kwantyle czasu przejazdu. Nie dopasowywać do niewidocznych w GPS szczegółów sieci ulic.

## 4. Powtarzalna współobecność

Przy 100 telefonach jest 4950 par. Porównanie każdej pary co 15 s przez 2015 godzin nowojorskiego eksperymentu oznaczałoby **2 393 820 000 porównań**. Zamiast pełnego iloczynu tworzymy kandydatów tylko w bliskich komórkach czasu i przestrzeni.

1. Wybrać jedną pozycję na urządzenie na wspólnej siatce czasowej. Interpolować tylko między próbkami oddalonymi do 45 s. Dla gorszego próbkowania raportować utratę pokrycia. Użyć komórek 50 m i ośmiu sąsiadów dla progu bliskości do 35 m. Usunąć powtórzenia tej samej pary i chwili.
2. Łączyć zgodne chwile w epizody. Dla ruchu badać odległość, prędkość i kąt między wektorami z okien minutowych. Dla postoju badać czas nakładania wizyt i odległość środków. Zachować liczbę innych urządzeń w otoczeniu. Nie łączyć przez długie luki.
3. Dla każdej pary liczyć odrębne dni, tygodnie, miejsca, czas i udział zgodnych epizodów względem wspólnego pokrycia. Mianownik wyznaczyć z przecięcia okresów obserwowalności obu urządzeń, także gdy były daleko.
4. Oszacować tło dla wybranych par przez przetasowanie całych dni drugiego telefonu między tymi samymi dniami tygodnia, z zachowaniem pory i zwyczajowych tras. Porównać liczbę epizodów z medianą i rozrzutem tła. Mało wymiennych dni oznacza słaby dowód. Regularne spotkanie co tydzień o tej samej porze też może przetrwać tasowanie.
5. Oddzielić powtarzalność w tłumie od zgodności w wielu niezależnych kontekstach. Wspólne biuro i metro są możliwymi wyjaśnieniami. Pokazać współobecność oraz dowody za i przeciw hipotezie koordynacji. Typ relacji pozostaje nieznany.

## 5. Pamięć i korekta hipotez

Porównywać ostatnie 7 dni z poprzednimi 28 i historią od początku. Pokazywać zmianę udziału miejsca, przesunięcie mediany wyjścia i zmianę dominującej trasy. Wstępnie wymagać co najmniej 5 obserwowalnych dni w tygodniu i potwierdzenia w kolejnym tygodniu przed trwałą zmianą roli. Podczas krótkiego wyjazdu utrzymać poprzednią hipotezę z ostrzeżeniem.

Dla każdego kandydata zapisywać składowe oceny, różnicę względem drugiego miejsca, liczbę dni i identyfikatory dowodów. Na początek ranking według średniej z udziałów dostępnych cech w skali 0–1, z minimalnym wymaganym pokryciem ustalonym na walidacji. Wynik rankingu nie jest prawdopodobieństwem. Statusy to za mało danych, konkurencyjne hipotezy, stabilny wzorzec i możliwa zmiana.

**Przykład oczekiwanego odczytu, dane ilustracyjne.** Po 28 dniach p017 wraca do miejsca M3 w 19 z 23 dobrze obserwowanych dni. W 12 z 16 bezpośrednich dojazdów do M8 wybiera trasę północną. Po zamknięciu mostu pięć kolejnych przejazdów prowadzi na południe. System pokazuje zmianę trasy. Przyczyna zamknięcia mostu jest znana wyłącznie autorowi danych testowych.
