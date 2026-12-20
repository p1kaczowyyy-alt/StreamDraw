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

## Status

- [x] Fundament frontendu i panel demonstracyjny.
- [x] Backendowy endpoint do weryfikacji linku i aktywnego czatu YouTube.
- [x] Formularz panelu korzysta z endpointu weryfikacji.
- [x] Pobieranie i aktualizowanie wiadomości publicznego czatu.
- [x] Schemat bazy dla anonimowych sesji i historii.
- [x] Backendowe tworzenie anonimowej sesji i odczyt historii.
- [ ] Losowanie zwycięzcy po stronie serwera.
- [ ] Overlay OBS.

Po skonfigurowaniu API i wdrożeniu backendu panel może pobierać wiadomości publicznego czatu. W trybie demonstracyjnym nadal widoczne są przykładowe dane. Przed udostępnieniem publicznym konieczne jest dodanie limitowania żądań i testy integracyjne.
