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
      return Response.json([{ winner_id: "entry-1", display_name: "Uczestnik", draw_order: 1, drawn_at: "2026-12-21T00:00:00Z" }]);
    }
    throw new Error("Unexpected request: " + url.pathname);
  };

  const response = await worker.fetch(drawRequest(), env);
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.winner.display_name, "Uczestnik");
  assert.ok(calls.indexOf("/rest/v1/stream_sessions") < calls.indexOf("/rest/v1/rpc/draw_giveaway_winner"));
});
