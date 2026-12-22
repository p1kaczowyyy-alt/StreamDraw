import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.ts";

const env = { ALLOWED_ORIGIN: "https://streamdraw.example", SUPABASE_URL: "https://database.example", SUPABASE_SERVICE_ROLE_KEY: "service-secret" };
const token = "c".repeat(64);

for (const [name, path, body] of [
  ["create rejects an invalid stream UUID", "/api/giveaway/create", { streamSessionId: "bad", prize: "Prize", keyword: "!join", animation: "wheel", durationSeconds: 8, noRepeat: true }],
  ["entry sync rejects an invalid giveaway UUID", "/api/giveaway/entries", { giveawaySessionId: "bad", entries: [] }],
]) {
  test(name, async (t) => {
    const originalFetch = globalThis.fetch;
    t.after(() => { globalThis.fetch = originalFetch; });
    let calls = 0;
    globalThis.fetch = async () => { calls += 1; return Response.json([]); };
    const response = await worker.fetch(new Request("https://api.example" + path, {
      method: "POST",
      headers: { Origin: env.ALLOWED_ORIGIN, Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }), env);
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error, "INVALID_REQUEST");
    assert.equal(calls, 0);
  });
}

test("giveaway create persists the no-repeat setting after verifying stream ownership", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const calls = [];
  let inserted;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    calls.push({ path: url.pathname, method: init?.method ?? "GET" });
    if (url.pathname.endsWith("/streamer_sessions")) return Response.json([{ id: "owner-session" }]);
    if (url.pathname.endsWith("/stream_sessions")) return Response.json([{ id: "stream-1" }]);
    if (url.pathname.endsWith("/giveaway_sessions") && init?.method === "POST") {
      inserted = JSON.parse(init.body);
      return Response.json([{ id: "giveaway-1" }], { status: 201 });
    }
    throw new Error("Unexpected request: " + url.pathname);
  };

  const response = await worker.fetch(new Request("https://api.example/api/giveaway/create", {
    method: "POST",
    headers: { Origin: env.ALLOWED_ORIGIN, Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify({
      streamSessionId: "123e4567-e89b-42d3-a456-426614174000",
      prize: "  Nagroda  ",
      keyword: "  !start  ",
      animation: "case",
      durationSeconds: 8,
      noRepeat: true,
    }),
  }), env);

  assert.equal(response.status, 201);
  assert.deepEqual(inserted, {
    stream_session_id: "stream-1",
    prize: "Nagroda",
    keyword: "!start",
    animation: "case",
    duration_seconds: 8,
    no_repeat: true,
    status: "open",
  });
  assert.deepEqual(calls.map((call) => call.path), [
    "/rest/v1/streamer_sessions",
    "/rest/v1/stream_sessions",
    "/rest/v1/giveaway_sessions",
  ]);
});

test("giveaway create refuses a stream owned by another session", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let inserts = 0;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/streamer_sessions")) return Response.json([{ id: "owner-session" }]);
    if (url.pathname.endsWith("/stream_sessions")) return Response.json([]);
    if (url.pathname.endsWith("/giveaway_sessions") && init?.method === "POST") inserts += 1;
    throw new Error("Unexpected request: " + url.pathname);
  };

  const response = await worker.fetch(new Request("https://api.example/api/giveaway/create", {
    method: "POST",
    headers: { Origin: env.ALLOWED_ORIGIN, Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify({
      streamSessionId: "123e4567-e89b-42d3-a456-426614174000",
      prize: "Nagroda",
      keyword: "!start",
      animation: "case",
      durationSeconds: 8,
      noRepeat: false,
    }),
  }), env);

  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, "FORBIDDEN");
  assert.equal(inserts, 0);
});


test("giveaway create rejects a whitespace-only prize before database access", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; return Response.json([]); };

  const response = await worker.fetch(new Request("https://api.example/api/giveaway/create", {
    method: "POST",
    headers: { Origin: env.ALLOWED_ORIGIN, Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify({
      streamSessionId: "123e4567-e89b-42d3-a456-426614174000",
      prize: "   ",
      keyword: "!join",
      animation: "case",
      durationSeconds: 8,
      noRepeat: true,
    }),
  }), env);

  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, "INVALID_REQUEST");
  assert.equal(calls, 0);
});
