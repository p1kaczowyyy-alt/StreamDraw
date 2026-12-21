import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.ts";

const env = { ALLOWED_ORIGIN: "https://streamdraw.example" };

function post(path, body = "{}") {
  return new Request("https://api.example" + path, {
    method: "POST",
    headers: {
      Origin: env.ALLOWED_ORIGIN,
      "CF-Connecting-IP": "203.0.113.10",
      "Content-Type": "application/json",
    },
    body,
  });
}

test("global API rate limit blocks requests before reading the body or contacting services", async () => {
  let bodyRead = false;
  const request = new Request("https://api.example/api/session", {
    method: "POST",
    headers: { Origin: env.ALLOWED_ORIGIN, "CF-Connecting-IP": "203.0.113.10" },
    body: new ReadableStream({
      pull(controller) {
        bodyRead = true;
        controller.enqueue(new TextEncoder().encode("{}"));
        controller.close();
      },
    }),
    duplex: "half",
  });

  const response = await worker.fetch(request, {
    ...env,
    API_RATE_LIMITER: { limit: async ({ key }) => {
      assert.equal(key, "203.0.113.10");
      return { success: false };
    } },
  });

  assert.equal(response.status, 429);
  assert.equal((await response.json()).error, "RATE_LIMITED");
  assert.equal(bodyRead, false);
});

test("YouTube-specific limit blocks upstream requests", async () => {
  let googleCalls = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    googleCalls += 1;
    return Response.json({});
  };

  try {
    const response = await worker.fetch(post("/api/youtube/resolve"), {
      ...env,
      YOUTUBE_API_KEY: "test-key",
      API_RATE_LIMITER: { limit: async () => ({ success: true }) },
      YOUTUBE_RATE_LIMITER: { limit: async ({ key }) => {
        assert.equal(key, "203.0.113.10");
        return { success: false };
      } },
    });

    assert.equal(response.status, 429);
    assert.equal((await response.json()).error, "YOUTUBE_RATE_LIMITED");
    assert.equal(googleCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("session creation has a separate per-IP limit", async () => {
  let databaseCalls = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    databaseCalls += 1;
    return Response.json([]);
  };

  try {
    const response = await worker.fetch(post("/api/session"), {
      ...env,
      SUPABASE_URL: "https://database.example",
      SUPABASE_SERVICE_ROLE_KEY: "test-secret",
      API_RATE_LIMITER: { limit: async () => ({ success: true }) },
      SESSION_RATE_LIMITER: { limit: async () => ({ success: false }) },
    });

    assert.equal(response.status, 429);
    assert.equal((await response.json()).error, "SESSION_RATE_LIMITED");
    assert.equal(databaseCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("rate-limit binding failures fail closed with a service-unavailable response", async () => {
  const response = await worker.fetch(post("/api/session"), {
    ...env,
    API_RATE_LIMITER: { limit: async () => { throw new Error("binding unavailable"); } },
  });

  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, "RATE_LIMIT_UNAVAILABLE");
});
