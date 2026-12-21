import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.ts";

const env = {
  ALLOWED_ORIGIN: "https://streamdraw.example",
  SUPABASE_URL: "https://database.example",
  SUPABASE_SERVICE_ROLE_KEY: "service-secret",
  YOUTUBE_API_KEY: "youtube-secret",
};
const token = "a".repeat(64);

function request(path, { method = "GET", authorization = `Bearer ${token}`, body } = {}) {
  return new Request(`https://api.example${path}`, {
    method,
    headers: {
      Origin: env.ALLOWED_ORIGIN,
      ...(authorization ? { Authorization: authorization } : {}),
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

function mockSessionFetch(t, handler) {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/streamer_sessions")) {
      return Response.json([{ id: "owner-session" }]);
    }
    return handler(url, init);
  };
}

test("history rejects missing authorization before querying Supabase", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; return Response.json([]); };

  const response = await worker.fetch(request("/api/history", { authorization: null }), env);
  assert.equal(response.status, 401);
  assert.equal((await response.json()).error, "UNAUTHORIZED");
  assert.equal(calls, 0);
});

test("history returns only the current session streams and sorts giveaways and winners", async (t) => {
  const streamRows = [{
    id: "stream-1",
    youtube_video_id: "abcdefghijk",
    youtube_live_chat_id: "chat_id_123",
    video_title: "Stream",
    channel_title: "Kanał",
    connected_at: "2026-12-20T10:00:00Z",
    disconnected_at: null,
    giveaway_sessions: [{
      id: "giveaway-1", prize: "Nagroda", keyword: "!win", animation: "wheel",
      duration_seconds: 8, status: "drawn", created_at: "2026-12-20T11:00:00Z",
      completed_at: "2026-12-20T11:01:00Z",
      giveaway_winners: [
        { id: "winner-2", draw_order: 2, drawn_at: "2026-12-20T11:01:02Z", giveaway_entries: { display_name: "Drugi" } },
        { id: "winner-1", draw_order: 1, drawn_at: "2026-12-20T11:01:01Z", giveaway_entries: { display_name: "Pierwszy" } },
      ],
    }, {
      id: "giveaway-older", prize: "Starsza", keyword: "!go", animation: "case",
      duration_seconds: 5, status: "open", created_at: "2026-12-20T09:00:00Z",
      completed_at: null, giveaway_winners: [],
    }],
  }];
  let streamQuery;
  mockSessionFetch(t, async (url) => {
    if (url.pathname.endsWith("/stream_sessions")) {
      streamQuery = url;
      return Response.json(streamRows);
    }
    throw new Error("Unexpected request: " + url.pathname);
  });

  const response = await worker.fetch(request("/api/history"), env);
  assert.equal(response.status, 200);
  assert.equal(streamQuery.searchParams.get("streamer_session_id"), "eq.owner-session");
  assert.equal(streamQuery.searchParams.get("limit"), "100");
  assert.equal(streamQuery.searchParams.get("giveaway_sessions.order"), "created_at.desc");
  assert.equal(streamQuery.searchParams.get("giveaway_sessions.limit"), "50");
  assert.equal(streamQuery.searchParams.get("giveaway_sessions.giveaway_winners.order"), "draw_order.asc");
  assert.equal(streamQuery.searchParams.get("giveaway_sessions.giveaway_winners.limit"), "50");
  const payload = await response.json();
  assert.equal(payload.history.length, 1);
  assert.equal(payload.history[0].youtube_live_chat_id, "chat_id_123");
  assert.equal(payload.history[0].giveaways[0].id, "giveaway-1");
  assert.deepEqual(payload.history[0].giveaways[0].winners.map((winner) => winner.display_name), ["Pierwszy", "Drugi"]);
});

test("YouTube resolve rejects an invalid URL without contacting Google", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const calls = [];
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    calls.push(url.hostname);
    if (url.pathname.endsWith("/streamer_sessions")) return Response.json([{ id: "owner-session" }]);
    throw new Error("Google must not be called for invalid URL");
  };

  const response = await worker.fetch(request("/api/youtube/resolve", {
    method: "POST", body: { url: "https://example.com/not-youtube" },
  }), env);
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, "INVALID_YOUTUBE_URL");
  assert.deepEqual(calls, ["database.example"]);
});

test("YouTube resolve maps API quota or permission errors to a useful server error", async (t) => {
  mockSessionFetch(t, async (url) => {
    if (url.hostname === "www.googleapis.com") return new Response("{}", { status: 403 });
    throw new Error("Unexpected request: " + url.href);
  });

  const response = await worker.fetch(request("/api/youtube/resolve", {
    method: "POST", body: { url: "https://www.youtube.com/watch?v=abcdefghijk" },
  }), env);
  assert.equal(response.status, 502);
  assert.equal((await response.json()).error, "YOUTUBE_API_UNAVAILABLE");
});

test("YouTube chat refuses a chat ID not attached to the caller's stream", async (t) => {
  let googleCalls = 0;
  mockSessionFetch(t, async (url) => {
    if (url.pathname.endsWith("/stream_sessions")) return Response.json([]);
    if (url.hostname === "www.googleapis.com") googleCalls += 1;
    throw new Error("Unexpected request: " + url.href);
  });

  const response = await worker.fetch(request("/api/youtube/chat", {
    method: "POST", body: { liveChatId: "chat_id_123" },
  }), env);
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, "FORBIDDEN");
  assert.equal(googleCalls, 0);
});

test("YouTube chat maps a 403 response to a clear unavailable-or-quota error", async (t) => {
  mockSessionFetch(t, async (url) => {
    if (url.pathname.endsWith("/stream_sessions")) return Response.json([{ id: "stream-1" }]);
    if (url.hostname === "www.googleapis.com") return new Response("{}", { status: 403 });
    throw new Error("Unexpected request: " + url.href);
  });

  const response = await worker.fetch(request("/api/youtube/chat", {
    method: "POST", body: { liveChatId: "chat_id_123" },
  }), env);
  assert.equal(response.status, 502);
  assert.equal((await response.json()).error, "CHAT_UNAVAILABLE_OR_QUOTA");
});


test("history rejects expired or revoked sessions without querying stream history", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let streamQueries = 0;
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/streamer_sessions")) return Response.json([]);
    if (url.pathname.endsWith("/stream_sessions")) streamQueries += 1;
    throw new Error("Unexpected request: " + url.pathname);
  };

  const response = await worker.fetch(request("/api/history"), env);
  assert.equal(response.status, 401);
  assert.equal((await response.json()).error, "SESSION_EXPIRED");
  assert.equal(streamQueries, 0);
});


test("YouTube chat maps ended chats, temporary upstream errors and network failures", async (t) => {
  const cases = [
    { label: "ended chat", upstream: () => new Response("{}", { status: 404 }), status: 410, error: "LIVE_CHAT_ENDED" },
    { label: "temporary upstream error", upstream: () => new Response("{}", { status: 503 }), status: 502, error: "YOUTUBE_ERROR" },
    { label: "network failure", upstream: () => { throw new Error("network unavailable"); }, status: 502, error: "YOUTUBE_UNAVAILABLE" },
  ];

  for (const item of cases) {
    mockSessionFetch(t, async (url) => {
      if (url.pathname.endsWith("/stream_sessions")) return Response.json([{ id: "stream-1" }]);
      if (url.hostname === "www.googleapis.com") return item.upstream();
      throw new Error("Unexpected request: " + url.href);
    });

    const response = await worker.fetch(request("/api/youtube/chat", {
      method: "POST", body: { liveChatId: "chat_id_123" },
    }), env);
    assert.equal(response.status, item.status, item.label);
    assert.equal((await response.json()).error, item.error, item.label);
  }
});

test("YouTube chat rejects invalid page tokens before contacting Google", async (t) => {
  let googleCalls = 0;
  mockSessionFetch(t, async (url) => {
    if (url.pathname.endsWith("/stream_sessions")) return Response.json([{ id: "stream-1" }]);
    if (url.hostname === "www.googleapis.com") googleCalls += 1;
    throw new Error("Unexpected request: " + url.href);
  });

  const response = await worker.fetch(request("/api/youtube/chat", {
    method: "POST", body: { liveChatId: "chat_id_123", pageToken: "bad\n token" },
  }), env);
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, "INVALID_PAGE_TOKEN");
  assert.equal(googleCalls, 0);
});

test("YouTube chat reports malformed successful upstream JSON safely", async (t) => {
  mockSessionFetch(t, async (url) => {
    if (url.pathname.endsWith("/stream_sessions")) return Response.json([{ id: "stream-1" }]);
    if (url.hostname === "www.googleapis.com") return new Response("{", { status: 200 });
    throw new Error("Unexpected request: " + url.href);
  });

  const response = await worker.fetch(request("/api/youtube/chat", {
    method: "POST", body: { liveChatId: "chat_id_123" },
  }), env);
  assert.equal(response.status, 502);
  assert.equal((await response.json()).error, "YOUTUBE_INVALID_RESPONSE");
});


test("YouTube resolve reports a missing video without creating a stream", async (t) => {
  mockSessionFetch(t, async (url) => {
    if (url.hostname === "www.googleapis.com") return Response.json({ items: [] });
    throw new Error("Unexpected request: " + url.href);
  });

  const response = await worker.fetch(request("/api/youtube/resolve", {
    method: "POST", body: { url: "https://www.youtube.com/watch?v=abcdefghijk" },
  }), env);
  assert.equal(response.status, 404);
  assert.equal((await response.json()).error, "VIDEO_NOT_FOUND");
});

test("YouTube resolve refuses a stream without an active live chat", async (t) => {
  mockSessionFetch(t, async (url) => {
    if (url.hostname === "www.googleapis.com") {
      return Response.json({ items: [{ snippet: { title: "Test", channelTitle: "Kanał" }, liveStreamingDetails: {} }] });
    }
    throw new Error("Unexpected request: " + url.href);
  });

  const response = await worker.fetch(request("/api/youtube/resolve", {
    method: "POST", body: { url: "https://www.youtube.com/watch?v=abcdefghijk" },
  }), env);
  assert.equal(response.status, 422);
  assert.equal((await response.json()).error, "LIVE_CHAT_UNAVAILABLE");
});


test("giveaway state restores owned giveaway settings, entries, and winners", async (t) => {
  mockSessionFetch(t, async (url) => {
    if (url.pathname.endsWith("/giveaway_sessions")) return Response.json([{
      id: "giveaway-1", stream_session_id: "stream-1", prize: "Nagroda",
      keyword: "!join", animation: "wheel", duration_seconds: 8, no_repeat: true, status: "drawn",
    }]);
    if (url.pathname.endsWith("/stream_sessions")) return Response.json([{ id: "stream-1" }]);
    if (url.pathname.endsWith("/giveaway_entries")) return Response.json([{
      youtube_author_channel_id: "channel-1", display_name: "Uczestnik",
      last_message: "!join", eligible_at: "2026-12-21T10:00:00Z",
      first_seen_at: "2026-12-21T09:59:00Z",
    }]);
    if (url.pathname.endsWith("/giveaway_winners")) return Response.json([{
      draw_order: 1, drawn_at: "2026-12-21T10:01:00Z",
      giveaway_entries: { display_name: "Uczestnik" },
    }]);
    throw new Error("Unexpected request: " + url.pathname);
  });

  const response = await worker.fetch(request("/api/giveaway/state?giveawaySessionId=11111111-1111-4111-8111-111111111111"), env);
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.giveaway.prize, "Nagroda");
  assert.equal(payload.giveaway.status, "drawn");
  assert.equal(payload.entries[0].channelId, "channel-1");
  assert.equal(payload.entries[0].eligible, true);
  assert.equal(payload.winners[0].displayName, "Uczestnik");
});

test("giveaway state rejects a giveaway owned by another session", async (t) => {
  mockSessionFetch(t, async (url) => {
    if (url.pathname.endsWith("/giveaway_sessions")) return Response.json([{
      id: "giveaway-1", stream_session_id: "stream-foreign", prize: "Nagroda",
      keyword: "!join", animation: "wheel", duration_seconds: 8, no_repeat: true, status: "open",
    }]);
    if (url.pathname.endsWith("/stream_sessions")) return Response.json([]);
    throw new Error("Unexpected request: " + url.pathname);
  });

  const response = await worker.fetch(request("/api/giveaway/state?giveawaySessionId=11111111-1111-4111-8111-111111111111"), env);
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, "FORBIDDEN");
});


test("stream disconnect persists the timestamp for an owned stream", async (t) => {
  const streamId = "11111111-1111-4111-8111-111111111111";
  let patchedBody;
  let patchUrl;
  mockSessionFetch(t, async (url, init) => {
    if (url.pathname.endsWith("/stream_sessions") && init?.method === "PATCH") {
      patchUrl = url;
      patchedBody = JSON.parse(init.body);
      return new Response(null, { status: 204 });
    }
    if (url.pathname.endsWith("/stream_sessions")) return Response.json([{ id: streamId }]);
    throw new Error("Unexpected request: " + url.pathname);
  });

  const response = await worker.fetch(request("/api/stream/disconnect", {
    method: "POST", body: { streamSessionId: streamId },
  }), env);
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.disconnected, true);
  assert.equal(typeof payload.disconnectedAt, "string");
  assert.equal(patchUrl.searchParams.get("id"), "eq." + streamId);
  assert.equal(patchUrl.searchParams.get("streamer_session_id"), "eq.owner-session");
  assert.equal(patchedBody.disconnected_at, payload.disconnectedAt);
});

test("stream disconnect rejects a stream owned by another session", async (t) => {
  let patchCalls = 0;
  mockSessionFetch(t, async (url, init) => {
    if (url.pathname.endsWith("/stream_sessions") && init?.method === "PATCH") patchCalls += 1;
    if (url.pathname.endsWith("/stream_sessions")) return Response.json([]);
    throw new Error("Unexpected request: " + url.pathname);
  });

  const response = await worker.fetch(request("/api/stream/disconnect", {
    method: "POST", body: { streamSessionId: "11111111-1111-4111-8111-111111111111" },
  }), env);
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, "FORBIDDEN");
  assert.equal(patchCalls, 0);
});

test("stream disconnect rejects an invalid session ID before querying Supabase", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; return Response.json([]); };

  const response = await worker.fetch(request("/api/stream/disconnect", {
    method: "POST", body: { streamSessionId: "not-a-uuid" },
  }), env);
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, "INVALID_REQUEST");
  assert.equal(calls, 0);
});


test("giveaway create rejects a whitespace-only keyword before database access", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; return Response.json([]); };

  const response = await worker.fetch(request("/api/giveaway/create", {
    method: "POST",
    body: {
      streamSessionId: "11111111-1111-4111-8111-111111111111",
      prize: " Nagroda ",
      keyword: "   ",
      animation: "wheel",
      durationSeconds: 8,
      noRepeat: true,
    },
  }), env);
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, "INVALID_REQUEST");
  assert.equal(calls, 0);
});


test("history rejects malformed recovery keys before database access", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; return Response.json([]); };

  const response = await worker.fetch(request("/api/history", {
    authorization: "Bearer invalid-key",
  }), env);

  assert.equal(response.status, 401);
  assert.equal((await response.json()).error, "UNAUTHORIZED");
  assert.equal(calls, 0);
});

test("history rejects requests without the configured frontend origin", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; return Response.json([]); };

  const response = await worker.fetch(new Request("https://api.example/api/history", {
    headers: { Origin: "https://attacker.example", Authorization: "Bearer " + token },
  }), env);

  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, "ORIGIN_NOT_ALLOWED");
  assert.equal(calls, 0);
});


test("YouTube chat distinguishes an expired page token from an ended live chat", async (t) => {
  mockSessionFetch(t, async (url) => {
    if (url.pathname.endsWith("/stream_sessions")) return Response.json([{ id: "stream-1" }]);
    if (url.hostname === "www.googleapis.com") {
      return Response.json({
        error: {
          code: 400,
          message: "The page token is invalid.",
          errors: [{ reason: "pageTokenInvalid", message: "The page token is invalid." }],
        },
      }, { status: 400 });
    }
    throw new Error("Unexpected request: " + url.href);
  });

  const response = await worker.fetch(request("/api/youtube/chat", {
    method: "POST", body: { liveChatId: "chat_id_123", pageToken: "expired-token" },
  }), env);
  assert.equal(response.status, 400);
  const payload = await response.json();
  assert.equal(payload.error, "INVALID_PAGE_TOKEN");
  assert.match(payload.message, /token stronicowania/i);
});


test("YouTube chat distinguishes disabled live chats and quota exhaustion from generic 403 errors", async (t) => {
  const cases = [
    {
      label: "disabled live chat",
      upstream: { error: { code: 403, errors: [{ reason: "liveChatDisabled", message: "Live chat is disabled." }] } },
      status: 410,
      error: "LIVE_CHAT_ENDED",
    },
    {
      label: "quota exhausted",
      upstream: { error: { code: 403, errors: [{ reason: "quotaExceeded", message: "Quota exceeded." }] } },
      status: 429,
      error: "YOUTUBE_QUOTA_EXCEEDED",
    },
  ];

  for (const item of cases) {
    mockSessionFetch(t, async (url) => {
      if (url.pathname.endsWith("/stream_sessions")) return Response.json([{ id: "stream-1" }]);
      if (url.hostname === "www.googleapis.com") return Response.json(item.upstream, { status: 403 });
      throw new Error("Unexpected request: " + url.href);
    });

    const response = await worker.fetch(request("/api/youtube/chat", {
      method: "POST", body: { liveChatId: "chat_id_123" },
    }), env);
    assert.equal(response.status, item.status, item.label);
    assert.equal((await response.json()).error, item.error, item.label);
  }
});
