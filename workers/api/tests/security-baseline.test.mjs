import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.ts";

const origin = "https://streamdraw.example";
const baseEnv = { ALLOWED_ORIGIN: origin };

test("oversized API writes are rejected before endpoint processing", async () => {
  const request = new Request("https://api.example/api/session", {
    method: "POST",
    headers: {
      Origin: origin,
      "Content-Type": "application/json",
      "Content-Length": String(256 * 1024 + 1),
    },
    body: "{}",
  });
  const response = await worker.fetch(request, baseEnv);
  assert.equal(response.status, 413);
  assert.equal((await response.json()).error, "REQUEST_TOO_LARGE");
});

test("unknown API routes return a safe JSON 404 response", async () => {
  const response = await worker.fetch(new Request("https://api.example/api/not-a-route", {
    headers: { Origin: origin },
  }), baseEnv);

  assert.equal(response.status, 404);
  assert.equal(response.headers.get("Content-Type"), "application/json; charset=utf-8");
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.equal(response.headers.get("X-Content-Type-Options"), "nosniff");
  assert.deepEqual(await response.json(), { error: "Not found" });
});

test("untrusted browser writes are rejected before revealing endpoint configuration", async () => {
  const response = await worker.fetch(new Request("https://api.example/api/youtube/resolve", {
    method: "POST",
    headers: {
      Origin: "https://attacker.example",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ url: "https://www.youtube.com/watch?v=AbCdEf12345" }),
  }), { ALLOWED_ORIGIN: origin });

  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, "ORIGIN_NOT_ALLOWED");
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), null);
});

test("API responses never expose stack traces or configuration values on missing setup", async () => {
  const response = await worker.fetch(new Request("https://api.example/api/session", {
    method: "POST",
    headers: { Origin: origin },
  }), baseEnv);
  const body = await response.text();

  assert.equal(response.status, 503);
  assert.equal(body.includes("stack"), false);
  assert.equal(body.includes("service-role"), false);
  assert.equal(body.includes("SUPABASE_SERVICE_ROLE_KEY"), false);
});
