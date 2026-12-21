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
