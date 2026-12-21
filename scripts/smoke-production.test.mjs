import test from "node:test";
import assert from "node:assert/strict";
import { runSmokeChecks } from "./smoke-production.mjs";

function response(status, headers = {}, body = {}) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
}

test("production smoke checks pass for healthy API and configured CORS origin", async () => {
  const calls = [];
  const fetchImpl = async (input, init = {}) => {
    const url = String(input);
    calls.push({ url, init });
    if (url.endsWith("/health")) {
      return response(200, {
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "Referrer-Policy": "no-referrer",
      }, { status: "ok", service: "streamdraw-api" });
    }
    if (init.headers?.Origin === "https://streamdraw.example") {
      return new Response(null, { status: 204, headers: {
        "Access-Control-Allow-Origin": "https://streamdraw.example",
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
      } });
    }
    return new Response(null, { status: 403 });
  };

  const checks = await runSmokeChecks({
    apiUrl: "https://api.streamdraw.example/",
    frontendOrigin: "https://streamdraw.example",
    fetchImpl,
  });
  assert.equal(checks.length, 3);
  assert.equal(calls.length, 3);
});

test("production smoke checks fail when API health is unavailable", async () => {
  await assert.rejects(
    runSmokeChecks({
      apiUrl: "https://api.streamdraw.example",
      frontendOrigin: "https://streamdraw.example",
      fetchImpl: async () => response(503),
    }),
    /Health endpoint returned HTTP 503/,
  );
});

test("production smoke checks reject insecure production URLs", async () => {
  await assert.rejects(
    runSmokeChecks({
      apiUrl: "http://api.streamdraw.example",
      frontendOrigin: "https://streamdraw.example",
    }),
    /Production API URL must use HTTPS/,
  );
});

test("production smoke checks require a frontend origin, not a full page URL", async () => {
  await assert.rejects(
    runSmokeChecks({
      apiUrl: "https://api.streamdraw.example",
      frontendOrigin: "https://streamdraw.example/dashboard",
    }),
    /Frontend origin must be an origin only/,
  );
});
