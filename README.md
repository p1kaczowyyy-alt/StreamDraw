# StreamDraw

Publiczna aplikacja do prowadzenia darmowych losowań podczas transmisji YouTube Live.

## Założenia projektu

- Użytkownicy korzystają ze strony bez zakładania konta i bez podawania własnych kluczy API.
- Klucze i inne sekrety są przechowywane wyłącznie po stronie backendu.
- Przeglądarka odpowiada za interfejs; backend podejmuje i autoryzuje wszystkie ważne decyzje.
- Losowania są bezpłatne — projekt nie obsługuje płatnych wejściówek, zakładów ani stawek.

## Struktura

- `apps/web` — publiczny frontend React + Vite + TypeScript.
- `workers/api` — backend Cloudflare Workers.
- `packages/shared` — współdzielone typy i schematy.
- `docs` — dokumentacja techniczna i bezpieczeństwa.

## Wymagania

- Node.js 22 LTS
- pnpm 10+

## Uruchomienie

```bash
pnpm install
pnpm dev
```

Frontend działa domyślnie pod adresem `http://localhost:5173`.

## Konfiguracja API

Frontend komunikuje się z backendem przez `VITE_API_BASE_URL`. Jest to publiczny adres API, a nie sekret. Lokalnie możesz ustawić go w pliku `apps/web/.env.local`; w Cloudflare Pages ustaw go jako zmienną środowiskową projektu i wykonaj ponowny build.

Przykład:

```env
VITE_API_BASE_URL=https://twoj-worker.twoje-konto.workers.dev
```

Klucz YouTube API musi być dodany do Cloudflare Worker jako sekret `YOUTUBE_API_KEY`. Nigdy nie umieszczaj go w zmiennych `VITE_*`, w repozytorium ani w kodzie przeglądarki. Szczegóły: [docs/YOUTUBE_API_SETUP.md](docs/YOUTUBE_API_SETUP.md). Architektura historii bez konta: [docs/HISTORY-AND-SESSIONS.md](docs/HISTORY-AND-SESSIONS.md). Konfiguracja bazy: [docs/SUPABASE_SETUP.md](docs/SUPABASE_SETUP.md).

## Funkcje zaimplementowane

- [x] Prywatna sesja streamera bez zakładania konta.
- [x] Weryfikacja linku do trwającej transmisji YouTube i aktywnego czatu.
- [x] Odczyt wiadomości z publicznego czatu YouTube.
- [x] Lista uczestników, wyszukiwanie i filtrowanie.
- [x] Kwalifikacja uczestnika przez dokładne dopasowanie wiadomości do słowa kluczowego.
- [x] Zapisywanie uczestników w Supabase, również partiami dla dużych list.
- [x] Serwerowe, atomowe losowanie zwycięzcy z opcją braku powtórzeń.
- [x] Historia transmisji, losowań i zwycięzców przypisana do prywatnej sesji.
- [x] Przywracanie aktywnej transmisji i stanu losowania po odświeżeniu strony.
- [x] Wyszukiwanie i filtrowanie historii oraz podgląd uczestników i zwycięzców.
- [x] Eksport uczestników i zwycięzców do CSV oraz kopiowanie list zwycięzców.
- [x] Ochrona eksportu CSV przed formułami arkusza pochodzącymi z nazw i wiadomości użytkowników.
- [x] Link do nakładki OBS z losowym tokenem przechowywanym w bazie wyłącznie jako hash.
- [x] Automatyczne odświeżanie danych nakładki OBS.
- [x] Wstrzymywanie odpytywania czatu i nakładki OBS w nieaktywnych kartach przeglądarki, aby ograniczyć zbędne zapytania API.
- [x] Unieważnianie aktywnych linków OBS przez właściciela losowania.
- [x] Animacja losowania z wyborem stylu i czasu trwania.
- [x] Podstawowe zabezpieczenia API: walidacja danych, kontrola sesji i własności transmisji/losowania.

## Przed publicznym uruchomieniem

- Wykonać migracje SQL w Supabase.
- Ustawić sekrety Cloudflare Worker i publiczny adres API frontendu.
- Skonfigurować klucz YouTube Data API v3.
- Przeprowadzić testy integracyjne na prawdziwej transmisji YouTube.
- Limity żądań API są skonfigurowane w Cloudflare Workers; przed szerszym udostępnieniem należy monitorować ich skuteczność i zużycie limitu YouTube Data API.
- Wykonać testy end-to-end na prawdziwej transmisji, w tym ponowne połączenie po odświeżeniu strony, kolejne losowania i unieważnienie nakładki OBS.

Szczegóły konfiguracji znajdują się w katalogu `docs`.

## Test produkcyjny

Po wdrożeniu Workera ustaw adres API i dokładny origin frontendu. Test sprawdza endpoint `/health`, wymagane nagłówki bezpieczeństwa, poprawny preflight CORS dla frontendu oraz odrzucanie obcego originu. Nie tworzy sesji, nie zapisuje danych i nie zużywa quota YouTube.

PowerShell:

```powershell
$env:STREAMDRAW_API_URL = "https://twoj-worker.twoje-konto.workers.dev"
$env:STREAMDRAW_FRONTEND_ORIGIN = "https://twoja-strona.pages.dev"
pnpm smoke:production
```

Aby uruchamiać test automatycznie po każdym wdrożeniu Workera, dodaj w GitHub → **Settings → Secrets and variables → Actions → Variables** dwie zmienne (to adresy publiczne, nie sekrety):

- `STREAMDRAW_API_URL` — bazowy adres wdrożonego Workera.
- `STREAMDRAW_FRONTEND_ORIGIN` — dokładny origin strony, bez ścieżki i końcowego ukośnika.

Jeśli zmienne nie są ustawione, wdrożenie API nadal się wykona, ale krok smoke testu zostanie jawnie oznaczony jako pominięty. Test produkcyjny nie zastępuje testu na prawdziwej transmisji YouTube ani sprawdzenia konfiguracji Supabase.


## Odzyskiwanie prywatnej sesji

W panelu użyj **Kopiuj klucz odzyskiwania**, aby zapisać klucz sesji w bezpiecznym miejscu. Na innym urządzeniu wybierz **Przywróć sesję** i wklej klucz. StreamDraw sprawdzi go na serwerze i załaduje historię losowań. Jeśli ostatnia transmisja nadal jest oznaczona jako aktywna, panel automatycznie odtworzy jej połączenie, uczestników oraz ustawienia i zwycięzców bieżącego losowania. Jeśli transmisja została zakończona albo czat YouTube nie jest już dostępny, trzeba połączyć nową transmisję ręcznie. Klucz traktuj jak hasło — każda osoba, która go posiada, może uzyskać dostęp do tej sesji. Zakończenie sesji bezpowrotnie unieważnia klucz.
