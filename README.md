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

## Zmienne środowiskowe

Frontend może zawierać wyłącznie wartości przeznaczone do publicznego użycia. Każda zmienna z prefiksem `VITE_` trafia do kodu przeglądarki — **nigdy nie umieszczaj tam kluczy API, haseł ani tokenów**.

Sekrety backendu dodamy później bezpośrednio do Cloudflare Workers jako secrets, poza repozytorium Git.

## Status

Projekt jest na etapie fundamentów. Integracja YouTube, baza danych, historia, losowanie i overlay OBS będą dodawane etapami po przygotowaniu i przetestowaniu podstaw.
