# Konfiguracja Supabase

StreamDraw korzysta z Supabase wyłącznie po stronie Cloudflare Worker. Przeglądarka nigdy nie może otrzymać klucza `service_role`.

## 1. Utwórz projekt

1. Otwórz [Supabase](https://supabase.com/dashboard) i utwórz projekt `StreamDraw`.
2. Wybierz region europejski.
3. Zachowaj hasło bazy danych w bezpiecznym miejscu.

## 2. Uruchom obie migracje SQL

W Supabase przejdź do **SQL Editor → New query**. W repozytorium otwórz kolejno:

1. [20261220000001_initial_history_schema.sql](../supabase/migrations/20261220000001_initial_history_schema.sql) — tworzy tabele sesji, transmisji, losowań, uczestników, zwycięzców i tokenów OBS oraz włącza RLS.
2. [20261221000002_atomic_giveaway_draw.sql](../supabase/migrations/20261221000002_atomic_giveaway_draw.sql) — dodaje atomową funkcję losowania po stronie bazy danych.

Dla każdego pliku skopiuj całą zawartość do osobnego zapytania i uruchom je w podanej kolejności. Upewnij się, że oba zapytania zakończyły się bez błędów.

## 3. Skonfiguruj Cloudflare Worker

W Cloudflare otwórz Workera o nazwie **streamdraw** (nie `streamdraw-api`).

W **Settings → Variables and Secrets** dodaj:

- `SUPABASE_URL` — Project URL z Supabase → Project Settings → API.
- `SUPABASE_SERVICE_ROLE_KEY` — klucz service-role z tego samego miejsca. Dodaj go jako **Secret**, nigdy jako zwykłą zmienną.

Nie wklejaj klucza service-role do GitHub, kodu frontendu, screenshotów ani czatu.

## 4. YouTube i domena

Dodaj także sekret `YOUTUBE_API_KEY` zgodnie z instrukcją [YouTube API setup](YOUTUBE_API_SETUP.md).

Ustaw `ALLOWED_ORIGIN` na dokładny adres wdrożonej strony, bez końcowego ukośnika, np. `https://twoja-strona.pages.dev`. Wartość dla lokalnego developmentu to `http://localhost:5173`.

Po zmianie sekretów lub zmiennych wykonaj redeploy Workera. Repozytorium ma workflow wdrażający API z GitHub Actions.

## 5. Co działa po konfiguracji

- `POST /api/session` — tworzy anonimową sesję streamera; zwraca token prywatny.
- `POST /api/stream/connect` — zapisuje połączenie z transmisją.
- `POST /api/giveaway/create` — tworzy losowanie.
- `POST /api/giveaway/entries` — synchronizuje uczestników.
- `POST /api/giveaway/draw` — losuje zwycięzcę atomowo w bazie.
- `GET /api/history` — zwraca historię należącą do bieżącej sesji.
- `POST /api/overlay/create` i `GET /api/overlay` — tworzą i odczytują ograniczony token nakładki OBS.
- `POST /api/overlay/revoke` — unieważnia wszystkie aktywne tokeny OBS dla wskazanego losowania; tylko właściciel może wykonać tę operację.

Token sesji jest przechowywany po stronie przeglądarki i wysyłany do API w nagłówku Authorization. Baza przechowuje wyłącznie jego skrót SHA-256. Sesja wygasa po 90 dniach.

## Bezpieczeństwo przed publicznym uruchomieniem

RLS jest włączone, a role przeglądarkowe nie otrzymują dostępu do tabel. Wszystkie zapytania do bazy wykonuje Worker z kluczem service-role.

**Nie udostępniaj publicznie aplikacji bez limitów żądań i ochrony przed nadużyciami.** CORS nie jest uwierzytelnianiem i nie blokuje klientów spoza przeglądarki. Przed startem trzeba skonfigurować limity dla endpointów sesji i YouTube oraz przetestować izolację danych pomiędzy sesjami.
