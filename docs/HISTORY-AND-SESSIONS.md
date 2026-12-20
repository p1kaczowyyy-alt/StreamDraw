# Historia i sesje bez konta

## Co jest już przygotowane

Pierwsza migracja `supabase/migrations/20261220000001_initial_history_schema.sql` tworzy tabele dla:
- anonimowych sesji streamera,
- połączeń z transmisjami YouTube,
- konfiguracji losowań,
- uczestników i zwycięzców,
- osobnych tokenów tylko do odczytu dla overlayu OBS.

Tabele mają włączone RLS i nie mają polityk dla klienta. Role `anon` i `authenticated` nie dostają bezpośredniego dostępu. Wszystkie operacje przeprowadza Cloudflare Worker przy użyciu sekretu Supabase service-role. Druga migracja `20261220000002_giveaway_operations.sql` dodaje bezpieczny upsert uczestników i transakcyjne losowanie zwycięzców.

## Model dostępu bez logowania

1. Backend generuje losowy sekret sesji o wysokiej entropii.
2. Do bazy trafia wyłącznie SHA-256 sekretu, nigdy jego jawna wartość.
3. Przeglądarka otrzymuje sekret tylko raz i używa go do autoryzacji żądań.
4. Backend sprawdza sekret, termin ważności i ewentualne unieważnienie przy każdej operacji.
5. Publiczny identyfikator sesji nie daje dostępu do historii ani możliwości edycji.
6. Overlay OBS otrzyma oddzielny token z uprawnieniami tylko do odczytu i tylko dla jednego losowania.

Nie wolno umieszczać sekretów w URL-ach, logach, analityce, repozytorium ani zmiennych `VITE_*`.

## Ważne ograniczenie przeglądarki

Docelowo najlepszym rozwiązaniem będzie ciasteczko `HttpOnly; Secure; SameSite` na wspólnej domenie aplikacji i API. Obecny układ Cloudflare Pages + osobny Worker wymaga najpierw ustalenia domeny i routingu. Nie zapisujemy sekretu w `localStorage`. Jeśli tymczasowo użyjemy `sessionStorage`, będzie on dostępny dla JavaScript na stronie, więc wymaga ochrony przed XSS i nie zapewni odzyskania sesji po zamknięciu karty.

## Konfiguracja bazy

1. Utwórz projekt Supabase.
2. Otwórz SQL Editor w panelu Supabase.
3. Wykonaj kolejno obie migracje z folderu `supabase/migrations` (najpierw `20261220000001`, potem `20261220000002`).
4. Nie wklejaj klucza service-role do repozytorium ani do rozmowy.
5. Później dodamy go w Cloudflare jako sekret Worker `SUPABASE_SERVICE_ROLE_KEY`, razem z `SUPABASE_URL`.

Samo wykonanie migracji nie uruchamia jeszcze historii w aplikacji. Endpointy sesji i zapisu historii będą dodane w kolejnym etapie, a do ich działania potrzebna będzie konfiguracja Supabase.

## Konfiguracja Cloudflare Worker

W ustawieniach Worker `streamdraw-api` dodaj:

- Secret `SUPABASE_URL` — Project URL z Supabase.
- Secret `SUPABASE_SERVICE_ROLE_KEY` — klucz secret/service_role z Supabase. Dodaj go wyłącznie jako sekret Cloudflare, nigdy do Vite, GitHub ani kodu.

Endpoint `POST /api/session` tworzy anonimową sesję i zwraca jednorazowo token sesji. Endpoint `GET /api/history` wymaga nagłówka `Authorization: Bearer <sessionToken>` i zwraca historię wyłącznie tej sesji. Token jest przechowywany po stronie klienta; docelowo warto zastąpić go ciasteczkiem HttpOnly po ustaleniu wspólnej domeny.


- [x] Schemat tabel i indeksów.
- [x] RLS włączone i brak dostępu z przeglądarki.
- [x] Endpoint tworzenia i autoryzacji sesji.
- [x] Zapisywanie połączeń z transmisjami i konfiguracji losowań.
- [x] Zapisywanie uczestników oraz serwerowe, transakcyjne losowanie zwycięzcy.
- [ ] Pełny widok historii w panelu (obecnie działa pobieranie i podsumowanie liczby zapisów).
- [ ] Testy izolacji danych między sesjami i pełny test wdrożeniowy.
