import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.ts";

const env = {
  ALLOWED_ORIGIN: "https://streamdraw.example",
  SUPABASE_URL: "https://database.example",
  SUPABASE_SERVICE_ROLE_KEY: "service-secret",
};
const token = "b".repeat(64);
const giveawayId = "123e4567-e89b-42d3-a456-426614174000";

function makeRequest(authorization = `Bearer ${token}`) {
  return new Request("https://api.example/api/overlay/revoke", {
    method: "POST",
    headers: {
      Origin: env.ALLOWED_ORIGIN,
      "Content-Type": "application/json",
      ...(authorization ? { Authorization: authorization } : {}),
    },
    body: JSON.stringify({ giveawaySessionId: giveawayId }),
  });
}

test("overlay revoke rejects missing authorization before database access", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; return Response.json([]); };

  const response = await worker.fetch(makeRequest(null), env);
  assert.equal(response.status, 401);
  assert.equal(calls, 0);
});

test("overlay revoke refuses another streamer's giveaway", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let patchCalls = 0;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/streamer_sessions")) return Response.json([{ id: "owner-session" }]);
    if (url.pathname.endsWith("/giveaway_sessions")) return Response.json([{ stream_session_id: "stream-1" }]);
    if (url.pathname.endsWith("/stream_sessions")) return Response.json([]);
    if (init?.method === "PATCH") patchCalls += 1;
    throw new Error("Unexpected request: " + url.href);
  };

  const response = await worker.fetch(makeRequest(), env);
  assert.equal(response.status, 403);
  assert.equal(patchCalls, 0);
});

test("overlay revoke invalidates all active tokens for an owned giveaway", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let patchUrl = "";
  let patchBody;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/streamer_sessions")) return Response.json([{ id: "owner-session" }]);
    if (url.pathname.endsWith("/giveaway_sessions")) return Response.json([{ stream_session_id: "stream-1" }]);
    if (url.pathname.endsWith("/stream_sessions")) return Response.json([{ id: "stream-1" }]);
    if (init?.method === "PATCH") {
      patchUrl = url.href;
      patchBody = JSON.parse(String(init.body));
      return new Response(null, { status: 204 });
    }
    throw new Error("Unexpected request: " + url.href);
  };

  const response = await worker.fetch(makeRequest(), env);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { revoked: true });
  assert.match(patchUrl, /overlay_tokens/);
  assert.match(patchUrl, /revoked_at=is.null/);
  assert.equal(typeof patchBody?.revoked_at, "string");
});


test("overlay create rejects malformed giveaway IDs before database access", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; return Response.json([]); };

  const request = new Request("https://api.example/api/overlay/create", {
    method: "POST",
    headers: {
      Origin: env.ALLOWED_ORIGIN,
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ giveawaySessionId: "zzzzzzzz-zzzz-4zzz-azzz-zzzzzzzzzzzz" }),
  });
  const response = await worker.fetch(request, env);
  assert.equal(response.status, 400);
  assert.equal(calls, 0);
});


test("OBS token endpoints reject non-JSON requests before database access", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; return Response.json([]); };

  for (const endpoint of ["/api/overlay/create", "/api/overlay/revoke"]) {
    const response = await worker.fetch(new Request("https://api.example" + endpoint, {
      method: "POST",
      headers: {
        Origin: env.ALLOWED_ORIGIN,
        Authorization: `Bearer ${token}`,
        "Content-Type": "text/plain",
      },
      body: "not-json",
    }), env);
    assert.equal(response.status, 415);
    assert.equal((await response.json()).error, "UNSUPPORTED_CONTENT_TYPE");
  }
  assert.equal(calls, 0);
});
