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
