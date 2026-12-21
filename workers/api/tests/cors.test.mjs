import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.ts";

const env = { ALLOWED_ORIGIN: "https://streamdraw.example" };

test("CORS preflight allows the authorization header used by authenticated API calls", async () => {
  const request = new Request("https://api.example/api/history", {
    method: "OPTIONS",
    headers: {
      Origin: env.ALLOWED_ORIGIN,
      "Access-Control-Request-Method": "GET",
      "Access-Control-Request-Headers": "authorization",
    },
  });
  const response = await worker.fetch(request, env);
  assert.equal(response.status, 204);
  assert.match(response.headers.get("Access-Control-Allow-Headers") ?? "", /authorization/i);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), env.ALLOWED_ORIGIN);
});

test("CORS rejects an untrusted origin", async () => {
  const request = new Request("https://api.example/api/history", {
    method: "OPTIONS",
    headers: { Origin: "https://attacker.example" },
  });
  const response = await worker.fetch(request, env);
  assert.equal(response.status, 403);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), null);
});

test("normal API responses advertise Authorization for browser clients", async () => {
  const request = new Request("https://api.example/unknown", {
    headers: { Origin: env.ALLOWED_ORIGIN },
  });
  const response = await worker.fetch(request, env);
  assert.equal(response.status, 404);
  assert.match(response.headers.get("Access-Control-Allow-Headers") ?? "", /authorization/i);
});


test("API write endpoints reject non-JSON bodies at the edge", async () => {
  const request = new Request("https://api.example/api/youtube/resolve", {
    method: "POST",
    headers: {
      Origin: env.ALLOWED_ORIGIN,
      "Content-Type": "text/plain",
    },
    body: "url=https://youtube.com/watch?v=AbCdEf12345",
  });
  const response = await worker.fetch(request, env);
  assert.equal(response.status, 415);
  assert.equal((await response.json()).error, "UNSUPPORTED_CONTENT_TYPE");
});

test("session creation remains compatible with an empty POST body", async () => {
  const request = new Request("https://api.example/api/session", {
    method: "POST",
    headers: { Origin: env.ALLOWED_ORIGIN },
  });
  const response = await worker.fetch(request, env);
  // Missing Supabase configuration is checked after the shared content-type guard.
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, "SERVER_NOT_CONFIGURED");
});


test("API write endpoints reject untrusted and missing origins before processing", async () => {
  for (const origin of ["https://attacker.example", null]) {
    const headers = { "Content-Type": "application/json" };
    if (origin) headers.Origin = origin;
    const request = new Request("https://api.example/api/session", {
      method: "POST",
      headers,
      body: "{}",
    });
    const response = await worker.fetch(request, env);
    assert.equal(response.status, 403);
    assert.equal((await response.json()).error, "ORIGIN_NOT_ALLOWED");
  }
});


test("API rejects JSON lookalike media types such as application/jsonp", async () => {
  const request = new Request("https://api.example/api/overlay/revoke", {
    method: "POST",
    headers: {
      Origin: env.ALLOWED_ORIGIN,
      Authorization: "Bearer " + "b".repeat(64),
      "Content-Type": "application/jsonp",
    },
    body: "{}",
  });
  const response = await worker.fetch(request, {
    ...env,
    SUPABASE_URL: "https://database.example",
    SUPABASE_SERVICE_ROLE_KEY: "service-secret",
  });
  assert.equal(response.status, 415);
  assert.equal((await response.json()).error, "UNSUPPORTED_CONTENT_TYPE");
});
