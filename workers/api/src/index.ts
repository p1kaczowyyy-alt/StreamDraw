interface Env {
  ALLOWED_ORIGIN: string;
  YOUTUBE_API_KEY?: string;
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
}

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

function extractVideoId(rawUrl: string): string | null {
  if (rawUrl.length > 2048) return null;

  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") return null;

  const host = url.hostname.toLowerCase();
  const youtubeHosts = new Set(["youtube.com", "www.youtube.com", "m.youtube.com"]);
  let candidate: string | null = null;

  if (host === "youtu.be") {
    candidate = url.pathname.split("/").filter(Boolean)[0] ?? null;
  } else if (youtubeHosts.has(host)) {
    if (url.pathname === "/watch") {
      candidate = url.searchParams.get("v");
    } else {
      const parts = url.pathname.split("/").filter(Boolean);
      if (["live", "embed", "shorts"].includes(parts[0] ?? "")) {
        candidate = parts[1] ?? null;
      }
    }
  }

  return candidate && /^[A-Za-z0-9_-]{11}$/.test(candidate) ? candidate : null;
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
    response = await fetch(endpoint.toString(), { headers: { Accept: "application/json" } });
  } catch {
    return { status: 502, body: { error: "YOUTUBE_UNAVAILABLE", message: "Nie udało się połączyć z YouTube. Spróbuj ponownie." } };
  }

  if (response.status === 403) {
    return { status: 502, body: { error: "YOUTUBE_API_UNAVAILABLE", message: "YouTube API odrzuciło zapytanie. Administrator musi sprawdzić klucz API lub limit." } };
  }
  if (!response.ok) {
    return { status: 502, body: { error: "YOUTUBE_ERROR", message: "YouTube chwilowo nie odpowiada poprawnie." } };
  }

  const payload = await response.json() as {
    items?: Array<{
      snippet?: { title?: string; channelTitle?: string; liveBroadcastContent?: string };
      liveStreamingDetails?: { activeLiveChatId?: string };
    }>;
  };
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
  if (pageToken && (pageToken.length > 2048 || /[\\u0000-\\u001F\\u007F]/.test(pageToken))) {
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
    response = await fetch(endpoint.toString(), { headers: { Accept: "application/json" } });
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

  const payload = await response.json() as {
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


async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function randomSessionToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function supabaseRequest(env: Env, path: string, init: RequestInit = {}): Promise<Response> {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("SUPABASE_NOT_CONFIGURED");
  }
  const base = env.SUPABASE_URL.replace(/\/$/, "");
  const headers = new Headers(init.headers);
  headers.set("apikey", env.SUPABASE_SERVICE_ROLE_KEY);
  headers.set("Authorization", "Bearer " + env.SUPABASE_SERVICE_ROLE_KEY);
  headers.set("Content-Type", "application/json");
  headers.set("Accept", "application/json");
  return fetch(base + "/rest/v1/" + path, { ...init, headers });
}

async function authorizeSession(request: Request, env: Env): Promise<string | null> {
  const authorization = request.headers.get("Authorization") ?? "";
  const match = authorization.match(/^Bearer ([a-f0-9]{64})$/);
  if (!match) return null;
  const tokenHash = await sha256Hex(match[1]);
  const response = await supabaseRequest(
    env,
    "streamer_sessions?select=id,expires_at,revoked_at&token_hash=eq." + tokenHash + "&limit=1",
  );
  if (!response.ok) throw new Error("SUPABASE_REQUEST_FAILED");
  const rows = await response.json() as Array<{ id: string; expires_at: string; revoked_at: string | null }>;
  const session = rows[0];
  if (!session || session.revoked_at || Date.parse(session.expires_at) <= Date.now()) return null;

  await supabaseRequest(env, "streamer_sessions?id=eq." + session.id, {
    method: "PATCH",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ last_seen_at: new Date().toISOString() }),
  });
  return session.id;
}

async function createAnonymousSession(env: Env): Promise<{ token: string; expiresAt: string }> {
  const token = randomSessionToken();
  const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * 90).toISOString();
  const response = await supabaseRequest(env, "streamer_sessions", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ token_hash: await sha256Hex(token), expires_at: expiresAt }),
  });
  if (!response.ok) throw new Error("SUPABASE_INSERT_FAILED");
  return { token, expiresAt };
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


    if (url.pathname === "/api/session" && request.method === "POST") {
      if (!origin || origin !== allowedOrigin) {
        return json({ error: "ORIGIN_NOT_ALLOWED" }, 403, origin, allowedOrigin);
      }
      try {
        const session = await createAnonymousSession(env);
        return json({ sessionToken: session.token, expiresAt: session.expiresAt }, 201, origin, allowedOrigin);
      } catch {
        return json({ error: "SESSION_CREATION_FAILED", message: "Nie udało się utworzyć sesji. Sprawdź konfigurację Supabase." }, 503, origin, allowedOrigin);
      }
    }


    if (url.pathname === "/api/streams" && request.method === "POST") {
      if (!origin || origin !== allowedOrigin) return json({ error: "ORIGIN_NOT_ALLOWED" }, 403, origin, allowedOrigin);
      try {
        const sessionId = await authorizeSession(request, env);
        if (!sessionId) return json({ error: "SESSION_UNAUTHORIZED" }, 401, origin, allowedOrigin);
        const body = await request.json() as {
          videoId?: unknown; liveChatId?: unknown; title?: unknown; channelTitle?: unknown;
        };
        if (
          typeof body.videoId !== "string" || !/^[A-Za-z0-9_-]{11}$/.test(body.videoId) ||
          typeof body.liveChatId !== "string" || !/^[A-Za-z0-9_-]{8,256}$/.test(body.liveChatId) ||
          typeof body.title !== "string" || body.title.length > 300 ||
          typeof body.channelTitle !== "string" || body.channelTitle.length > 150
        ) return json({ error: "INVALID_REQUEST" }, 400, origin, allowedOrigin);

        const response = await supabaseRequest(env, "stream_sessions", {
          method: "POST",
          headers: { Prefer: "return=representation" },
          body: JSON.stringify({
            streamer_session_id: sessionId,
            youtube_video_id: body.videoId,
            youtube_live_chat_id: body.liveChatId,
            video_title: body.title,
            channel_title: body.channelTitle,
          }),
        });
        if (!response.ok) throw new Error("SUPABASE_INSERT_FAILED");
        const rows = await response.json() as Array<{ id: string }>;
        return json({ streamSessionId: rows[0]?.id }, 201, origin, allowedOrigin);
      } catch {
        return json({ error: "STREAM_SAVE_FAILED", message: "Nie udało się zapisać transmisji w historii." }, 503, origin, allowedOrigin);
      }
    }

    if (url.pathname === "/api/giveaways" && request.method === "POST") {
      if (!origin || origin !== allowedOrigin) return json({ error: "ORIGIN_NOT_ALLOWED" }, 403, origin, allowedOrigin);
      try {
        const sessionId = await authorizeSession(request, env);
        if (!sessionId) return json({ error: "SESSION_UNAUTHORIZED" }, 401, origin, allowedOrigin);
        const body = await request.json() as {
          streamSessionId?: unknown; prize?: unknown; keyword?: unknown;
          animation?: unknown; durationSeconds?: unknown; noRepeat?: unknown;
        };
        if (
          typeof body.streamSessionId !== "string" || !/^[0-9a-f-]{36}$/i.test(body.streamSessionId) ||
          typeof body.prize !== "string" || body.prize.length > 80 ||
          typeof body.keyword !== "string" || body.keyword.length < 1 || body.keyword.length > 24 ||
          (body.animation !== "wheel" && body.animation !== "case") ||
          ![5, 8, 10, 15].includes(Number(body.durationSeconds)) ||
          typeof body.noRepeat !== "boolean"
        ) return json({ error: "INVALID_REQUEST" }, 400, origin, allowedOrigin);

        const ownerResponse = await supabaseRequest(
          env,
          "stream_sessions?select=id&id=eq." + body.streamSessionId + "&streamer_session_id=eq." + sessionId + "&limit=1",
        );
        if (!ownerResponse.ok) throw new Error("SUPABASE_QUERY_FAILED");
        const ownedStreams = await ownerResponse.json() as Array<{ id: string }>;
        if (!ownedStreams.length) return json({ error: "STREAM_NOT_FOUND" }, 404, origin, allowedOrigin);

        const response = await supabaseRequest(env, "giveaway_sessions", {
          method: "POST",
          headers: { Prefer: "return=representation" },
          body: JSON.stringify({
            stream_session_id: body.streamSessionId,
            prize: body.prize,
            keyword: body.keyword,
            animation: body.animation,
            duration_seconds: Number(body.durationSeconds),
            no_repeat: body.noRepeat,
            status: "open",
          }),
        });
        if (!response.ok) throw new Error("SUPABASE_INSERT_FAILED");
        const rows = await response.json() as Array<{ id: string }>;
        return json({ giveawaySessionId: rows[0]?.id }, 201, origin, allowedOrigin);
      } catch {
        return json({ error: "GIVEAWAY_SAVE_FAILED", message: "Nie udało się zapisać konfiguracji losowania." }, 503, origin, allowedOrigin);
      }
    }


    if (url.pathname === "/api/giveaways/entries" && request.method === "POST") {
      if (!origin || origin !== allowedOrigin) return json({ error: "ORIGIN_NOT_ALLOWED" }, 403, origin, allowedOrigin);
      try {
        const sessionId = await authorizeSession(request, env);
        if (!sessionId) return json({ error: "SESSION_UNAUTHORIZED" }, 401, origin, allowedOrigin);
        const body = await request.json() as { giveawaySessionId?: unknown; entries?: unknown };
        if (
          typeof body.giveawaySessionId !== "string" ||
          !/^[0-9a-f-]{36}$/i.test(body.giveawaySessionId) ||
          !Array.isArray(body.entries) || body.entries.length > 200
        ) return json({ error: "INVALID_REQUEST" }, 400, origin, allowedOrigin);

        const giveawayResponse = await supabaseRequest(
          env,
          "giveaway_sessions?select=id,stream_session_id&id=eq." + body.giveawaySessionId + "&limit=1",
        );
        if (!giveawayResponse.ok) throw new Error("SUPABASE_QUERY_FAILED");
        const giveaways = await giveawayResponse.json() as Array<{ id: string; stream_session_id: string }>;
        const giveaway = giveaways[0];
        if (!giveaway) return json({ error: "GIVEAWAY_NOT_FOUND" }, 404, origin, allowedOrigin);

        const ownerResponse = await supabaseRequest(
          env,
          "stream_sessions?select=id&id=eq." + giveaway.stream_session_id + "&streamer_session_id=eq." + sessionId + "&limit=1",
        );
        if (!ownerResponse.ok) throw new Error("SUPABASE_QUERY_FAILED");
        const ownedStreams = await ownerResponse.json() as Array<{ id: string }>;
        if (!ownedStreams.length) return json({ error: "GIVEAWAY_NOT_FOUND" }, 404, origin, allowedOrigin);

        const entries = body.entries.filter((item): item is {
          youtubeAuthorChannelId: string; displayName: string; lastMessage: string; eligible: boolean;
        } => {
          if (!item || typeof item !== "object") return false;
          const entry = item as Record<string, unknown>;
          return typeof entry.youtubeAuthorChannelId === "string" &&
            entry.youtubeAuthorChannelId.length >= 3 && entry.youtubeAuthorChannelId.length <= 128 &&
            typeof entry.displayName === "string" && entry.displayName.length >= 1 && entry.displayName.length <= 100 &&
            typeof entry.lastMessage === "string" && entry.lastMessage.length <= 500 &&
            typeof entry.eligible === "boolean";
        }).map((entry) => ({
          youtube_author_channel_id: entry.youtubeAuthorChannelId,
          display_name: entry.displayName,
          last_message: entry.lastMessage,
          eligible: entry.eligible,
        }));
        if (entries.length !== body.entries.length) return json({ error: "INVALID_ENTRIES" }, 400, origin, allowedOrigin);
        const uniqueEntries = Array.from(
          new Map(entries.map((entry) => [entry.youtube_author_channel_id, entry])).values(),
        );

        const response = await supabaseRequest(env, "rpc/upsert_giveaway_entries", {
          method: "POST",
          body: JSON.stringify({ p_giveaway_session_id: body.giveawaySessionId, p_entries: uniqueEntries }),
        });
        if (!response.ok) throw new Error("SUPABASE_UPSERT_FAILED");
        return json({ saved: uniqueEntries.length }, 200, origin, allowedOrigin);
      } catch {
        return json({ error: "ENTRIES_SAVE_FAILED", message: "Nie udało się zapisać uczestników losowania." }, 503, origin, allowedOrigin);
      }
    }

    if (url.pathname === "/api/giveaways/draw" && request.method === "POST") {
      if (!origin || origin !== allowedOrigin) return json({ error: "ORIGIN_NOT_ALLOWED" }, 403, origin, allowedOrigin);
      try {
        const sessionId = await authorizeSession(request, env);
        if (!sessionId) return json({ error: "SESSION_UNAUTHORIZED" }, 401, origin, allowedOrigin);
        const body = await request.json() as { giveawaySessionId?: unknown; count?: unknown };
        const count = body.count === undefined ? 1 : Number(body.count);
        if (
          typeof body.giveawaySessionId !== "string" ||
          !/^[0-9a-f-]{36}$/i.test(body.giveawaySessionId) ||
          !Number.isInteger(count) || count < 1 || count > 10
        ) return json({ error: "INVALID_REQUEST" }, 400, origin, allowedOrigin);

        const giveawayResponse = await supabaseRequest(
          env,
          "giveaway_sessions?select=id,stream_session_id&id=eq." + body.giveawaySessionId + "&limit=1",
        );
        if (!giveawayResponse.ok) throw new Error("SUPABASE_QUERY_FAILED");
        const giveaways = await giveawayResponse.json() as Array<{ id: string; stream_session_id: string }>;
        const giveaway = giveaways[0];
        if (!giveaway) return json({ error: "GIVEAWAY_NOT_FOUND" }, 404, origin, allowedOrigin);

        const ownerResponse = await supabaseRequest(
          env,
          "stream_sessions?select=id&id=eq." + giveaway.stream_session_id + "&streamer_session_id=eq." + sessionId + "&limit=1",
        );
        if (!ownerResponse.ok) throw new Error("SUPABASE_QUERY_FAILED");
        const ownedStreams = await ownerResponse.json() as Array<{ id: string }>;
        if (!ownedStreams.length) return json({ error: "GIVEAWAY_NOT_FOUND" }, 404, origin, allowedOrigin);

        const response = await supabaseRequest(env, "rpc/draw_giveaway_winners", {
          method: "POST",
          body: JSON.stringify({ p_giveaway_session_id: body.giveawaySessionId, p_count: count }),
        });
        if (!response.ok) {
          const detail = await response.text();
          if (detail.includes("No eligible") || detail.includes("already been drawn")) {
            return json({ error: "DRAW_UNAVAILABLE", message: "To losowanie zostało już zakończone albo nie ma dostępnych uczestników." }, 409, origin, allowedOrigin);
          }
          throw new Error("SUPABASE_DRAW_FAILED");
        }
        const winners = await response.json();
        if (!Array.isArray(winners) || winners.length === 0) {
          return json({ error: "NO_ELIGIBLE_ENTRIES", message: "Nie ma zakwalifikowanych uczestników." }, 409, origin, allowedOrigin);
        }
        return json({ winners }, 200, origin, allowedOrigin);
      } catch {
        return json({ error: "DRAW_FAILED", message: "Nie udało się wykonać losowania." }, 503, origin, allowedOrigin);
      }
    }

    if (url.pathname === "/api/history" && request.method === "GET") {
      if (!origin || origin !== allowedOrigin) {
        return json({ error: "ORIGIN_NOT_ALLOWED" }, 403, origin, allowedOrigin);
      }
      try {
        const sessionId = await authorizeSession(request, env);
        if (!sessionId) return json({ error: "SESSION_UNAUTHORIZED" }, 401, origin, allowedOrigin);
        const streamsResponse = await supabaseRequest(
          env,
          "stream_sessions?select=id,youtube_video_id,video_title,channel_title,connected_at,disconnected_at&streamer_session_id=eq." + sessionId + "&order=connected_at.desc&limit=50",
        );
        if (!streamsResponse.ok) throw new Error("SUPABASE_QUERY_FAILED");
        const streams = await streamsResponse.json() as Array<Record<string, unknown>>;
        const streamIds = streams.map((stream) => stream.id).filter((id): id is string => typeof id === "string");
        if (streamIds.length === 0) return json({ streams: [], giveaways: [], winners: [] }, 200, origin, allowedOrigin);

        const ids = streamIds.join(",");
        const giveawaysResponse = await supabaseRequest(
          env,
          "giveaway_sessions?select=id,stream_session_id,prize,keyword,animation,duration_seconds,no_repeat,status,created_at,completed_at&stream_session_id=in.(" + ids + ")&order=created_at.desc&limit=100",
        );
        if (!giveawaysResponse.ok) throw new Error("SUPABASE_QUERY_FAILED");
        const giveaways = await giveawaysResponse.json() as Array<Record<string, unknown>>;
        const giveawayIds = giveaways.map((giveaway) => giveaway.id).filter((id) => typeof id === "string");
        if (giveawayIds.length === 0) return json({ streams, giveaways, winners: [] }, 200, origin, allowedOrigin);

        const winnersResponse = await supabaseRequest(
          env,
          "giveaway_winners?select=id,giveaway_session_id,draw_order,drawn_at,entry:giveaway_entries(display_name,youtube_author_channel_id)&giveaway_session_id=in.(" + giveawayIds.join(",") + ")&order=drawn_at.desc",
        );
        if (!winnersResponse.ok) throw new Error("SUPABASE_QUERY_FAILED");
        const winners = await winnersResponse.json();
        return json({ streams, giveaways, winners }, 200, origin, allowedOrigin);
      } catch {
        return json({ error: "HISTORY_UNAVAILABLE", message: "Nie udało się pobrać historii losowań." }, 503, origin, allowedOrigin);
      }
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
      const contentType = request.headers.get("Content-Type") ?? "";
      if (!contentType.toLowerCase().includes("application/json")) {
        return json({ error: "UNSUPPORTED_CONTENT_TYPE" }, 415, origin, allowedOrigin);
      }
      let body: { liveChatId?: unknown; pageToken?: unknown };
      try {
        body = await request.json() as { liveChatId?: unknown; pageToken?: unknown };
      } catch {
        return json({ error: "INVALID_JSON" }, 400, origin, allowedOrigin);
      }
      if (typeof body.liveChatId !== "string" || (body.pageToken !== undefined && body.pageToken !== null && typeof body.pageToken !== "string")) {
        return json({ error: "INVALID_REQUEST", message: "Wymagany jest liveChatId oraz opcjonalny pageToken." }, 400, origin, allowedOrigin);
      }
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

    return json({ error: "Not found" }, 404, origin, allowedOrigin);
  },
};
