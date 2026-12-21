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

## Ograniczenia przed publicznym startem

Aktualna implementacja nie ma kompletnego rate limitingu ani monitoringu nadużyć. CORS ogranicza przeglądarkowe źródła, ale nie jest uwierzytelnianiem i może być pominięty przez klienta HTTP. Przed publicznym uruchomieniem należy:
1. skonfigurować limity Cloudflare dla endpointów sesji, YouTube i losowań;
2. sprawdzić limity i zużycie quota YouTube;
3. przetestować izolację danych pomiędzy dwiema niezależnymi sesjami;
4. przetestować wygasanie i unieważnianie tokenów;
5. sprawdzić zachowanie przy błędach Supabase i YouTube;
6. zweryfikować sekrety i historię commitów repozytorium.

## Migracje

Wykonaj w Supabase obie migracje w kolejności:
1. `20261220000001_initial_history_schema.sql`
2. `20261221000002_atomic_giveaway_draw.sql`

Szczegóły konfiguracji: [SUPABASE_SETUP.md](SUPABASE_SETUP.md) i [YOUTUBE_API_SETUP.md](YOUTUBE_API_SETUP.md).
