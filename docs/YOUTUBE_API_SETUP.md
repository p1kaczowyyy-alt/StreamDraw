# Konfiguracja YouTube Data API

StreamDraw korzysta z jednego klucza YouTube Data API v3 należącego do projektu. Streamerzy nie muszą tworzyć własnych kluczy ani logować się do Google.

## 1. Utwórz klucz API

1. Otwórz [Google Cloud Console](https://console.cloud.google.com/).
2. Utwórz lub wybierz projekt.
3. Włącz **YouTube Data API v3**.
4. Przejdź do **APIs & Services → Credentials** i utwórz API key.
5. Ogranicz klucz do YouTube Data API v3, jeśli Google Cloud udostępnia taką opcję.

Nie umieszczaj klucza w kodzie frontendu, GitHubie, screenshotach ani publicznych zgłoszeniach.

## 2. Dodaj klucz jako sekret Workera

W Cloudflare otwórz Workera **streamdraw** → **Settings → Variables and Secrets**. Dodaj `YOUTUBE_API_KEY` jako **Secret**. Nie dodawaj go do zmiennych `VITE_*`.

## 3. Ustaw dozwoloną domenę

W ustawieniu `ALLOWED_ORIGIN` Workera podaj dokładny adres strony, bez końcowego ukośnika, np.:

```toml
[vars]
ALLOWED_ORIGIN = "https://twoja-strona.pages.dev"
```

Wartość `http://localhost:5173` służy wyłącznie do lokalnego developmentu. Po zmianie ustawienia wykonaj redeploy Workera.

## 4. Integracja

- `POST /api/youtube/resolve` — przyjmuje adres transmisji YouTube i sprawdza, czy jest aktywna oraz czy ma dostępny live chat.
- `POST /api/youtube/chat` — pobiera wiadomości czatu, używając identyfikatora czatu i tokenu kolejnej strony.
- Oba endpointy wymagają aktywnej sesji StreamDraw w nagłówku Authorization.
- Pobranie czatu sprawdza, czy `liveChatId` należy do transmisji zapisanej w bieżącej sesji.
- Frontend respektuje `pollingIntervalMillis` zwracany przez YouTube i wstrzymuje odpytywanie w nieaktywnej karcie.

Typowe błędy:
- `400 INVALID_YOUTUBE_URL` — nieobsługiwany lub nieprawidłowy link.
- `404 VIDEO_NOT_FOUND` — nie znaleziono filmu o podanym identyfikatorze.
- `422 LIVE_CHAT_UNAVAILABLE` — transmisja nie ma obecnie dostępnego czatu.
- `401 UNAUTHORIZED` — brak aktywnej sesji StreamDraw.
- `403 FORBIDDEN` — wskazany czat nie należy do bieżącej sesji.
- `503 SERVER_NOT_CONFIGURED` — brak sekretu API na Workerze.
- `502 YOUTUBE_API_UNAVAILABLE` lub `502 CHAT_UNAVAILABLE_OR_QUOTA` — problem z kluczem, dostępem albo limitem YouTube.
- `429 YOUTUBE_RATE_LIMITED` — lokalny limit żądań do endpointów YouTube został osiągnięty.

## 5. Limity i testy

Cloudflare Worker stosuje dodatkowe limity per IP:
- wszystkie endpointy API: 120 żądań/minutę;
- endpointy YouTube: dodatkowo 30 żądań/minutę;
- tworzenie sesji: dodatkowo 5 żądań/minutę.

Są to przybliżone limity Cloudflare, a nie gwarantowany globalny limit YouTube. Monitoruj zużycie quota w Google Cloud Console, zwłaszcza podczas długich transmisji. Przed startem wykonaj test na publicznej transmisji: połączenie, wiadomości czatu, zakończenie live, ponowne połączenie i zachowanie po wyczerpaniu quota.
