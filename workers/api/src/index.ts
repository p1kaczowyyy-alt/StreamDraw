import { createSecret, hashSecret, insertRow, selectRows, updateRows } from "./supabase.ts";
import { enforceBodyLimit, extractVideoId, isJsonContentType } from "./validation.ts";

interface RateLimitBinding {
  limit(options: { key: string; delta?: number }): Promise<{ success: boolean }>;
}

interface Env {
  API_RATE_LIMITER?: RateLimitBinding;
  YOUTUBE_RATE_LIMITER?: RateLimitBinding;
  SESSION_RATE_LIMITER?: RateLimitBinding;
  ALLOWED_ORIGIN: string;
  YOUTUBE_API_KEY?: string;
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Cache-Control": "no-store",
};

function json(data: unknown, status: number, origin: string | null, allowedOrigin: string): Response {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    ...SECURITY_HEADERS,
  });

  if (origin && origin === allowedOrigin) {
    headers.set("Access-Control-Allow-Origin", allowedOrigin);
    headers.set("Vary", "Origin");
    headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization");
  }

  return new Response(JSON.stringify(data), { status, headers });
}


async function resolveYouTubeLive(rawUrl: string, apiKey: string): Promise<ResponsePayload> {
  const videoId = extractVideoId(rawUrl);
  if (!videoId) {
    return { status: 400, body: { error: "INVALID_YOUTUBE_URL", message: "Wklej poprawny link do filmu lub transmisji YouTube." } };
  }

  const endpoint = new URL("https://www.googleapis.com/youtube/v3/videos");
  endpoint.searchParams.set("part", "snippet,liveStreamingDetails");
  endpoint.searchParams.set("id", videoId);
  endpoint.searchParams.set("key", apiKey);

  let response: Response;
  try {
    response = await fetch(endpoint.toString(), { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(15000) });
  } catch {
    return { status: 502, body: { error: "YOUTUBE_UNAVAILABLE", message: "Nie udało się połączyć z YouTube. Spróbuj ponownie." } };
  }

  if (response.status === 403) {
    return { status: 502, body: { error: "YOUTUBE_API_UNAVAILABLE", message: "YouTube API odrzuciło zapytanie. Administrator musi sprawdzić klucz API lub limit." } };
  }
  if (!response.ok) {
    return { status: 502, body: { error: "YOUTUBE_ERROR", message: "YouTube chwilowo nie odpowiada poprawnie." } };
  }

  let payload: {
    items?: Array<{
      snippet?: { title?: string; channelTitle?: string; liveBroadcastContent?: string };
      liveStreamingDetails?: { activeLiveChatId?: string };
    }>;
  };
  try {
    payload = await response.json() as typeof payload;
  } catch {
    return { status: 502, body: { error: "YOUTUBE_INVALID_RESPONSE", message: "YouTube zwróciło nieprawidłową odpowiedź. Spróbuj ponownie." } };
  }
  const video = payload.items?.[0];

  if (!video) {
    return { status: 404, body: { error: "VIDEO_NOT_FOUND", message: "Nie znaleziono filmu o podanym identyfikatorze." } };
  }

  const liveChatId = video.liveStreamingDetails?.activeLiveChatId;
  if (!liveChatId) {
    return {
      status: 422,
      body: {
        error: "LIVE_CHAT_UNAVAILABLE",
        message: "Ta transmisja nie ma obecnie dostępnego czatu na żywo. Upewnij się, że stream trwa i czat jest włączony.",
      },
    };
  }

  return {
    status: 200,
    body: {
      videoId,
      title: video.snippet?.title ?? "Transmisja YouTube",
      channelTitle: video.snippet?.channelTitle ?? "Nieznany kanał",
      liveChatId,
      status: "connected",
    },
  };
}

interface ChatMessagePayload {
  id: string;
  authorChannelId: string;
  authorName: string;
  text: string;
  publishedAt: string;
}

async function fetchLiveChatMessages(liveChatId: string, pageToken: string | null, apiKey: string): Promise<{ status: number; body: Record<string, unknown> }> {
  if (!/^[A-Za-z0-9_-]{8,256}$/.test(liveChatId)) {
    return { status: 400, body: { error: "INVALID_CHAT_ID", message: "Nieprawidłowy identyfikator czatu." } };
  }
  if (pageToken && (pageToken.length > 2048 || /[\u0000-\u001F\u007F]/.test(pageToken))) {
    return { status: 400, body: { error: "INVALID_PAGE_TOKEN", message: "Nieprawidłowy token stronicowania." } };
  }

  const endpoint = new URL("https://www.googleapis.com/youtube/v3/liveChat/messages");
  endpoint.searchParams.set("part", "snippet,authorDetails");
  endpoint.searchParams.set("liveChatId", liveChatId);
  endpoint.searchParams.set("maxResults", "200");
  endpoint.searchParams.set("key", apiKey);
  if (pageToken) endpoint.searchParams.set("pageToken", pageToken);

  let response: Response;
  try {
    response = await fetch(endpoint.toString(), { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(15000) });
  } catch {
    return { status: 502, body: { error: "YOUTUBE_UNAVAILABLE", message: "Nie udało się pobrać wiadomości z YouTube." } };
  }

  if (response.status === 403) {
    return { status: 502, body: { error: "CHAT_UNAVAILABLE_OR_QUOTA", message: "YouTube nie pozwoliło odczytać czatu. Czat mógł zostać wyłączony albo osiągnięto limit API." } };
  }
  if (response.status === 404 || response.status === 400) {
    return { status: 410, body: { error: "LIVE_CHAT_ENDED", message: "Czat tej transmisji nie jest już dostępny." } };
  }
  if (!response.ok) {
    return { status: 502, body: { error: "YOUTUBE_ERROR", message: "YouTube chwilowo nie odpowiada poprawnie." } };
  }

  let payload: {
    nextPageToken?: string;
    pollingIntervalMillis?: number;
    items?: Array<{
      id?: string;
      snippet?: {
        publishedAt?: string;
        displayMessage?: string;
        textMessageDetails?: { messageText?: string };
        type?: string;
      };
      authorDetails?: {
        channelId?: string;
        displayName?: string;
        isChatModerator?: boolean;
        isChatOwner?: boolean;
        isChatSponsor?: boolean;
      };
    }>;
  };
  try {
    payload = await response.json() as typeof payload;
  } catch {
    return { status: 502, body: { error: "YOUTUBE_INVALID_RESPONSE", message: "Nie udało się odczytać odpowiedzi czatu YouTube." } };
  }

  const messages: ChatMessagePayload[] = (payload.items ?? [])
    .filter((item) => item.snippet?.type === "textMessageEvent" && item.authorDetails?.channelId && item.id)
    .map((item) => ({
      id: item.id!,
      authorChannelId: item.authorDetails!.channelId!,
      authorName: item.authorDetails!.displayName ?? "Użytkownik YouTube",
      text: item.snippet?.textMessageDetails?.messageText ?? item.snippet?.displayMessage ?? "",
      publishedAt: item.snippet?.publishedAt ?? new Date().toISOString(),
    }));

  return {
    status: 200,
    body: {
      messages,
      nextPageToken: payload.nextPageToken ?? null,
      pollingIntervalMillis: Math.min(Math.max(payload.pollingIntervalMillis ?? 5000, 1000), 30000),
    },
  };
}

async function getActiveStreamerSessionId(request: Request, env: Env): Promise<string | null> {
  const match = /^Bearer ([a-f0-9]{64})$/.exec(request.headers.get("Authorization") ?? "");
  if (!match || !env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return null;
  const sessions = await selectRows<{ id: string }>(env, "streamer_sessions", {
    select: "id", token_hash: `eq.${await hashSecret(match[1])}`,
    expires_at: `gt.${new Date().toISOString()}`, revoked_at: "is.null", limit: "1",
  });
  return sessions[0]?.id ?? null;
}

interface ResponsePayload {
  status: number;
  body: Record<string, string>;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const origin = request.headers.get("Origin");
    const allowedOrigin = env.ALLOWED_ORIGIN;

    if (request.method === "OPTIONS") {
      if (!origin || origin !== allowedOrigin) {
        return new Response(null, { status: 403, headers: SECURITY_HEADERS });
      }

      return new Response(null, {
        status: 204,
        headers: {
          ...SECURITY_HEADERS,
          "Access-Control-Allow-Origin": allowedOrigin,
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, Authorization",
          "Access-Control-Max-Age": "600",
          Vary: "Origin",
        },
      });
    }

    const url = new URL(request.url);

    // All browser-originated API writes must come from the configured app.
    // Read-only OBS overlay requests intentionally remain usable without an
    // Origin header because browser/OBS clients may omit it.
    if (url.pathname.startsWith("/api/") && request.method === "POST" &&
        (!origin || origin !== allowedOrigin)) {
      return json({ error: "ORIGIN_NOT_ALLOWED" }, 403, origin, allowedOrigin);
    }

    if (url.pathname.startsWith("/api/")) {
      const clientIp = request.headers.get("CF-Connecting-IP") ?? "unknown";
      try {
        const apiLimit = await env.API_RATE_LIMITER?.limit({ key: clientIp });
        if (apiLimit && !apiLimit.success) {
          return json({ error: "RATE_LIMITED", message: "Wykonano zbyt wiele żądań. Odczekaj chwilę i spróbuj ponownie." }, 429, origin, allowedOrigin);
        }

        if (url.pathname === "/api/youtube/resolve" || url.pathname === "/api/youtube/chat") {
          const youtubeLimit = await env.YOUTUBE_RATE_LIMITER?.limit({ key: clientIp });
          if (youtubeLimit && !youtubeLimit.success) {
            return json({ error: "YOUTUBE_RATE_LIMITED", message: "Limit zapytań do YouTube został osiągnięty. Spróbuj ponownie za chwilę." }, 429, origin, allowedOrigin);
          }
        }

        if (url.pathname === "/api/session") {
          const sessionLimit = await env.SESSION_RATE_LIMITER?.limit({ key: clientIp });
          if (sessionLimit && !sessionLimit.success) {
            return json({ error: "SESSION_RATE_LIMITED", message: "Utworzono zbyt wiele sesji z tego połączenia. Spróbuj ponownie za minutę." }, 429, origin, allowedOrigin);
          }
        }
      } catch {
        return json({ error: "RATE_LIMIT_UNAVAILABLE", message: "Ochrona API jest chwilowo niedostępna. Spróbuj ponownie." }, 503, origin, allowedOrigin);
      }
    }

    if (request.method === "POST") {
      const boundedRequest = await enforceBodyLimit(request, 256 * 1024);
      if (!boundedRequest) return json({ error: "REQUEST_TOO_LARGE", message: "Żądanie przekracza dozwolony rozmiar 256 KB." }, 413, origin, allowedOrigin);
      request = boundedRequest;
    }

    // Every API POST except session creation carries a JSON payload. Enforce
    // this once at the edge so new endpoints cannot accidentally parse other
    // content types or drift from the existing route-level checks.
    if (url.pathname.startsWith("/api/") && request.method === "POST" &&
        url.pathname !== "/api/session" &&
        !isJsonContentType(request.headers.get("Content-Type"))) {
      return json({ error: "UNSUPPORTED_CONTENT_TYPE", message: "Żądanie musi mieć typ application/json." }, 415, origin, allowedOrigin);
    }

    if (url.pathname === "/health" && request.method === "GET") {
      return json({ status: "ok", service: "streamdraw-api" }, 200, origin, allowedOrigin);
    }

    if (url.pathname === "/api/youtube/chat" && request.method === "POST") {
      if (!origin || origin !== allowedOrigin) {
        return json({ error: "ORIGIN_NOT_ALLOWED" }, 403, origin, allowedOrigin);
      }
      if (!env.YOUTUBE_API_KEY) {
        return json({ error: "SERVER_NOT_CONFIGURED", message: "Administrator nie skonfigurował jeszcze YouTube API." }, 503, origin, allowedOrigin);
      }
      try {
        if (!await getActiveStreamerSessionId(request, env)) return json({ error: "UNAUTHORIZED", message: "Utwórz lub odśwież prywatną sesję." }, 401, origin, allowedOrigin);
      } catch { return json({ error: "SESSION_CHECK_FAILED" }, 502, origin, allowedOrigin); }
      const contentType = request.headers.get("Content-Type") ?? "";
      if (!contentType.toLowerCase().includes("application/json")) {
        return json({ error: "UNSUPPORTED_CONTENT_TYPE" }, 415, origin, allowedOrigin);
      }
      const contentLength = Number(request.headers.get("Content-Length") ?? "0");
      if (contentLength > 8192) return json({ error: "REQUEST_TOO_LARGE" }, 413, origin, allowedOrigin);
      let body: { liveChatId?: unknown; pageToken?: unknown };
      try {
        body = await request.json() as { liveChatId?: unknown; pageToken?: unknown };
      } catch {
        return json({ error: "INVALID_JSON" }, 400, origin, allowedOrigin);
      }
      if (typeof body.liveChatId !== "string" || body.liveChatId.length > 256 ||
          (body.pageToken !== undefined && body.pageToken !== null &&
            (typeof body.pageToken !== "string" || body.pageToken.length > 2048))) {
        return json({ error: "INVALID_REQUEST", message: "Wymagany jest prawidłowy liveChatId oraz opcjonalny pageToken." }, 400, origin, allowedOrigin);
      }
      try {
        const ownerId = await getActiveStreamerSessionId(request, env);
        if (!ownerId) return json({ error: "UNAUTHORIZED" }, 401, origin, allowedOrigin);
        const ownedStreams = await selectRows<{ id: string }>(env, "stream_sessions", {
          select: "id", streamer_session_id: `eq.${ownerId}`,
          youtube_live_chat_id: `eq.${body.liveChatId}`, limit: "1",
        });
        if (!ownedStreams[0]) return json({ error: "FORBIDDEN", message: "Ten czat nie należy do tej sesji." }, 403, origin, allowedOrigin);
      } catch { return json({ error: "SESSION_CHECK_FAILED" }, 502, origin, allowedOrigin); }
      const result = await fetchLiveChatMessages(body.liveChatId, body.pageToken ?? null, env.YOUTUBE_API_KEY);
      return json(result.body, result.status, origin, allowedOrigin);
    }

    if (url.pathname === "/api/youtube/resolve" && request.method === "POST") {
      if (!origin || origin !== allowedOrigin) {
        return json({ error: "ORIGIN_NOT_ALLOWED" }, 403, origin, allowedOrigin);
      }

      if (!env.YOUTUBE_API_KEY) {
        return json({ error: "SERVER_NOT_CONFIGURED", message: "Administrator nie skonfigurował jeszcze YouTube API." }, 503, origin, allowedOrigin);
      }

      try {
        if (!await getActiveStreamerSessionId(request, env)) return json({ error: "UNAUTHORIZED", message: "Utwórz lub odśwież prywatną sesję." }, 401, origin, allowedOrigin);
      } catch { return json({ error: "SESSION_CHECK_FAILED" }, 502, origin, allowedOrigin); }
      const contentType = request.headers.get("Content-Type") ?? "";
      if (!contentType.toLowerCase().includes("application/json")) {
        return json({ error: "UNSUPPORTED_CONTENT_TYPE" }, 415, origin, allowedOrigin);
      }

      const contentLength = Number(request.headers.get("Content-Length") ?? "0");
      if (contentLength > 4096) {
        return json({ error: "REQUEST_TOO_LARGE" }, 413, origin, allowedOrigin);
      }

      let body: { url?: unknown };
      try {
        body = await request.json() as { url?: unknown };
      } catch {
        return json({ error: "INVALID_JSON" }, 400, origin, allowedOrigin);
      }

      if (typeof body.url !== "string" || body.url.length > 2048) {
        return json({ error: "INVALID_REQUEST", message: "Pole url jest wymagane." }, 400, origin, allowedOrigin);
      }

      const result = await resolveYouTubeLive(body.url, env.YOUTUBE_API_KEY);
      return json(result.body, result.status, origin, allowedOrigin);
    }

    if (url.pathname === "/api/session" && request.method === "POST") {
      if (!origin || origin !== allowedOrigin) {
        return json({ error: "ORIGIN_NOT_ALLOWED" }, 403, origin, allowedOrigin);
      }
      if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
        return json({ error: "SERVER_NOT_CONFIGURED", message: "Administrator nie skonfigurował jeszcze historii StreamDraw." }, 503, origin, allowedOrigin);
      }

      try {
        const token = createSecret();
        const expiresAt = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString();
        await insertRow(env, "streamer_sessions", {
          token_hash: await hashSecret(token),
          expires_at: expiresAt,
        });
        return json({ sessionToken: token, expiresAt }, 201, origin, allowedOrigin);
      } catch {
        return json({ error: "SESSION_CREATE_FAILED", message: "Nie udało się utworzyć prywatnej sesji. Spróbuj ponownie." }, 502, origin, allowedOrigin);
      }
    }

    if (url.pathname === "/api/session/revoke" && request.method === "POST") {
      if (!origin || origin !== allowedOrigin) return json({ error: "ORIGIN_NOT_ALLOWED" }, 403, origin, allowedOrigin);
      if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return json({ error: "SERVER_NOT_CONFIGURED" }, 503, origin, allowedOrigin);
      const tokenMatch = /^Bearer ([a-f0-9]{64})$/.exec(request.headers.get("Authorization") ?? "");
      if (!tokenMatch) return json({ error: "UNAUTHORIZED" }, 401, origin, allowedOrigin);
      try {
        const tokenHash = await hashSecret(tokenMatch[1]);
        const sessions = await selectRows<{ id: string }>(env, "streamer_sessions", {
          select: "id", token_hash: `eq.${tokenHash}`,
          expires_at: `gt.${new Date().toISOString()}`, revoked_at: "is.null", limit: "1",
        });
        if (!sessions[0]) return json({ error: "SESSION_EXPIRED" }, 401, origin, allowedOrigin);
        const revokedAt = new Date().toISOString();
        await updateRows(env, "stream_sessions", {
          streamer_session_id: `eq.${sessions[0].id}`, disconnected_at: "is.null",
        }, { disconnected_at: revokedAt });
        await updateRows(env, "streamer_sessions", { id: `eq.${sessions[0].id}` }, { revoked_at: revokedAt });
        return json({ revoked: true }, 200, origin, allowedOrigin);
      } catch {
        return json({ error: "SESSION_REVOKE_FAILED", message: "Nie udało się bezpiecznie zakończyć sesji. Spróbuj ponownie." }, 502, origin, allowedOrigin);
      }
    }

    if (url.pathname === "/api/stream/connect" && request.method === "POST") {
      if (!origin || origin !== allowedOrigin) return json({ error: "ORIGIN_NOT_ALLOWED" }, 403, origin, allowedOrigin);
      if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return json({ error: "SERVER_NOT_CONFIGURED" }, 503, origin, allowedOrigin);
      const tokenMatch = /^Bearer ([a-f0-9]{64})$/.exec(request.headers.get("Authorization") ?? "");
      if (!tokenMatch) return json({ error: "UNAUTHORIZED" }, 401, origin, allowedOrigin);
      let body: { videoId?: unknown; liveChatId?: unknown; title?: unknown; channelTitle?: unknown };
      try { body = await request.json() as typeof body; } catch { return json({ error: "INVALID_JSON" }, 400, origin, allowedOrigin); }
      if (typeof body.videoId !== "string" || !/^[A-Za-z0-9_-]{11}$/.test(body.videoId) ||
          typeof body.liveChatId !== "string" || !/^[A-Za-z0-9_-]{8,256}$/.test(body.liveChatId) ||
          typeof body.title !== "string" || body.title.length > 200 ||
          typeof body.channelTitle !== "string" || body.channelTitle.length > 100) {
        return json({ error: "INVALID_REQUEST", message: "Nieprawidłowe dane transmisji." }, 400, origin, allowedOrigin);
      }
      try {
        const owner = await selectRows<{ id: string }>(env, "streamer_sessions", {
          select: "id", token_hash: `eq.${await hashSecret(tokenMatch[1])}`,
          expires_at: `gt.${new Date().toISOString()}`, revoked_at: "is.null", limit: "1",
        });
        if (!owner[0]) return json({ error: "SESSION_EXPIRED" }, 401, origin, allowedOrigin);
        const stream = await insertRow<{ id: string }>(env, "stream_sessions", {
          streamer_session_id: owner[0].id, youtube_video_id: body.videoId,
          youtube_live_chat_id: body.liveChatId, video_title: body.title,
          channel_title: body.channelTitle,
        });
        return json({ streamSessionId: stream.id }, 201, origin, allowedOrigin);
      } catch {
        return json({ error: "STREAM_SAVE_FAILED", message: "Nie udało się zapisać transmisji." }, 502, origin, allowedOrigin);
      }
    }

    if (url.pathname === "/api/stream/disconnect" && request.method === "POST") {
      if (!origin || origin !== allowedOrigin) return json({ error: "ORIGIN_NOT_ALLOWED" }, 403, origin, allowedOrigin);
      if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return json({ error: "SERVER_NOT_CONFIGURED" }, 503, origin, allowedOrigin);
      const tokenMatch = /^Bearer ([a-f0-9]{64})$/.exec(request.headers.get("Authorization") ?? "");
      if (!tokenMatch) return json({ error: "UNAUTHORIZED" }, 401, origin, allowedOrigin);
      let body: { streamSessionId?: unknown };
      try { body = await request.json() as typeof body; } catch { return json({ error: "INVALID_JSON" }, 400, origin, allowedOrigin); }
      if (typeof body.streamSessionId !== "string" || !UUID_PATTERN.test(body.streamSessionId)) {
        return json({ error: "INVALID_REQUEST", message: "Nieprawidłowa sesja transmisji." }, 400, origin, allowedOrigin);
      }
      try {
        const owners = await selectRows<{ id: string }>(env, "streamer_sessions", {
          select: "id", token_hash: "eq." + await hashSecret(tokenMatch[1]),
          expires_at: "gt." + new Date().toISOString(), revoked_at: "is.null", limit: "1",
        });
        if (!owners[0]) return json({ error: "SESSION_EXPIRED" }, 401, origin, allowedOrigin);
        const streams = await selectRows<{ id: string }>(env, "stream_sessions", {
          select: "id", id: "eq." + body.streamSessionId,
          streamer_session_id: "eq." + owners[0].id, limit: "1",
        });
        if (!streams[0]) return json({ error: "FORBIDDEN", message: "Ta transmisja nie należy do tej sesji." }, 403, origin, allowedOrigin);

        const disconnectedAt = new Date().toISOString();
        const base = env.SUPABASE_URL.endsWith("/") ? env.SUPABASE_URL.slice(0, -1) : env.SUPABASE_URL;
        const response = await fetch(base + "/rest/v1/stream_sessions?id=eq." + encodeURIComponent(body.streamSessionId) + "&streamer_session_id=eq." + encodeURIComponent(owners[0].id), {
          method: "PATCH",
          headers: {
            apikey: env.SUPABASE_SERVICE_ROLE_KEY,
            Authorization: "Bearer " + env.SUPABASE_SERVICE_ROLE_KEY,
            "Content-Type": "application/json",
            Prefer: "return=minimal",
          },
          body: JSON.stringify({ disconnected_at: disconnectedAt }),
        });
        if (!response.ok) return json({ error: "STREAM_DISCONNECT_FAILED", message: "Nie udało się zapisać rozłączenia transmisji." }, 502, origin, allowedOrigin);
        return json({ disconnected: true, disconnectedAt }, 200, origin, allowedOrigin);
      } catch {
        return json({ error: "STREAM_DISCONNECT_FAILED", message: "Nie udało się rozłączyć transmisji." }, 502, origin, allowedOrigin);
      }
    }
    if (url.pathname === "/api/giveaway/create" && request.method === "POST") {
      if (!origin || origin !== allowedOrigin) return json({ error: "ORIGIN_NOT_ALLOWED" }, 403, origin, allowedOrigin);
      if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return json({ error: "SERVER_NOT_CONFIGURED" }, 503, origin, allowedOrigin);
      const tokenMatch = /^Bearer ([a-f0-9]{64})$/.exec(request.headers.get("Authorization") ?? "");
      if (!tokenMatch) return json({ error: "UNAUTHORIZED" }, 401, origin, allowedOrigin);
      let body: { streamSessionId?: unknown; prize?: unknown; keyword?: unknown; animation?: unknown; durationSeconds?: unknown; noRepeat?: unknown };
      try { body = await request.json() as typeof body; } catch { return json({ error: "INVALID_JSON" }, 400, origin, allowedOrigin); }
      if (typeof body.streamSessionId !== "string" || !UUID_PATTERN.test(body.streamSessionId) ||
          typeof body.prize !== "string" || body.prize.length > 80 ||
          typeof body.keyword !== "string" || body.keyword.trim().length < 1 || body.keyword.length > 24 ||
          !["wheel", "case"].includes(String(body.animation)) ||
          ![5, 8, 10, 15].includes(Number(body.durationSeconds)) ||
          typeof body.noRepeat !== "boolean") {
        return json({ error: "INVALID_REQUEST", message: "Sprawdź ustawienia losowania." }, 400, origin, allowedOrigin);
      }
      try {
        const owner = await selectRows<{ id: string }>(env, "streamer_sessions", {
          select: "id", token_hash: `eq.${await hashSecret(tokenMatch[1])}`,
          expires_at: `gt.${new Date().toISOString()}`, revoked_at: "is.null", limit: "1",
        });
        if (!owner[0]) return json({ error: "SESSION_EXPIRED" }, 401, origin, allowedOrigin);
        const streams = await selectRows<{ id: string }>(env, "stream_sessions", {
          select: "id", id: `eq.${body.streamSessionId}`,
          streamer_session_id: `eq.${owner[0].id}`, limit: "1",
        });
        if (!streams[0]) return json({ error: "FORBIDDEN" }, 403, origin, allowedOrigin);
        const giveaway = await insertRow<{ id: string }>(env, "giveaway_sessions", {
          stream_session_id: streams[0].id, prize: body.prize.trim(), keyword: body.keyword.trim(),
          animation: body.animation, duration_seconds: Number(body.durationSeconds),
          no_repeat: body.noRepeat, status: "open",
        });
        return json({ giveawaySessionId: giveaway.id, status: "open" }, 201, origin, allowedOrigin);
      } catch {
        return json({ error: "GIVEAWAY_CREATE_FAILED", message: "Nie udało się utworzyć losowania." }, 502, origin, allowedOrigin);
      }
    }

    if (url.pathname === "/api/giveaway/entries" && request.method === "POST") {
      if (!origin || origin !== allowedOrigin) return json({ error: "ORIGIN_NOT_ALLOWED" }, 403, origin, allowedOrigin);
      if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return json({ error: "SERVER_NOT_CONFIGURED" }, 503, origin, allowedOrigin);
      const tokenMatch = /^Bearer ([a-f0-9]{64})$/.exec(request.headers.get("Authorization") ?? "");
      if (!tokenMatch) return json({ error: "UNAUTHORIZED" }, 401, origin, allowedOrigin);
      let body: { giveawaySessionId?: unknown; entries?: unknown };
      try { body = await request.json() as typeof body; } catch { return json({ error: "INVALID_JSON" }, 400, origin, allowedOrigin); }
      if (typeof body.giveawaySessionId !== "string" || !UUID_PATTERN.test(body.giveawaySessionId) ||
          !Array.isArray(body.entries) || body.entries.length > 200) {
        return json({ error: "INVALID_REQUEST", message: "Nieprawidłowa lista uczestników." }, 400, origin, allowedOrigin);
      }
      const entries = body.entries as Array<{ channelId?: unknown; displayName?: unknown; message?: unknown; eligible?: unknown }>;
      if (entries.some((entry) => !entry || typeof entry !== "object" ||
          typeof entry.channelId !== "string" || entry.channelId.length < 1 || entry.channelId.length > 128 ||
          typeof entry.displayName !== "string" || entry.displayName.length < 1 || entry.displayName.length > 100 ||
          typeof entry.message !== "string" || entry.message.length > 500 || typeof entry.eligible !== "boolean")) {
        return json({ error: "INVALID_ENTRIES" }, 400, origin, allowedOrigin);
      }
      try {
        const owner = await selectRows<{ id: string }>(env, "streamer_sessions", {
          select: "id", token_hash: `eq.${await hashSecret(tokenMatch[1])}`,
          expires_at: `gt.${new Date().toISOString()}`, revoked_at: "is.null", limit: "1",
        });
        if (!owner[0]) return json({ error: "SESSION_EXPIRED" }, 401, origin, allowedOrigin);
        const giveaways = await selectRows<{ id: string; stream_session_id: string; status: string }>(env, "giveaway_sessions", {
          select: "id,stream_session_id,status", id: `eq.${body.giveawaySessionId}`, limit: "1",
        });
        if (!giveaways[0]) return json({ error: "GIVEAWAY_NOT_FOUND" }, 404, origin, allowedOrigin);
        if (giveaways[0].status !== "open") return json({ error: "GIVEAWAY_ALREADY_DRAWN", message: "Lista uczestników jest zablokowana po pierwszym losowaniu." }, 409, origin, allowedOrigin);
        const streams = await selectRows<{ id: string }>(env, "stream_sessions", {
          select: "id", id: `eq.${giveaways[0].stream_session_id}`,
          streamer_session_id: `eq.${owner[0].id}`, limit: "1",
        });
        if (!streams[0]) return json({ error: "FORBIDDEN" }, 403, origin, allowedOrigin);
        if (entries.length) {
          const key = env.SUPABASE_SERVICE_ROLE_KEY;
          const response = await fetch(`${env.SUPABASE_URL.replace(/\/$/, "")}/rest/v1/rpc/upsert_giveaway_entries`, {
            method: "POST",
            headers: {
              apikey: key,
              Authorization: `Bearer ${key}`,
              "Content-Type": "application/json",
              Accept: "application/json",
            },
            body: JSON.stringify({
              p_giveaway_session_id: giveaways[0].id,
              p_entries: entries.map((entry) => ({
                channel_id: entry.channelId,
                display_name: entry.displayName,
                message: entry.message,
                eligible: entry.eligible,
              })),
            }),
          });
          if (!response.ok) {
            const errorPayload = await response.json().catch(() => ({})) as { message?: string; details?: string };
            const detail = `${errorPayload.message ?? ""} ${errorPayload.details ?? ""}`;
            if (detail.includes("GIVEAWAY_NOT_OPEN")) {
              return json({ error: "GIVEAWAY_ALREADY_DRAWN", message: "Lista uczestników jest zablokowana po pierwszym losowaniu." }, 409, origin, allowedOrigin);
            }
            throw new Error("ENTRY_UPSERT_FAILED");
          }
        }
        return json({ saved: entries.length }, 200, origin, allowedOrigin);
      } catch {
        return json({ error: "ENTRIES_SAVE_FAILED", message: "Nie udało się zapisać uczestników." }, 502, origin, allowedOrigin);
      }
    }

    if (url.pathname === "/api/giveaway/entries/clear" && request.method === "POST") {
      if (!origin || origin !== allowedOrigin) return json({ error: "ORIGIN_NOT_ALLOWED" }, 403, origin, allowedOrigin);
      if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return json({ error: "SERVER_NOT_CONFIGURED" }, 503, origin, allowedOrigin);
      const tokenMatch = /^Bearer ([a-f0-9]{64})$/.exec(request.headers.get("Authorization") ?? "");
      if (!tokenMatch) return json({ error: "UNAUTHORIZED" }, 401, origin, allowedOrigin);
      let body: { giveawaySessionId?: unknown };
      try { body = await request.json() as typeof body; } catch { return json({ error: "INVALID_JSON" }, 400, origin, allowedOrigin); }
      if (typeof body.giveawaySessionId !== "string" || !UUID_PATTERN.test(body.giveawaySessionId)) return json({ error: "INVALID_REQUEST" }, 400, origin, allowedOrigin);
      try {
        const owner = await selectRows<{ id: string }>(env, "streamer_sessions", {
          select: "id", token_hash: `eq.${await hashSecret(tokenMatch[1])}`,
          expires_at: `gt.${new Date().toISOString()}`, revoked_at: "is.null", limit: "1",
        });
        if (!owner[0]) return json({ error: "SESSION_EXPIRED" }, 401, origin, allowedOrigin);
        const giveaways = await selectRows<{ id: string; stream_session_id: string; status: string }>(env, "giveaway_sessions", {
          select: "id,stream_session_id,status", id: `eq.${body.giveawaySessionId}`, limit: "1",
        });
        if (!giveaways[0]) return json({ error: "GIVEAWAY_NOT_FOUND" }, 404, origin, allowedOrigin);
        if (giveaways[0].status !== "open") return json({ error: "GIVEAWAY_ALREADY_DRAWN", message: "Nie można usuwać uczestników po wykonaniu losowania." }, 409, origin, allowedOrigin);
        const streams = await selectRows<{ id: string }>(env, "stream_sessions", {
          select: "id", id: `eq.${giveaways[0].stream_session_id}`, streamer_session_id: `eq.${owner[0].id}`, limit: "1",
        });
        if (!streams[0]) return json({ error: "FORBIDDEN" }, 403, origin, allowedOrigin);
        const key = env.SUPABASE_SERVICE_ROLE_KEY;
        const response = await fetch(`${env.SUPABASE_URL.replace(/\/$/, "")}/rest/v1/rpc/clear_giveaway_entries`, {
          method: "POST",
          headers: {
            apikey: key,
            Authorization: `Bearer ${key}`,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({ p_giveaway_session_id: giveaways[0].id }),
        });
        if (!response.ok) {
          const errorPayload = await response.json().catch(() => ({})) as { message?: string; details?: string };
          const detail = `${errorPayload.message ?? ""} ${errorPayload.details ?? ""}`;
          if (detail.includes("GIVEAWAY_NOT_OPEN")) {
            return json({ error: "GIVEAWAY_ALREADY_DRAWN", message: "Nie można usuwać uczestników po wykonaniu losowania." }, 409, origin, allowedOrigin);
          }
          throw new Error("ENTRY_CLEAR_FAILED");
        }
        return json({ cleared: true }, 200, origin, allowedOrigin);
      } catch { return json({ error: "ENTRY_CLEAR_FAILED", message: "Nie udało się wyczyścić uczestników." }, 502, origin, allowedOrigin); }
    }

    if (url.pathname === "/api/giveaway/draw" && request.method === "POST") {
      if (!origin || origin !== allowedOrigin) {
        return json({ error: "ORIGIN_NOT_ALLOWED" }, 403, origin, allowedOrigin);
      }
      if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
        return json({ error: "SERVER_NOT_CONFIGURED", message: "Administrator nie skonfigurował jeszcze historii StreamDraw." }, 503, origin, allowedOrigin);
      }

      const authorization = request.headers.get("Authorization") ?? "";
      const match = /^Bearer ([a-f0-9]{64})$/.exec(authorization);
      if (!match) {
        return json({ error: "UNAUTHORIZED", message: "Brak lub nieprawidłowy token sesji." }, 401, origin, allowedOrigin);
      }

      const contentType = request.headers.get("Content-Type") ?? "";
      if (!contentType.toLowerCase().includes("application/json")) {
        return json({ error: "UNSUPPORTED_CONTENT_TYPE" }, 415, origin, allowedOrigin);
      }

      let body: { giveawaySessionId?: unknown };
      try {
        body = await request.json() as { giveawaySessionId?: unknown };
      } catch {
        return json({ error: "INVALID_JSON" }, 400, origin, allowedOrigin);
      }

      if (typeof body.giveawaySessionId !== "string" ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.giveawaySessionId)) {
        return json({ error: "INVALID_REQUEST", message: "Wymagany jest prawidłowy identyfikator losowania." }, 400, origin, allowedOrigin);
      }

      try {
        const tokenHash = await hashSecret(match[1]);
        const sessions = await selectRows<{ id: string }>(env, "streamer_sessions", {
          select: "id",
          token_hash: `eq.${tokenHash}`,
          expires_at: `gt.${new Date().toISOString()}`,
          revoked_at: "is.null",
          limit: "1",
        });
        if (!sessions[0]) {
          return json({ error: "SESSION_EXPIRED", message: "Sesja wygasła lub została unieważniona." }, 401, origin, allowedOrigin);
        }

        const giveaways = await selectRows<{ id: string; stream_session_id: string }>(env, "giveaway_sessions", {
          select: "id,stream_session_id",
          id: `eq.${body.giveawaySessionId}`,
          limit: "1",
        });
        if (!giveaways[0]) {
          return json({ error: "GIVEAWAY_NOT_FOUND", message: "Nie znaleziono tego losowania." }, 404, origin, allowedOrigin);
        }

        const ownedStreams = await selectRows<{ id: string }>(env, "stream_sessions", {
          select: "id",
          id: `eq.${giveaways[0].stream_session_id}`,
          streamer_session_id: `eq.${sessions[0].id}`,
          limit: "1",
        });
        if (!ownedStreams[0]) {
          return json({ error: "FORBIDDEN", message: "To losowanie nie należy do tej sesji." }, 403, origin, allowedOrigin);
        }

        const { url: supabaseUrl, key } = {
          url: env.SUPABASE_URL.replace(/\/$/, ""),
          key: env.SUPABASE_SERVICE_ROLE_KEY,
        };
        const drawResponse = await fetch(`${supabaseUrl}/rest/v1/rpc/draw_giveaway_winner`, {
          method: "POST",
          headers: {
            apikey: key,
            Authorization: `Bearer ${key}`,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({ p_giveaway_session_id: body.giveawaySessionId }),
        });

        if (!drawResponse.ok) {
          const errorPayload = await drawResponse.json().catch(() => ({})) as { message?: string; details?: string };
          const detail = `${errorPayload.message ?? ""} ${errorPayload.details ?? ""}`;
          if (detail.includes("NO_ELIGIBLE_ENTRIES")) {
            return json({ error: "NO_ELIGIBLE_ENTRIES", message: "Nie ma już dostępnych zakwalifikowanych uczestników." }, 409, origin, allowedOrigin);
          }
          if (detail.includes("GIVEAWAY_NOT_OPEN")) {
            return json({ error: "GIVEAWAY_NOT_OPEN", message: "To losowanie nie jest otwarte." }, 409, origin, allowedOrigin);
          }
          if (detail.includes("GIVEAWAY_NOT_FOUND")) {
            return json({ error: "GIVEAWAY_NOT_FOUND", message: "Nie znaleziono tego losowania." }, 404, origin, allowedOrigin);
          }
          return json({ error: "DRAW_FAILED", message: "Nie udało się bezpiecznie wylosować zwycięzcy." }, 502, origin, allowedOrigin);
        }

        const winners = await drawResponse.json() as Array<{ winner_id: string; display_name: string; draw_order: number; drawn_at: string }>;
        const winner = Array.isArray(winners) ? winners[0] : undefined;
        const validWinner = winner &&
          typeof winner.winner_id === "string" && UUID_PATTERN.test(winner.winner_id) &&
          typeof winner.display_name === "string" && winner.display_name.length > 0 && winner.display_name.length <= 200 &&
          Number.isInteger(winner.draw_order) && winner.draw_order > 0 &&
          typeof winner.drawn_at === "string" && Number.isFinite(Date.parse(winner.drawn_at));
        if (!validWinner) {
          return json({ error: "DRAW_FAILED", message: "Serwer zwrócił nieprawidłowy wynik losowania." }, 502, origin, allowedOrigin);
        }
        return json({ winner }, 200, origin, allowedOrigin);
      } catch {
        return json({ error: "DRAW_FAILED", message: "Wystąpił błąd podczas losowania. Spróbuj ponownie." }, 502, origin, allowedOrigin);
      }
    }


    if (url.pathname === "/api/overlay/create" && request.method === "POST") {
      if (!origin || origin !== allowedOrigin) return json({ error: "ORIGIN_NOT_ALLOWED" }, 403, origin, allowedOrigin);
      if (!(request.headers.get("Content-Type") ?? "").toLowerCase().includes("application/json")) return json({ error: "UNSUPPORTED_CONTENT_TYPE" }, 415, origin, allowedOrigin);
      if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return json({ error: "SERVER_NOT_CONFIGURED" }, 503, origin, allowedOrigin);
      const tokenMatch = /^Bearer ([a-f0-9]{64})$/.exec(request.headers.get("Authorization") ?? "");
      if (!tokenMatch) return json({ error: "UNAUTHORIZED" }, 401, origin, allowedOrigin);
      let body: { giveawaySessionId?: unknown };
      try { body = await request.json() as typeof body; } catch { return json({ error: "INVALID_JSON" }, 400, origin, allowedOrigin); }
      if (typeof body.giveawaySessionId !== "string" || !UUID_PATTERN.test(body.giveawaySessionId)) return json({ error: "INVALID_REQUEST" }, 400, origin, allowedOrigin);
      try {
        const owner = await selectRows<{ id: string }>(env, "streamer_sessions", { select: "id", token_hash: `eq.${await hashSecret(tokenMatch[1])}`, expires_at: `gt.${new Date().toISOString()}`, revoked_at: "is.null", limit: "1" });
        if (!owner[0]) return json({ error: "SESSION_EXPIRED" }, 401, origin, allowedOrigin);
        const giveaways = await selectRows<{ id: string; stream_session_id: string }>(env, "giveaway_sessions", { select: "id,stream_session_id", id: `eq.${body.giveawaySessionId}`, limit: "1" });
        if (!giveaways[0]) return json({ error: "GIVEAWAY_NOT_FOUND" }, 404, origin, allowedOrigin);
        const streams = await selectRows<{ id: string }>(env, "stream_sessions", { select: "id", id: `eq.${giveaways[0].stream_session_id}`, streamer_session_id: `eq.${owner[0].id}`, limit: "1" });
        if (!streams[0]) return json({ error: "FORBIDDEN" }, 403, origin, allowedOrigin);
        const overlayToken = createSecret();
        await insertRow(env, "overlay_tokens", { giveaway_session_id: giveaways[0].id, token_hash: await hashSecret(overlayToken), expires_at: new Date(Date.now() + 180 * 24 * 60 * 60 * 1000).toISOString() });
        return json({ token: overlayToken, expiresInDays: 180 }, 201, origin, allowedOrigin);
      } catch { return json({ error: "OVERLAY_CREATE_FAILED", message: "Nie udało się utworzyć linku OBS." }, 502, origin, allowedOrigin); }
    }

    if (url.pathname === "/api/overlay/revoke" && request.method === "POST") {
      if (!origin || origin !== allowedOrigin) return json({ error: "ORIGIN_NOT_ALLOWED" }, 403, origin, allowedOrigin);
      if (!(request.headers.get("Content-Type") ?? "").toLowerCase().includes("application/json")) return json({ error: "UNSUPPORTED_CONTENT_TYPE" }, 415, origin, allowedOrigin);
      if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return json({ error: "SERVER_NOT_CONFIGURED" }, 503, origin, allowedOrigin);
      const tokenMatch = /^Bearer ([a-f0-9]{64})$/.exec(request.headers.get("Authorization") ?? "");
      if (!tokenMatch) return json({ error: "UNAUTHORIZED" }, 401, origin, allowedOrigin);
      let body: { giveawaySessionId?: unknown };
      try { body = await request.json() as typeof body; } catch { return json({ error: "INVALID_JSON" }, 400, origin, allowedOrigin); }
      if (typeof body.giveawaySessionId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.giveawaySessionId)) {
        return json({ error: "INVALID_REQUEST" }, 400, origin, allowedOrigin);
      }
      try {
        const owners = await selectRows<{ id: string }>(env, "streamer_sessions", {
          select: "id", token_hash: `eq.${await hashSecret(tokenMatch[1])}`,
          expires_at: `gt.${new Date().toISOString()}`, revoked_at: "is.null", limit: "1",
        });
        if (!owners[0]) return json({ error: "SESSION_EXPIRED" }, 401, origin, allowedOrigin);
        const giveaways = await selectRows<{ stream_session_id: string }>(env, "giveaway_sessions", {
          select: "stream_session_id", id: `eq.${body.giveawaySessionId}`, limit: "1",
        });
        if (!giveaways[0]) return json({ error: "GIVEAWAY_NOT_FOUND" }, 404, origin, allowedOrigin);
        const streams = await selectRows<{ id: string }>(env, "stream_sessions", {
          select: "id", id: `eq.${giveaways[0].stream_session_id}`,
          streamer_session_id: `eq.${owners[0].id}`, limit: "1",
        });
        if (!streams[0]) return json({ error: "FORBIDDEN" }, 403, origin, allowedOrigin);
        const base = env.SUPABASE_URL.replace(/\/$/, "");
        const key = env.SUPABASE_SERVICE_ROLE_KEY;
        const revokeResponse = await fetch(`${base}/rest/v1/overlay_tokens?giveaway_session_id=eq.${encodeURIComponent(body.giveawaySessionId)}&revoked_at=is.null`, {
          method: "PATCH",
          headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "return=minimal" },
          body: JSON.stringify({ revoked_at: new Date().toISOString() }),
        });
        if (!revokeResponse.ok) return json({ error: "OVERLAY_REVOKE_FAILED" }, 502, origin, allowedOrigin);
        return json({ revoked: true }, 200, origin, allowedOrigin);
      } catch { return json({ error: "OVERLAY_REVOKE_FAILED" }, 502, origin, allowedOrigin); }
    }

    if (url.pathname === "/api/overlay" && request.method === "GET") {
      const token = url.searchParams.get("token") ?? "";
      if (!/^[a-f0-9]{64}$/.test(token)) return json({ error: "INVALID_OVERLAY_TOKEN" }, 401, origin, allowedOrigin);
      if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return json({ error: "SERVER_NOT_CONFIGURED" }, 503, origin, allowedOrigin);
      try {
        const overlayTokens = await selectRows<{ giveaway_session_id: string }>(env, "overlay_tokens", { select: "giveaway_session_id", token_hash: `eq.${await hashSecret(token)}`, expires_at: `gt.${new Date().toISOString()}`, revoked_at: "is.null", limit: "1" });
        if (!overlayTokens[0]) return json({ error: "OVERLAY_EXPIRED" }, 401, origin, allowedOrigin);
        const giveaways = await selectRows<{ id: string; prize: string; status: string; animation: string }>(env, "giveaway_sessions", { select: "id,prize,status,animation", id: `eq.${overlayTokens[0].giveaway_session_id}`, limit: "1" });
        if (!giveaways[0]) return json({ error: "GIVEAWAY_NOT_FOUND" }, 404, origin, allowedOrigin);
        const winnerRows = await selectRows<{
          draw_order: number;
          giveaway_entries: { display_name: string } | null;
        }>(env, "giveaway_winners", {
          select: "draw_order,giveaway_entries(display_name)",
          giveaway_session_id: `eq.${giveaways[0].id}`,
          order: "draw_order.asc",
          limit: "20",
        });
        const winners = winnerRows.map((winner) => ({
          displayName: winner.giveaway_entries?.display_name ?? "Zwycięzca",
          drawOrder: winner.draw_order,
        }));
        return json({ giveaway: { prize: giveaways[0].prize, status: giveaways[0].status, animation: giveaways[0].animation }, winners }, 200, origin, allowedOrigin);
      } catch { return json({ error: "OVERLAY_READ_FAILED" }, 502, origin, allowedOrigin); }
    }

    if (url.pathname === "/api/giveaway/state" && request.method === "GET") {
      if (!origin || origin !== allowedOrigin) return json({ error: "ORIGIN_NOT_ALLOWED" }, 403, origin, allowedOrigin);
      if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return json({ error: "SERVER_NOT_CONFIGURED" }, 503, origin, allowedOrigin);
      const tokenMatch = /^Bearer ([a-f0-9]{64})$/.exec(request.headers.get("Authorization") ?? "");
      if (!tokenMatch) return json({ error: "UNAUTHORIZED" }, 401, origin, allowedOrigin);
      const giveawayId = url.searchParams.get("giveawaySessionId") ?? "";
      if (!UUID_PATTERN.test(giveawayId)) return json({ error: "INVALID_REQUEST" }, 400, origin, allowedOrigin);
      try {
        const owner = await selectRows<{ id: string }>(env, "streamer_sessions", {
          select: "id", token_hash: `eq.${await hashSecret(tokenMatch[1])}`,
          expires_at: `gt.${new Date().toISOString()}`, revoked_at: "is.null", limit: "1",
        });
        if (!owner[0]) return json({ error: "SESSION_EXPIRED" }, 401, origin, allowedOrigin);
        const giveaways = await selectRows<{
          id: string; stream_session_id: string; prize: string; keyword: string;
          animation: string; duration_seconds: number; no_repeat: boolean; status: string;
        }>(env, "giveaway_sessions", {
          select: "id,stream_session_id,prize,keyword,animation,duration_seconds,no_repeat,status",
          id: `eq.${giveawayId}`, limit: "1",
        });
        if (!giveaways[0]) return json({ error: "GIVEAWAY_NOT_FOUND" }, 404, origin, allowedOrigin);
        const streams = await selectRows<{ id: string }>(env, "stream_sessions", {
          select: "id", id: `eq.${giveaways[0].stream_session_id}`,
          streamer_session_id: `eq.${owner[0].id}`, limit: "1",
        });
        if (!streams[0]) return json({ error: "FORBIDDEN" }, 403, origin, allowedOrigin);
        const [entries, winners] = await Promise.all([
          selectRows<{
            youtube_author_channel_id: string; display_name: string; last_message: string;
            eligible_at: string | null; first_seen_at: string;
          }>(env, "giveaway_entries", {
            select: "youtube_author_channel_id,display_name,last_message,eligible_at,first_seen_at",
            giveaway_session_id: `eq.${giveawayId}`, order: "first_seen_at.asc", limit: "5000",
          }),
          selectRows<{
            draw_order: number; drawn_at: string;
            giveaway_entries: { display_name: string } | null;
          }>(env, "giveaway_winners", {
            select: "draw_order,drawn_at,giveaway_entries(display_name)",
            giveaway_session_id: `eq.${giveawayId}`, order: "draw_order.asc", limit: "100",
          }),
        ]);
        return json({
          giveaway: giveaways[0],
          entries: entries.map((entry) => ({
            channelId: entry.youtube_author_channel_id,
            displayName: entry.display_name,
            message: entry.last_message,
            eligible: entry.eligible_at !== null,
            firstSeenAt: entry.first_seen_at,
          })),
          winners: winners.map((winner) => ({
            displayName: winner.giveaway_entries?.display_name ?? "Usunięty użytkownik",
            drawOrder: winner.draw_order,
            drawnAt: winner.drawn_at,
          })),
        }, 200, origin, allowedOrigin);
      } catch {
        return json({ error: "GIVEAWAY_STATE_READ_FAILED", message: "Nie udało się przywrócić stanu losowania." }, 502, origin, allowedOrigin);
      }
    }

    if (url.pathname === "/api/history" && request.method === "GET") {
      if (!origin || origin !== allowedOrigin) {
        return json({ error: "ORIGIN_NOT_ALLOWED" }, 403, origin, allowedOrigin);
      }
      if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
        return json({ error: "SERVER_NOT_CONFIGURED", message: "Administrator nie skonfigurował jeszcze historii StreamDraw." }, 503, origin, allowedOrigin);
      }

      const authorization = request.headers.get("Authorization") ?? "";
      const match = /^Bearer ([a-f0-9]{64})$/.exec(authorization);
      if (!match) {
        return json({ error: "UNAUTHORIZED", message: "Brak lub nieprawidłowy token sesji." }, 401, origin, allowedOrigin);
      }

      try {
        const tokenHash = await hashSecret(match[1]);
        const sessions = await selectRows<{ id: string }>(env, "streamer_sessions", {
          select: "id",
          token_hash: `eq.${tokenHash}`,
          expires_at: `gt.${new Date().toISOString()}`,
          revoked_at: "is.null",
          limit: "1",
        });
        if (!sessions[0]) {
          return json({ error: "SESSION_EXPIRED", message: "Sesja wygasła lub została unieważniona." }, 401, origin, allowedOrigin);
        }

        const streams = await selectRows<{
          id: string;
          youtube_video_id: string;
          youtube_live_chat_id: string;
          video_title: string;
          channel_title: string;
          connected_at: string;
          disconnected_at: string | null;
          giveaway_sessions: Array<{
            id: string;
            prize: string;
            keyword: string;
            animation: string;
            duration_seconds: number;
            status: string;
            created_at: string;
            completed_at: string | null;
            giveaway_winners: Array<{
              id: string;
              draw_order: number;
              drawn_at: string;
              giveaway_entries: { display_name: string } | null;
            }>;
          }>;
        }>(env, "stream_sessions", {
          select: "id,youtube_video_id,youtube_live_chat_id,video_title,channel_title,connected_at,disconnected_at,giveaway_sessions(id,prize,keyword,animation,duration_seconds,status,created_at,completed_at,giveaway_winners(id,draw_order,drawn_at,giveaway_entries(display_name)))",
          streamer_session_id: `eq.${sessions[0].id}`,
          order: "connected_at.desc",
          limit: "100",
          // Bound nested history too: long-running sessions must not return
          // an unbounded number of giveaways or winners in one response.
          "giveaway_sessions.order": "created_at.desc",
          "giveaway_sessions.limit": "50",
          "giveaway_sessions.giveaway_winners.order": "draw_order.asc",
          "giveaway_sessions.giveaway_winners.limit": "50",
        });
        const history = streams.map((stream) => ({
          id: stream.id,
          youtube_video_id: stream.youtube_video_id,
          youtube_live_chat_id: stream.youtube_live_chat_id,
          video_title: stream.video_title,
          channel_title: stream.channel_title,
          connected_at: stream.connected_at,
          disconnected_at: stream.disconnected_at,
          giveaways: stream.giveaway_sessions
            .sort((a, b) => b.created_at.localeCompare(a.created_at))
            .map((giveaway) => ({
              id: giveaway.id,
              prize: giveaway.prize,
              keyword: giveaway.keyword,
              animation: giveaway.animation,
              duration_seconds: giveaway.duration_seconds,
              status: giveaway.status,
              created_at: giveaway.created_at,
              completed_at: giveaway.completed_at,
              winners: giveaway.giveaway_winners
                .sort((a, b) => a.draw_order - b.draw_order)
                .map((winner) => ({
                  id: winner.id,
                  display_name: winner.giveaway_entries?.display_name ?? "Usunięty użytkownik",
                  draw_order: winner.draw_order,
                  drawn_at: winner.drawn_at,
                })),
            })),
        }));
        return json({ history }, 200, origin, allowedOrigin);
      } catch {
        return json({ error: "HISTORY_READ_FAILED", message: "Nie udało się pobrać historii losowań." }, 502, origin, allowedOrigin);
      }
    }

    return json({ error: "Not found" }, 404, origin, allowedOrigin);
  },
};
