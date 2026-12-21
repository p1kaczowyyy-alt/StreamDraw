import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.ts";

const env = {
  ALLOWED_ORIGIN: "https://streamdraw.example",
  SUPABASE_URL: "https://database.example",
  SUPABASE_SERVICE_ROLE_KEY: "service-secret",
};

test("session creation rejects an untrusted origin before database access", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; return Response.json([]); };

  const response = await worker.fetch(new Request("https://api.example/api/session", {
    method: "POST",
    headers: { Origin: "https://attacker.example" },
  }), env);

  assert.equal(response.status, 403);
  assert.equal(calls, 0);
});

test("session creation stores only a token hash and returns the secret once", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let inserted;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    assert.ok(url.pathname.endsWith("/streamer_sessions"));
    assert.equal(init?.method, "POST");
    inserted = JSON.parse(String(init?.body));
    return Response.json([{ id: "session-1" }], { status: 201 });
  };

  const response = await worker.fetch(new Request("https://api.example/api/session", {
    method: "POST",
    headers: { Origin: env.ALLOWED_ORIGIN },
  }), env);
  const result = await response.json();

  assert.equal(response.status, 201);
  assert.match(result.sessionToken, /^[a-f0-9]{64}$/);
  assert.notEqual(inserted.token_hash, result.sessionToken);
  assert.match(inserted.token_hash, /^[a-f0-9]{64}$/);
  assert.equal(typeof inserted.expires_at, "string");
  assert.equal(result.expiresAt, inserted.expires_at);
});


test("session revocation rejects an untrusted origin before database access", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; return Response.json([]); };
  const response = await worker.fetch(new Request("https://api.example/api/session/revoke", {
    method: "POST",
    headers: { Origin: "https://attacker.example", "Content-Type": "application/json", Authorization: "Bearer " + "a".repeat(64) },
    body: "{}",
  }), env);
  assert.equal(response.status, 403);
  assert.equal(calls, 0);
});

test("session revocation closes active streams and revokes the hashed session", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const calls = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    calls.push({ url, init });
    if (init?.method === "PATCH") return new Response(null, { status: 204 });
    if (url.pathname.endsWith("/streamer_sessions")) return Response.json([{ id: "session-1" }]);
    throw new Error("Unexpected request " + url.pathname);
  };
  const response = await worker.fetch(new Request("https://api.example/api/session/revoke", {
    method: "POST",
    headers: { Origin: env.ALLOWED_ORIGIN, "Content-Type": "application/json", Authorization: "Bearer " + "b".repeat(64) },
    body: "{}",
  }), env);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { revoked: true });
  const patches = calls.filter((call) => call.init?.method === "PATCH");
  assert.equal(patches.length, 2);
  assert.ok(patches.some((call) => call.url.pathname.endsWith("/stream_sessions")));
  assert.ok(patches.some((call) => call.url.pathname.endsWith("/streamer_sessions")));
  const sessionPatch = patches.find((call) => call.url.pathname.endsWith("/streamer_sessions"));
  assert.equal(JSON.parse(String(sessionPatch.init.body)).revoked_at.length > 0, true);
});


test("session revocation rejects malformed recovery keys before database access", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; return Response.json([]); };

  const response = await worker.fetch(new Request("https://api.example/api/session/revoke", {
    method: "POST",
    headers: { Origin: env.ALLOWED_ORIGIN, "Content-Type": "application/json", Authorization: "Bearer not-a-session-key" },
    body: "{}",
  }), env);

  assert.equal(response.status, 401);
  assert.equal((await response.json()).error, "UNAUTHORIZED");
  assert.equal(calls, 0);
});

test("session revocation refuses expired or already revoked keys without changing records", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let patches = 0;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (init?.method === "PATCH") patches += 1;
    if (url.pathname.endsWith("/streamer_sessions")) return Response.json([]);
    throw new Error("Unexpected request " + url.pathname);
  };

  const response = await worker.fetch(new Request("https://api.example/api/session/revoke", {
    method: "POST",
    headers: { Origin: env.ALLOWED_ORIGIN, "Content-Type": "application/json", Authorization: "Bearer " + "c".repeat(64) },
    body: "{}",
  }), env);

  assert.equal(response.status, 401);
  assert.equal((await response.json()).error, "SESSION_EXPIRED");
  assert.equal(patches, 0);
});
