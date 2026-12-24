# Galeria++

Desktopowa galeria dla Linux Mint. Łączy się z Immichem i pokazuje wszystkie zdjęcia i filmy jak telefon: oś czasu, osoby, wspomnienia, kolaże i filmy.

## Instalacja

Kliknij dwukrotnie pobrany plik `galeria-plus-plus_0.8.0_amd64.deb` albo w folderze, w którym leży:

```
sudo apt install ./galeria-plus-plus_0.8.0_amd64.deb
```

Potem „Galeria++” w menu. Przy pierwszym uruchomieniu podaj adres Immicha (samo IP wystarczy, port 2283 dopisze się sam), e-mail i hasło. Dysku SMB nie trzeba podpinać, ale VPN musi działać.

## Co robi ze zdjęciami

- W Immichu zmienia tylko jedno: „Usuń” (albo klawisz Delete) przenosi zdjęcia do kosza Immicha, po pytaniu i z przyciskiem „Cofnij”. Później przywrócisz je w koszu w Immichu, dopóki ich sam nie usunie (zwykle po 30 dniach). Gdy kosz w Immichu jest wyłączony, galeria niczego nie usuwa. Klucz API tworzy przy logowaniu, a hasła nie zapisuje.
- Startuje w oknie na cały ekran, z widocznym paskiem zadań. F11 włącza i wyłącza pełny ekran.
- Listę zdjęć odświeża co 10 minut, a od razu po kliknięciu „Odśwież” na dole paska bocznego (albo F5).
- Po zaznaczeniu jednego zdjęcia „Zaznacz wszystkie” (Ctrl+A) bierze całą zakładkę albo folder, z uwzględnieniem filtrów.
- Twarze rozpoznaje na tym komputerze, na podglądach, które Immich już ma. Raspberry Pi tylko wysyła pliki. Uczenie maszynowe w Immichu może być wyłączone.
- Album dostaje osoba, która jest na co najmniej 20 zdjęciach z trzech różnych miesięcy. Próg zmienisz na dole strony „Osoby”. Krzyżyk na osobie albo „Usuń z Osób” zdejmuje ją z listy, a zdjęcia zostają. Na dole strony można ją przywrócić.
- Wyszukiwarka rozumie daty („2 lipca”, „lipiec 2025”, „2-5 lipca”, „w zeszłym tygodniu”, „lato 2025”, „wigilia”), osoby, miejsca i to, co widać („kot”, „samochód”, „zachód słońca”). Można to łączyć: „Ola plaża lipiec”.
- To, co widać, sprawdza na tym komputerze, na miniaturach, raz dla każdego zdjęcia. Zna około 480 haseł z odmianą. Myli się czasem, a drobnych rzeczy w tle zwykle nie zauważa. „Mniej pewne” dołącza słabsze trafienia. Z filmu widzi tylko okładkę.
- Przycisk „Filtry” rozwija filtry zakładki, między innymi rodzaj, format pliku (JPG, HEIC, MOV…), rok, miejsce, osobę i to, co widać. Liczba na przycisku mówi, ile jest włączonych.
- „Ustaw miejsce” i „Skanuj miejsca” zapisują miejsca tylko w galerii na tym komputerze (w Immichu nic się nie zmienia). Skan patrzy na zdjęcia z tych samych dni, nazwy folderów i obraz, a zapisuje dopiero to, co zatwierdzisz. Po obrazie zna około 240 miast, głównie po znanych zabytkach.
- Live Photos mają znacznik na miniaturce i własną zakładkę. Ruch z dźwiękiem włącza się po najechaniu na „Live” w podglądzie albo po przytrzymaniu zdjęcia, a filmy i wspomnienia używają go zamiast nieruchomego kadru. Immich musi mieć oba pliki: zdjęcie i film MOV.
- GIF-y, animowane WebP i PNG mają znacznik „GIF”, ruszają się pod kursorem i w podglądzie. Znajdziesz je filtrem „Rodzaj” albo wpisując „gify”.
- Otwiera też to, z czym Immich sobie nie poradził: gdy brakuje podglądu, pobiera oryginał i robi podgląd tutaj (HEIC, JPEG XL, AVIF, TIFF, JPEG 2000, PSD, BMP, SVG i RAW-y; z RAW-a bierze podgląd zapisany przez aparat). Filmy, których okno nie odtwarza (np. AVI, WMV, MPG, MTS, HEVC), zamienia w locie na tym komputerze.
- „Foldery” to Twoje własne zbiory zdjęć, filmów i GIF-ów. Dodajesz do nich przyciskiem „Do folderu”. Istnieją tylko w galerii na tym komputerze: pliki zostają w Immichu na swoim miejscu, a usunięcie folderu nie usuwa zdjęć.
- „Przekopiuj do…” zapisuje oryginały w wybranym folderze na komputerze i pamięta sześć ostatnich miejsc. Niczego nie nadpisuje, a plików, które już tam są, nie dubluje.
- Kolaże zapisuje w `Obrazy/Galeria++` (lub `Pictures`), filmy w `Wideo/Galeria++` (lub `Videos`).
- Miniatury, imiona i rozpoznane twarze leżą w `~/.config/Galeria++`.

## Praca nad kodem

Najpierw skopiuj większe modele z zainstalowanej apki, a potem doinstaluj resztę:

```
cp /opt/Galeria++/resources/app.asar.unpacked/models/*.onnx models/
npm install --cpu=wasm32
npm start      # uruchom
npm test       # testy
npm run deb    # zbuduj instalator w dist/
```

| Plik | Rola |
| --- | --- |
| `src/main.js` | okno, ustawienia, miniatury, polecenia z interfejsu |
| `src/immich.js` | klient API Immicha |
| `src/worker.js`, `src/faces.js` | osobny proces: wykrywanie twarzy i grupowanie w osoby |
| `src/places.js` | skan miejsc: model obrazu i łączenie wskazówek |
| `src/motion.js` | ruch z Live Photos: zamiana HEVC na format, który okno odtworzy |
| `src/formats.js`, `src/fallback.js` | podgląd z oryginału, gdy Immich go nie ma |
| `src/play.js` | zamiana w locie filmów, których okno nie odtworzy |
| `src/ffmpeg.js` | uruchamianie ffmpeg |
| `src/copy.js` | kopiowanie oryginałów do folderu na komputerze |
| `ui/folders.js` | okna wyboru folderów |
| `src/things.js` | szukanie po tym, co widać |
| `src/movie.js` | składanie filmów przez ffmpeg |
| `ui/lib.js` | dobór zdjęć, wspomnienia, układy kolaży |
| `ui/search.js` | rozumienie zapytań: daty i słowa po polsku |
| `ui/filters.js` | filtry w zakładkach |
| `ui/` | interfejs |
| `test/mock-immich.js` | udawany serwer Immich |

`--cpu=wasm32` wybiera bibliotekę obrazów sharp w wersji WebAssembly. Natywna może kłócić się z glib w Electronie na Linuksie.

## Modele

`models/det_10g.onnx` i `models/w600k_r50.onnx` pochodzą z paczki `buffalo_l` projektu InsightFace (https://github.com/deepinsight/insightface/releases/tag/v0.7). Jej autorzy pozwalają używać modeli tylko niekomercyjnie, więc apki z nimi nie wolno sprzedawać. `models/clip-vit-b16-int8.onnx` to CLIP ViT-B/16 od OpenAI (MIT), zmniejszony do 8 bitów, a `places.json` i `places.bin` to lista miast i zabytków policzona tym modelem. `things.json` i `things.bin` to polskie hasła do wyszukiwarki policzone tym samym modelem; progi i część haseł są dostrojone na opisach ze zbioru COCO (CC BY 4.0), a odmiana wyrazów pochodzi ze słownika ortograficznego sjp.pl (Creative Commons i inne). Nazwy miast pochodzą z GeoNames (CC BY 4.0). ffmpeg z `ffmpeg-static` jest na licencji GPL, `libheif-js` (HEIC) na LGPL-3.0, a `@jsquash/jxl` (JPEG XL) na Apache-2.0.
