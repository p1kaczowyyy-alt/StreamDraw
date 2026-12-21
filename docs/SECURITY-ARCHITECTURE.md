# Architektura bezpieczeństwa StreamDraw

## Granica zaufania

Przeglądarka jest środowiskiem niezaufanym. Użytkownik może zmienić JavaScript, stan aplikacji, identyfikatory i parametry żądań. Ukrycie przycisku lub pola nie jest zabezpieczeniem.

## Sekrety i dane

Wyłącznie po stronie Cloudflare Worker pozostają:
- klucz YouTube Data API,
- klucz Supabase service-role,
- weryfikacja tokenów sesji i uprawnień,
- operacje zapisu i odczytu historii,
- ostateczny wybór zwycięzcy.

Supabase ma włączone RLS dla tabel StreamDraw, a role przeglądarkowe nie otrzymują uprawnień do tych tabel. Worker komunikuje się z bazą przez service-role. Klucza service-role nigdy nie wolno umieszczać w frontendzie.

## Sesje anonimowe

Logowanie nie jest wymagane. Po utworzeniu sesji backend zwraca losowy sekret o wysokiej entropii. Baza przechowuje tylko jego skrót SHA-256. Frontend przechowuje token w localStorage i wysyła go w nagłówku Authorization. Sesja wygasa po 90 dniach.

Token sesji daje dostęp do historii i operacji należących do danej sesji. Każdy endpoint sprawdza właściciela zasobu niezależnie. Użytkownik nie może uzyskać dostępu do cudzej transmisji przez samo podanie jej identyfikatora.

## YouTube

Żądania YouTube Data API wykonuje backend. Klucz API jest sekretem Workera. Endpointy resolve i chat wymagają aktywnej sesji StreamDraw, a pobranie czatu sprawdza, czy liveChatId należy do transmisji zapisanej w tej sesji.

YouTube quota jest ograniczona. Częstotliwość odpytywania czatu musi respektować pollingIntervalMillis zwracany przez API.

## Losowanie

Wynik jest wybierany po stronie serwera przez funkcję SQL `draw_giveaway_winner`. Funkcja blokuje rekord losowania na czas operacji i zapisuje zwycięzcę atomowo. Reguła no-repeat jest egzekwowana po stronie bazy. Animacja w przeglądarce jest wyłącznie prezentacją i nie wpływa na wynik.

Lista uczestników może być synchronizowana, gdy losowanie ma status open. Po pierwszym losowaniu lista jest blokowana. Kolejne losowania mogą wybierać następnych zwycięzców zgodnie z ustawieniem no-repeat.

## Overlay OBS

Overlay otrzymuje osobny losowy token tylko do odczytu, przypisany do jednego losowania. W bazie przechowywany jest wyłącznie skrót tokenu. Token nie pozwala na zmianę ustawień, odczyt historii innych streamerów ani zarządzanie sesją. Token wygasa po 180 dniach; właściciel może wcześniej unieważnić wszystkie aktywne linki do danego losowania.

## Ochrona żądań i limity

Worker sprawdza dokładne `Origin` skonfigurowane jako `ALLOWED_ORIGIN` dla wszystkich żądań POST do `/api/*`. Endpointy POST (poza tworzeniem sesji, które nie wysyła payloadu) akceptują wyłącznie media type `application/json`, opcjonalnie z poprawnymi parametrami. Żądania POST są ograniczone do 256 KiB przed parsowaniem.

Cloudflare Rate Limiting jest skonfigurowany w `workers/api/wrangler.toml`:
- ogólny limit API: 120 żądań/minutę/IP;
- endpointy YouTube: dodatkowo 30 żądań/minutę/IP;
- tworzenie sesji: dodatkowo 5 żądań/minutę/IP.

CORS i kontrola Origin pomagają ograniczyć żądania z obcych stron w przeglądarce, ale nie zastępują uwierzytelniania — klient HTTP może sam ustawić nagłówek Origin. Autoryzacja tokenem i sprawdzanie właściciela zasobu pozostają wymagane. Limity są przybliżonymi limitami per-IP, a nie ochroną przed rozproszonym ruchem lub nadużyciami na dużą skalę.

Przed publicznym uruchomieniem należy:
1. ustawić `ALLOWED_ORIGIN` na dokładny, produkcyjny adres frontendu (obecna wartość w pliku konfiguracyjnym to localhost);
2. sprawdzić limity i zużycie quota YouTube;
3. przetestować izolację danych pomiędzy dwiema niezależnymi sesjami;
4. przetestować wygasanie i unieważnianie tokenów;
5. sprawdzić zachowanie przy błędach Supabase i YouTube;
6. zweryfikować sekrety i historię commitów repozytorium.

## Testy regresji i wdrożenie

CI uruchamia testy API, testy eksportu CSV, testy produkcyjnych smoke checks oraz build frontendu. Testy bezpieczeństwa obejmują m.in. kontrolę Origin, typ JSON, limit rozmiaru żądania, limity API, sesje i nagłówki odpowiedzi.

Po wdrożeniu Workera skrypt `pnpm smoke:production` sprawdza publiczny endpoint health, nagłówki bezpieczeństwa, preflight CORS dla skonfigurowanego frontendu i odrzucenie obcego originu. Automatyczny krok po deployu wymaga zmiennych GitHub Actions `STREAMDRAW_API_URL` i `STREAMDRAW_FRONTEND_ORIGIN`. Test jest bezpieczny do wielokrotnego uruchamiania i nie tworzy sesji ani nie wywołuje YouTube.

## Migracje

Wykonaj w Supabase wszystkie migracje w kolejności:
1. `20261220000001_initial_history_schema.sql`
2. `20261221000002_atomic_giveaway_draw.sql`
3. `20261221000003_atomic_entry_sync.sql`
4. `20261221000004_atomic_entry_clear.sql`

Szczegóły konfiguracji: [SUPABASE_SETUP.md](SUPABASE_SETUP.md) i [YOUTUBE_API_SETUP.md](YOUTUBE_API_SETUP.md).
