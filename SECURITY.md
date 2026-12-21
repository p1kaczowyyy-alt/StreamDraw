# Polityka bezpieczeństwa

Bezpieczeństwo StreamDraw jest wymaganiem projektowym od pierwszego etapu.

## Zasady

1. Nie umieszczamy sekretów w repozytorium ani w kodzie frontendu.
2. Wszystkie operacje wymagające uprawnień, walidacji lub dostępu do danych wykonuje backend.
3. Frontend nie jest zaufany. Walidacja w przeglądarce służy wygodzie, a backend zawsze powtarza walidację.
4. Dostęp do historii i danych losowań musi być sprawdzany po stronie serwera.
5. Baza danych musi mieć włączone RLS dla tabel dostępnych przez Supabase API.
6. Losowanie zwycięzcy odbywa się po stronie backendu z użyciem kryptograficznie bezpiecznego generatora losowego.
7. Nie logujemy kluczy API, tokenów, sekretów odzyskiwania ani pełnych danych autoryzacyjnych.
8. Każdy publiczny endpoint musi mieć limity, walidację danych wejściowych i kontrolę nadużyć.
9. Eksporty CSV muszą neutralizować wartości zaczynające się od znaków interpretowanych przez arkusze kalkulacyjne jako formuły.

## Sekrety

- Klucze YouTube API: Cloudflare Worker secret, nigdy `VITE_*`.
- Klucze serwisowe Supabase: wyłącznie backend, nigdy przeglądarka.
- Tokeny prywatne: generowane losowo, przechowywane w postaci bezpiecznego skrótu tam, gdzie to możliwe.
- Pliki `.env` i `.dev.vars` nie mogą być commitowane.

## Zgłaszanie problemów

Nie publikuj działających sekretów, danych użytkowników ani szczegółów umożliwiających przejęcie aktywnej sesji w publicznym issue. W przypadku wykrycia problemu najpierw przygotuj prywatne zgłoszenie właścicielowi projektu.
