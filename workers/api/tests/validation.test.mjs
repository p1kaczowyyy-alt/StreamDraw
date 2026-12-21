import test from "node:test";
import assert from "node:assert/strict";
import { enforceBodyLimit, extractVideoId, isJsonContentType } from "../src/validation.ts";

test("extractVideoId accepts supported YouTube URL formats", () => {
  const id = "AbCdEf12345";
  for (const url of [
    `https://www.youtube.com/watch?v=${id}`,
    `https://youtube.com/live/${id}`,
    `https://m.youtube.com/shorts/${id}`,
    `https://youtu.be/${id}`,
    `https://www.youtube.com/embed/${id}`,
  ]) {
    assert.equal(extractVideoId(url), id, url);
  }
});

test("extractVideoId rejects malformed, foreign, and unsafe URLs", () => {
  for (const url of [
    "not a url",
    "javascript:alert(1)",
    "https://youtube.com.evil.example/watch?v=AbCdEf12345",
    "https://evil.example/watch?v=AbCdEf12345",
    "https://youtube.com/watch?v=too-short",
    "https://youtube.com/watch?v=AbCdEf12345&x=" + "a".repeat(2100),
  ]) {
    assert.equal(extractVideoId(url), null, url.slice(0, 100));
  }
});

test("enforceBodyLimit accepts requests within the limit and preserves their body", async () => {
  const request = new Request("https://example.test/api", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ok: true }),
  });
  const bounded = await enforceBodyLimit(request, 100);
  assert.ok(bounded);
  assert.deepEqual(await bounded.json(), { ok: true });
});

test("enforceBodyLimit rejects oversized declared and streamed bodies", async () => {
  const declared = new Request("https://example.test/api", {
    method: "POST",
    headers: { "Content-Length": "101" },
    body: "x",
  });
  assert.equal(await enforceBodyLimit(declared, 100), null);

  const streamed = new Request("https://example.test/api", {
    method: "POST",
    body: "x".repeat(101),
  });
  assert.equal(await enforceBodyLimit(streamed, 100), null);
});


test("isJsonContentType accepts JSON with optional valid parameters", () => {
  for (const value of [
    "application/json",
    "Application/JSON",
    "application/json; charset=utf-8",
    " application/json ; charset=UTF-8 ",
  ]) assert.equal(isJsonContentType(value), true, value);
});

test("isJsonContentType rejects lookalike and malformed media types", () => {
  for (const value of [
    null,
    "",
    "text/plain",
    "application/jsonp",
    "application/jsonx",
    "application/json; charset",
    "application/json; charset=\\"utf-8",
    "application/json\\r\\nX-Injected: yes",
  ]) assert.equal(isJsonContentType(value), false, String(value));
});
