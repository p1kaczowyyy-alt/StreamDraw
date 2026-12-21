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

W Cloudflare otwórz Workera **streamdraw** → **Settings → Variables and Secrets**. Dodaj `YOUTUBE_API_KEY` jako **Secret**.

Alternatywnie, z katalogu `workers/api` możesz użyć:

```bash
npx wrangler secret put YOUTUBE_API_KEY
```

Wklej klucz wyłącznie w promptcie Wranglera. Worker używa go po stronie serwera i nie zwraca go przez API.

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
- Oba endpointy wymagają aktywnej sesji StreamDraw w nagłówku `Authorization: Bearer <token>`.
- Czat jest pobierany przez backend. Frontend buduje listę uczestników na podstawie identyfikatorów kanałów, a uczestnicy są synchronizowani z bazą dla danego losowania.

Obsługiwane są typowe adresy YouTube: watch, live, embed, shorts i youtu.be.

Typowe błędy:
- `400 INVALID_YOUTUBE_URL` — nieobsługiwany lub nieprawidłowy link.
- `404 VIDEO_NOT_FOUND` — transmisja nie istnieje lub nie jest dostępna.
- `422 LIVE_CHAT_UNAVAILABLE` — brak aktywnego czatu.
- `401 UNAUTHORIZED` — brak aktywnej sesji StreamDraw.
- `503 SERVER_NOT_CONFIGURED` — brak sekretu API na Workerze.
- `502 YOUTUBE_API_UNAVAILABLE` — YouTube odrzuciło żądanie lub wystąpił problem po stronie API.

## Limity i testy

YouTube Data API ma dzienne limity jednostek. Odczyty czatu mogą szybko zużywać przydział, dlatego przed testami na żywo sprawdź zużycie quota w Google Cloud Console.

Endpointy nie mają jeszcze kompletnego limitowania per IP/sesję. Nie otwieraj aplikacji dla nieograniczonego ruchu publicznego przed dodaniem rate limitingu i ochrony przed nadużyciami. CORS nie zastępuje tych zabezpieczeń. Przetestuj działanie na prawdziwej publicznej transmisji, w tym zachowanie po zakończeniu live i po wyczerpaniu quota.
