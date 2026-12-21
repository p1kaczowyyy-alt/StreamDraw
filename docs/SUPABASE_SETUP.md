# Konfiguracja Supabase

StreamDraw korzysta z Supabase wyłącznie po stronie Cloudflare Worker. Przeglądarka nigdy nie może otrzymać klucza `service_role`.

## 1. Utwórz projekt

1. Otwórz [Supabase](https://supabase.com/dashboard) i utwórz projekt `StreamDraw`.
2. Wybierz region europejski.
3. Zachowaj hasło bazy danych w bezpiecznym miejscu.

## 2. Uruchom wszystkie migracje SQL

W Supabase przejdź do **SQL Editor → New query**. Otwórz pliki z katalogu `supabase/migrations` i wykonaj je kolejno, każdy jako osobne zapytanie:

1. `20261220000001_initial_history_schema.sql` — tworzy tabele sesji, transmisji, losowań, uczestników, zwycięzców oraz włącza RLS.
2. `20261221000002_atomic_giveaway_draw.sql` — dodaje atomową funkcję losowania zwycięzcy.
3. `20261221000003_atomic_entry_sync.sql` — dodaje bezpieczną synchronizację uczestników w partiach.
4. `20261221000004_atomic_entry_clear.sql` — dodaje atomowe czyszczenie listy uczestników.
5. `20261221000005_remove_obs_overlay.sql` — usuwa pozostałości starej nakładki OBS.

Nie pomijaj migracji ani nie zmieniaj ich kolejności. Upewnij się, że każde zapytanie zakończyło się bez błędów.

## 3. Skonfiguruj Cloudflare Worker

W Cloudflare otwórz Workera o nazwie **streamdraw** → **Settings → Variables and Secrets**. Dodaj:

- `SUPABASE_URL` — Project URL z Supabase → Project Settings → API.
- `SUPABASE_SERVICE_ROLE_KEY` — klucz service-role z tego samego miejsca. Dodaj go jako **Secret**, nigdy jako zwykłą zmienną.

Dodaj także sekret `YOUTUBE_API_KEY` zgodnie z instrukcją [YouTube Data API](YOUTUBE_API_SETUP.md).

Nie wklejaj kluczy do GitHub, kodu frontendu, plików `VITE_*`, screenshotów ani czatu.

## 4. Ustaw domenę frontendu

W ustawieniu `ALLOWED_ORIGIN` Workera podaj dokładny adres wdrożonej strony, bez końcowego ukośnika, np. `https://twoja-strona.pages.dev`. Wartość `http://localhost:5173` służy wyłącznie do lokalnego developmentu.

Frontend musi mieć ustawioną publiczną zmienną `VITE_API_BASE_URL` z adresem Workera, np. `https://streamdraw.twoje-konto.workers.dev`. Ustaw ją w konfiguracji projektu Cloudflare Pages i wykonaj ponowny build.

Po zmianie sekretów lub zmiennych Workera wykonaj redeploy. Repozytorium ma workflow wdrażający API z GitHub Actions.

## 5. Prywatność i testy

- RLS jest włączone, a role przeglądarkowe nie otrzymują dostępu do tabel.
- Worker wykonuje zapytania do bazy z kluczem service-role.
- Token sesji jest wysyłany w nagłówku Authorization; baza przechowuje wyłącznie jego skrót SHA-256.
- Sesja wygasa po 90 dniach.
- Przed publicznym startem sprawdź izolację dwóch niezależnych sesji i historię po odświeżeniu strony.
- Cloudflare Rate Limiting ogranicza ruch: ogólne API 120/min/IP, YouTube 30/min/IP, tworzenie sesji 5/min/IP.

Po wdrożeniu możesz uruchomić test produkcyjny opisany w [README](../README.md#test-produkcyjny).
