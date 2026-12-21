import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.ts";

const env = {
  ALLOWED_ORIGIN: "https://streamdraw.example",
  SUPABASE_URL: "https://database.example",
  SUPABASE_SERVICE_ROLE_KEY: "service-secret",
};

function drawRequest(token = "a".repeat(64)) {
  return new Request("https://api.example/api/giveaway/draw", {
    method: "POST",
    headers: {
      Origin: env.ALLOWED_ORIGIN,
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ giveawaySessionId: "123e4567-e89b-42d3-a456-426614174000" }),
  });
}

test("draw endpoint rejects requests without a valid session token", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return Response.json([]);
  };

  const response = await worker.fetch(drawRequest("invalid"), env);
  assert.equal(response.status, 401);
  assert.equal((await response.json()).error, "UNAUTHORIZED");
  assert.equal(calls, 0);
});

test("draw endpoint refuses to draw a giveaway owned by another session", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const calls = [];
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    calls.push(url.pathname);
    if (url.pathname.endsWith("/streamer_sessions")) return Response.json([{ id: "owner-session" }]);
    if (url.pathname.endsWith("/giveaway_sessions")) return Response.json([{ id: "giveaway-1", stream_session_id: "stream-1" }]);
    if (url.pathname.endsWith("/stream_sessions")) return Response.json([]);
    throw new Error("Unexpected request: " + url.pathname);
  };

  const response = await worker.fetch(drawRequest(), env);
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, "FORBIDDEN");
  assert.ok(calls.some((path) => path.endsWith("/stream_sessions")));
  assert.equal(calls.some((path) => path.endsWith("/rpc/draw_giveaway_winner")), false);
});

test("draw endpoint returns the winner only after verifying ownership", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const calls = [];
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    calls.push(url.pathname);
    if (url.pathname.endsWith("/streamer_sessions")) return Response.json([{ id: "owner-session" }]);
    if (url.pathname.endsWith("/giveaway_sessions")) return Response.json([{ id: "giveaway-1", stream_session_id: "stream-1" }]);
    if (url.pathname.endsWith("/stream_sessions")) return Response.json([{ id: "stream-1" }]);
    if (url.pathname.endsWith("/rpc/draw_giveaway_winner")) {
      return Response.json([{ winner_id: "123e4567-e89b-42d3-a456-426614174001", display_name: "Uczestnik", draw_order: 1, drawn_at: "2026-12-21T00:00:00Z" }]);
    }
    throw new Error("Unexpected request: " + url.pathname);
  };

  const response = await worker.fetch(drawRequest(), env);
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.winner.display_name, "Uczestnik");
  assert.ok(calls.indexOf("/rest/v1/stream_sessions") < calls.indexOf("/rest/v1/rpc/draw_giveaway_winner"));
});


function clearRequest(token = "a".repeat(64)) {
  return new Request("https://api.example/api/giveaway/entries/clear", {
    method: "POST",
    headers: {
      Origin: env.ALLOWED_ORIGIN,
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ giveawaySessionId: "123e4567-e89b-42d3-a456-426614174000" }),
  });
}

test("clear participants refuses to modify a giveaway after it has been drawn", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let deleteCalls = 0;
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/streamer_sessions")) return Response.json([{ id: "owner-session" }]);
    if (url.pathname.endsWith("/giveaway_sessions")) {
      return Response.json([{ id: "giveaway-1", stream_session_id: "stream-1", status: "drawn" }]);
    }
    if (url.pathname.endsWith("/giveaway_entries")) deleteCalls += 1;
    throw new Error("Unexpected request: " + url.pathname);
  };

  const response = await worker.fetch(clearRequest(), env);
  assert.equal(response.status, 409);
  assert.equal((await response.json()).error, "GIVEAWAY_ALREADY_DRAWN");
  assert.equal(deleteCalls, 0);
});

test("clear participants refuses to delete entries belonging to another session", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let deleteCalls = 0;
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/streamer_sessions")) return Response.json([{ id: "owner-session" }]);
    if (url.pathname.endsWith("/giveaway_sessions")) {
      return Response.json([{ id: "giveaway-1", stream_session_id: "stream-1", status: "open" }]);
    }
    if (url.pathname.endsWith("/stream_sessions")) return Response.json([]);
    if (url.pathname.endsWith("/giveaway_entries")) deleteCalls += 1;
    throw new Error("Unexpected request: " + url.pathname);
  };

  const response = await worker.fetch(clearRequest(), env);
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, "FORBIDDEN");
  assert.equal(deleteCalls, 0);
});

test("clear participants calls the atomic clear RPC only after ownership and open-status checks", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const calls = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    calls.push({ path: url.pathname, method: init?.method ?? "GET" });
    if (url.pathname.endsWith("/streamer_sessions")) return Response.json([{ id: "owner-session" }]);
    if (url.pathname.endsWith("/giveaway_sessions")) {
      return Response.json([{ id: "giveaway-1", stream_session_id: "stream-1", status: "open" }]);
    }
    if (url.pathname.endsWith("/stream_sessions")) return Response.json([{ id: "stream-1" }]);
    if (url.pathname.endsWith("/rpc/clear_giveaway_entries") && init?.method === "POST") {
      return Response.json(3);
    }
    throw new Error("Unexpected request: " + url.pathname);
  };

  const response = await worker.fetch(clearRequest(), env);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { cleared: true });
  assert.deepEqual(calls.at(-1), { path: "/rest/v1/rpc/clear_giveaway_entries", method: "POST" });
});


test("draw endpoint rejects expired or revoked sessions before calling the draw RPC", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let rpcCalls = 0;
  let sessionLookup;
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/streamer_sessions")) {
      sessionLookup = url.searchParams;
      return Response.json([]);
    }
    if (url.pathname.endsWith("/rpc/draw_giveaway_winner")) rpcCalls += 1;
    throw new Error("Unexpected request: " + url.pathname);
  };

  const response = await worker.fetch(drawRequest(), env);
  assert.equal(response.status, 401);
  assert.equal((await response.json()).error, "SESSION_EXPIRED");
  assert.equal(sessionLookup?.get("expires_at")?.startsWith("gt."), true);
  assert.equal(sessionLookup?.get("revoked_at"), "is.null");
  assert.equal(rpcCalls, 0);
});

test("draw endpoint rejects malformed giveaway IDs before database access", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let databaseCalls = 0;
  globalThis.fetch = async () => {
    databaseCalls += 1;
    return Response.json([]);
  };

  const request = new Request("https://api.example/api/giveaway/draw", {
    method: "POST",
    headers: {
      Origin: env.ALLOWED_ORIGIN,
      Authorization: `Bearer ${"a".repeat(64)}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ giveawaySessionId: "not-a-uuid" }),
  });
  const response = await worker.fetch(request, env);
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, "INVALID_REQUEST");
  assert.equal(databaseCalls, 0);
});


test("draw endpoint maps a missing giveaway from the atomic RPC to 404", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/streamer_sessions")) return Response.json([{ id: "owner-session" }]);
    if (url.pathname.endsWith("/giveaway_sessions")) return Response.json([{ id: "giveaway-1", stream_session_id: "stream-1" }]);
    if (url.pathname.endsWith("/stream_sessions")) return Response.json([{ id: "stream-1" }]);
    if (url.pathname.endsWith("/rpc/draw_giveaway_winner")) {
      return Response.json({ message: "GIVEAWAY_NOT_FOUND" }, { status: 400 });
    }
    throw new Error("Unexpected request: " + url.pathname);
  };

  const response = await worker.fetch(drawRequest(), env);
  assert.equal(response.status, 404);
  assert.equal((await response.json()).error, "GIVEAWAY_NOT_FOUND");
});

test("draw endpoint rejects malformed winner data returned by the atomic RPC", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/streamer_sessions")) return Response.json([{ id: "owner-session" }]);
    if (url.pathname.endsWith("/giveaway_sessions")) return Response.json([{ id: "giveaway-1", stream_session_id: "stream-1" }]);
    if (url.pathname.endsWith("/stream_sessions")) return Response.json([{ id: "stream-1" }]);
    if (url.pathname.endsWith("/rpc/draw_giveaway_winner")) {
      return Response.json([{ winner_id: "not-a-uuid", display_name: "Uczestnik", draw_order: 1, drawn_at: "2026-12-21T00:00:00Z" }]);
    }
    throw new Error("Unexpected request: " + url.pathname);
  };

  const response = await worker.fetch(drawRequest(), env);
  assert.equal(response.status, 502);
  assert.equal((await response.json()).error, "DRAW_FAILED");
});

test("draw endpoint maps an empty eligible pool to a conflict without returning a winner", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let rpcCalls = 0;
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/streamer_sessions")) return Response.json([{ id: "owner-session" }]);
    if (url.pathname.endsWith("/giveaway_sessions")) return Response.json([{ id: "giveaway-1", stream_session_id: "stream-1" }]);
    if (url.pathname.endsWith("/stream_sessions")) return Response.json([{ id: "stream-1" }]);
    if (url.pathname.endsWith("/rpc/draw_giveaway_winner")) {
      rpcCalls += 1;
      return Response.json({ message: "NO_ELIGIBLE_ENTRIES" }, { status: 400 });
    }
    throw new Error("Unexpected request: " + url.pathname);
  };

  const response = await worker.fetch(drawRequest(), env);
  assert.equal(response.status, 409);
  assert.equal((await response.json()).error, "NO_ELIGIBLE_ENTRIES");
  assert.equal(rpcCalls, 1);
});

test("draw endpoint does not expose a database winner when the giveaway is not open", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let rpcCalls = 0;
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/streamer_sessions")) return Response.json([{ id: "owner-session" }]);
    if (url.pathname.endsWith("/giveaway_sessions")) return Response.json([{ id: "giveaway-1", stream_session_id: "stream-1" }]);
    if (url.pathname.endsWith("/stream_sessions")) return Response.json([{ id: "stream-1" }]);
    if (url.pathname.endsWith("/rpc/draw_giveaway_winner")) {
      rpcCalls += 1;
      return Response.json({ message: "GIVEAWAY_NOT_OPEN" }, { status: 400 });
    }
    throw new Error("Unexpected request: " + url.pathname);
  };

  const response = await worker.fetch(drawRequest(), env);
  assert.equal(response.status, 409);
  assert.equal((await response.json()).error, "GIVEAWAY_NOT_OPEN");
  assert.equal(rpcCalls, 1);
});



test("participant sync rejects duplicate YouTube channel IDs before database access", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let databaseCalls = 0;
  globalThis.fetch = async () => {
    databaseCalls += 1;
    return Response.json([]);
  };

  const request = new Request("https://api.example/api/giveaway/entries", {
    method: "POST",
    headers: {
      Origin: env.ALLOWED_ORIGIN,
      Authorization: `Bearer ${"a".repeat(64)}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      giveawaySessionId: "123e4567-e89b-42d3-a456-426614174000",
      entries: [
        { channelId: "youtube-channel-1", displayName: "Pierwszy", message: "!join", eligible: true },
        { channelId: "youtube-channel-1", displayName: "Duplikat", message: "!join", eligible: true },
      ],
    }),
  });

  const response = await worker.fetch(request, env);
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, "DUPLICATE_ENTRIES");
  assert.equal(databaseCalls, 0);
});
