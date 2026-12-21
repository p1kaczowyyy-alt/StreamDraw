import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.ts";

const env = { ALLOWED_ORIGIN: "https://streamdraw.example" };

test("health endpoint returns a minimal status without exposing configuration", async () => {
  const response = await worker.fetch(new Request("https://api.example/health", {
    headers: { Origin: env.ALLOWED_ORIGIN },
  }), env);

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: "ok", service: "streamdraw-api" });
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), env.ALLOWED_ORIGIN);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.equal(response.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(response.headers.get("X-Frame-Options"), "DENY");
  assert.equal(response.headers.get("Referrer-Policy"), "no-referrer");
});

test("health endpoint never grants CORS access to an untrusted origin", async () => {
  const response = await worker.fetch(new Request("https://api.example/health", {
    headers: { Origin: "https://attacker.example" },
  }), env);

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), null);
});
