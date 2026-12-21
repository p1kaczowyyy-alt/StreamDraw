import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.ts";

const env = { ALLOWED_ORIGIN: "https://streamdraw.example" };

test("removed OBS overlay endpoints are no longer available", async () => {
  for (const [path, method] of [
    ["/api/overlay", "GET"],
    ["/api/overlay/create", "POST"],
    ["/api/overlay/revoke", "POST"],
  ]) {
    const response = await worker.fetch(new Request("https://api.example" + path, {
      method,
      ...(method === "POST" ? {
        headers: { Origin: env.ALLOWED_ORIGIN, "Content-Type": "application/json" },
        body: JSON.stringify({ giveawaySessionId: "123e4567-e89b-42d3-a456-426614174000" }),
      } : {}),
    }), env);
    assert.equal(response.status, 404, path + " should be removed");
    assert.equal((await response.json()).error, "Not found");
  }
});
