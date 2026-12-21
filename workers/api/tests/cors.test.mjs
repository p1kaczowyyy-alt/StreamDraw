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
