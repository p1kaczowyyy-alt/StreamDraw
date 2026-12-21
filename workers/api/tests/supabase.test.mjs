import test from "node:test";
import assert from "node:assert/strict";
import { createSecret, hashSecret, insertRow, selectRows } from "../src/supabase.ts";

test("hashSecret returns a SHA-256 hex digest", async () => {
  assert.equal(await hashSecret("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});

test("createSecret returns a random 256-bit hex token", () => {
  const first = createSecret();
  const second = createSecret();
  assert.match(first, /^[a-f0-9]{64}$/);
  assert.match(second, /^[a-f0-9]{64}$/);
  assert.notEqual(first, second);
});

test("selectRows sends service-role authorization and encodes filters", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let capturedUrl = "";
  let capturedHeaders;
  globalThis.fetch = async (input, init) => {
    capturedUrl = String(input);
    capturedHeaders = new Headers(init?.headers);
    return Response.json([{ id: "row-1" }]);
  };

  const rows = await selectRows(
    { SUPABASE_URL: "https://example.supabase.co/", SUPABASE_SERVICE_ROLE_KEY: "secret" },
    "streamer_sessions",
    { select: "id", token_hash: "eq.aabb", revoked_at: "is.null" },
  );

  assert.deepEqual(rows, [{ id: "row-1" }]);
  const url = new URL(capturedUrl);
  assert.equal(url.pathname, "/rest/v1/streamer_sessions");
  assert.equal(url.searchParams.get("token_hash"), "eq.aabb");
  assert.equal(capturedHeaders.get("Authorization"), "Bearer secret");
  assert.equal(capturedHeaders.get("apikey"), "secret");
});

test("insertRow posts JSON and returns the inserted row", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let capturedInit;
  globalThis.fetch = async (_input, init) => {
    capturedInit = init;
    return Response.json([{ id: "new-row" }]);
  };

  const row = await insertRow(
    { SUPABASE_URL: "https://example.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "secret" },
    "stream_sessions",
    { youtube_video_id: "abcdefghijk" },
  );

  assert.deepEqual(row, { id: "new-row" });
  assert.equal(capturedInit.method, "POST");
  assert.deepEqual(JSON.parse(String(capturedInit.body)), { youtube_video_id: "abcdefghijk" });
});

test("Supabase helpers fail closed on missing configuration and failed requests", async (t) => {
  await assert.rejects(() => selectRows({}, "streamer_sessions", {}), /SUPABASE_NOT_CONFIGURED/);
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async () => new Response("denied", { status: 403 });
  await assert.rejects(
    () => selectRows(
      { SUPABASE_URL: "https://example.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "secret" },
      "streamer_sessions",
      {},
    ),
    /SUPABASE_QUERY_FAILED_403/,
  );
});
