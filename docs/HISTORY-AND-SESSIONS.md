# Historia i sesje bez konta

## Aktualna implementacja

StreamDraw pozwala streamerowi korzystać z panelu bez zakładania konta. Backend Cloudflare Worker tworzy prywatną sesję i przypisuje do niej transmisje, losowania oraz historię zwycięzców.

Migracje:
- `supabase/migrations/20261220000001_initial_history_schema.sql` — tabele sesji, transmisji, losowań, uczestników i zwycięzców; włącza RLS.
- `supabase/migrations/20261221000002_atomic_giveaway_draw.sql` — atomowa funkcja wyboru zwycięzcy.\n- `supabase/migrations/20261221000003_atomic_entry_sync.sql` — atomowa synchronizacja listy uczestników.\n- `supabase/migrations/20261221000004_atomic_entry_clear.sql` — atomowe czyszczenie listy uczestników.\n- `supabase/migrations/20261221000005_remove_obs_overlay.sql` — usunięcie nieużywanej tabeli nakładki OBS.

## Model dostępu

1. Backend generuje losowy sekret sesji o wysokiej entropii.
2. Do bazy trafia wyłącznie SHA-256 sekretu, nigdy jego jawna wartość.
3. Frontend przechowuje token sesji w localStorage i wysyła go w nagłówku `Authorization: Bearer`.
4. Backend sprawdza sekret, termin ważności i ewentualne unieważnienie przy każdej operacji.
5. Każdy endpoint sprawdza własność transmisji lub losowania po stronie serwera.
6. Token sesji wygasa po 90 dniach.

Nie wolno umieszczać sekretów w URL-ach, logach, analityce, repozytorium ani zmiennych `VITE_*`. Token sesji w localStorage jest dostępny dla JavaScript strony, dlatego ochrona przed XSS pozostaje istotna.

## Co działa

- [x] Tworzenie anonimowej sesji.
- [x] Autoryzacja żądań tokenem sesji.
- [x] Zapisywanie połączeń z transmisjami.
- [x] Tworzenie losowań i synchronizacja uczestników.
- [x] Atomowe losowanie po stronie bazy danych.
- [x] Opcja niewylosowywania tej samej osoby ponownie.
- [x] Blokada listy uczestników po pierwszym losowaniu.
- [x] Widok historii transmisji, losowań i zwycięzców.\n- [x] Odzyskiwanie sesji za pomocą prywatnego klucza.\n- [x] Przywracanie uczestników, ustawień i zwycięzców aktywnego losowania.

## Konfiguracja bazy

W Supabase SQL Editor wykonaj wszystkie pięć migracji w kolejności nazw plików. Szczegóły znajdują się w [SUPABASE_SETUP.md](SUPABASE_SETUP.md).

Klucz `SUPABASE_SERVICE_ROLE_KEY` dodaj wyłącznie jako sekret Cloudflare Worker. Nie umieszczaj go w repozytorium, frontendzie ani w rozmowie.

## Pozostałe wymagania przed publicznym startem

- [ ] Testy integracyjne na prawdziwym YouTube Live.
- [ ] Test izolacji danych pomiędzy niezależnymi sesjami.
- [x] Rate limiting i ochrona przed nadużyciami.
- [ ] Monitoring błędów i zużycia YouTube API.
- [ ] Ocena przechowywania tokenu sesji oraz polityki XSS/CSP.
