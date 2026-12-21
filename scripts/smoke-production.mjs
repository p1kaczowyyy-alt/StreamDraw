import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const REQUIRED_HEADERS = {
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
};

function normalizeApiUrl(value) {
  const url = new URL(value);
  if (!["https:", "http:"].includes(url.protocol)) {
    throw new Error("API URL must use HTTP or HTTPS.");
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error("API URL must not contain credentials, query parameters, or a fragment.");
  }
  if (url.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(url.hostname)) {
    throw new Error("Production API URL must use HTTPS.");
  }
  return url.toString().replace(/\/$/, "");
}

export async function runSmokeChecks({ apiUrl, frontendOrigin, fetchImpl = fetch }) {
  if (!apiUrl || !frontendOrigin) {
    throw new Error("Both apiUrl and frontendOrigin are required.");
  }
  const baseUrl = normalizeApiUrl(apiUrl);
  const frontend = new URL(frontendOrigin);
  if (!["https:", "http:"].includes(frontend.protocol) || frontendOrigin !== frontend.origin) {
    throw new Error("Frontend origin must be an origin only, without a path or trailing slash.");
  }
  if (frontend.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(frontend.hostname)) {
    throw new Error("Production frontend origin must use HTTPS.");
  }

  const checks = [];
  const health = await fetchImpl(`${baseUrl}/health`, { method: "GET", headers: { Accept: "application/json" } });
  if (!health.ok) throw new Error(`Health endpoint returned HTTP ${health.status}.`);
  const healthBody = await health.json();
  if (healthBody?.status !== "ok" || healthBody?.service !== "streamdraw-api") {
    throw new Error("Health endpoint returned an unexpected response.");
  }
  for (const [header, expected] of Object.entries(REQUIRED_HEADERS)) {
    if (health.headers.get(header) !== expected) {
      throw new Error(`Health endpoint is missing required security header: ${header}.`);
    }
  }
  checks.push("API health and security headers");

  const preflight = await fetchImpl(`${baseUrl}/api/history`, {
    method: "OPTIONS",
    headers: {
      Origin: frontend.origin,
      "Access-Control-Request-Method": "GET",
      "Access-Control-Request-Headers": "authorization",
    },
  });
  if (preflight.status !== 204 ||
      preflight.headers.get("access-control-allow-origin") !== frontend.origin ||
      !(preflight.headers.get("access-control-allow-headers") ?? "").toLowerCase().includes("authorization")) {
    throw new Error("Configured frontend origin failed the API CORS preflight check.");
  }
  checks.push("configured frontend CORS");

  const untrustedOrigin = "https://streamdraw-smoke-invalid.example";
  const rejected = await fetchImpl(`${baseUrl}/api/history`, {
    method: "OPTIONS",
    headers: {
      Origin: untrustedOrigin,
      "Access-Control-Request-Method": "GET",
    },
  });
  if (rejected.status !== 403 || rejected.headers.has("access-control-allow-origin")) {
    throw new Error("API did not reject an untrusted CORS origin.");
  }
  checks.push("untrusted origin rejection");

  return checks;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const apiUrl = process.env.STREAMDRAW_API_URL;
  const frontendOrigin = process.env.STREAMDRAW_FRONTEND_ORIGIN;
  if (!apiUrl || !frontendOrigin) {
    console.error("Set STREAMDRAW_API_URL and STREAMDRAW_FRONTEND_ORIGIN before running production smoke checks.");
    process.exitCode = 2;
  } else {
    try {
      const checks = await runSmokeChecks({ apiUrl, frontendOrigin });
      for (const check of checks) console.log(`PASS ${check}`);
      console.log(`Production smoke checks passed (${checks.length}/${checks.length}).`);
    } catch (error) {
      console.error(`Production smoke checks failed: ${error instanceof Error ? error.message : String(error)}`);
      process.exitCode = 1;
    }
  }
}
