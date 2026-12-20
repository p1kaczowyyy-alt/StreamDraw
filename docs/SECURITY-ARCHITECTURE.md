# Architektura bezpieczeństwa StreamDraw

## Granica zaufania

Przeglądarka użytkownika jest środowiskiem niezaufanym. Użytkownik może zmienić JavaScript, stan aplikacji, identyfikatory, parametry żądań i wywołać endpoint poza interfejsem. Ukrycie przycisku lub pola nie jest zabezpieczeniem.

## Co może być publiczne

- Kod frontendowy i jego konfiguracja publiczna.
- Publiczne identyfikatory losowań, które nie dają prawa do modyfikacji ani odczytu prywatnych danych.
- Dane czatu i uczestników, które są potrzebne do wyświetlenia aktywnego losowania.

## Co musi pozostać po stronie serwera

- Klucz YouTube Data API.
- Supabase service-role key i inne klucze administracyjne.
- Prywatne tokeny sesji, odzyskiwania i zarządzania losowaniem.
- Decyzja o tym, kto może odczytać, zmienić lub usunąć historię.
- Ostateczna lista uprawnionych uczestników i wynik losowania.
- Generowanie zwycięzcy i egzekwowanie reguły braku powtórzeń.

## Model dostępu

1. Publiczny frontend wysyła żądanie do backendu.
2. Backend waliduje format, rozmiar i znaczenie danych wejściowych.
3. Backend sprawdza uprawnienia na podstawie sekretu sesji lub tokenu o ograniczonym zakresie.
4. Backend wykonuje operację i zwraca tylko dane potrzebne danemu widokowi.
5. Każda operacja modyfikująca jest autoryzowana niezależnie — nie ufamy wcześniejszemu sprawdzeniu w interfejsie.

## Sesje bez kont

Brak logowania nie oznacza braku autoryzacji. Sesja streamera będzie miała losowy, nieprzewidywalny sekret o wysokiej entropii. Sam publiczny identyfikator sesji nie może wystarczyć do zarządzania nią. Sekret nie może być umieszczany w publicznym kodzie ani w zwykłych logach.

## Supabase

- RLS będzie włączone dla tabel dostępnych z klienta.
- Polityki będą domyślnie blokować dostęp i dopuszczać tylko jawnie określone operacje.
- Klucz service-role będzie używany wyłącznie przez backend.
- Nie będziemy polegać wyłącznie na ukryciu tabel lub przycisków w UI.

## YouTube

Żądania do YouTube API wykonuje backend. Klucz API będzie przechowywany jako secret Cloudflare Worker. Backend ograniczy częstotliwość żądań, sprawdzi poprawność identyfikatora transmisji i obsłuży błędy limitów.

## Losowanie

Wynik jest wybierany na backendzie. Animacja koła lub skrzynki jest wyłącznie prezentacją wyniku i nie wpływa na wybór zwycięzcy. Ponowne losowanie i zakaz powtórnych zwycięzców będą egzekwowane po stronie serwera.

## Overlay OBS

Overlay otrzyma osobny token tylko do odczytu, ograniczony do jednego losowania. Token nie będzie pozwalał na zmianę ustawień, odczyt historii innych streamerów ani zarządzanie sesją.

## Przed publikacją

Przed wdrożeniem produkcyjnym wymagane są testy dostępu między sesjami, testy manipulowania żądaniami, kontrola RLS, limity zapytań, weryfikacja CORS i przegląd sekretów w historii Git.


## Stan implementacji sesji (2026-12-20)

Schemat SQL dla sesji anonimowych, transmisji, losowań, wpisów, zwycięzców i tokenów OBS znajduje się w `supabase/migrations/20261220000001_initial_history_schema.sql`. RLS jest włączone, a role przeglądarkowe nie otrzymują uprawnień do tych tabel. Endpointy backendowe do sesji i historii nie są jeszcze wdrożone — sama migracja nie oznacza, że historia działa w panelu.

Przed wdrożeniem należy dodać walidację tokenów na backendzie, limity prób, limity rozmiaru żądań i testy izolacji. Preferowane jest `HttpOnly; Secure; SameSite` cookie na wspólnej domenie aplikacji i API. Nie należy przechowywać sekretu sesji w `localStorage`.
