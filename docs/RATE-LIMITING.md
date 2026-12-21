# API rate limits

The Worker uses Cloudflare Rate Limiting bindings to reduce accidental polling and abuse.

| Binding | Limit | Key |
| --- | ---: | --- |
| `API_RATE_LIMITER` | 120 requests / 60 seconds | Client IP |
| `YOUTUBE_RATE_LIMITER` | 30 requests / 60 seconds | Client IP |
| `SESSION_RATE_LIMITER` | 5 session creations / 60 seconds | Client IP |

The general API limit applies to every `/api/*` route. The YouTube and session limits are additional route-specific limits. Requests rejected by a limit receive HTTP `429`. If a configured limiter fails, the Worker returns HTTP `503` rather than silently bypassing the protection.

## Cloudflare configuration

The bindings and namespace identifiers are declared in `workers/api/wrangler.toml`. Namespace identifiers must be positive integers and unique within the Cloudflare account. If deployment reports that an identifier is already in use, replace it with another unused integer and keep it consistent for that binding.

Wrangler must be version 4.36.0 or later for the Rate Limiting API. The API is approximate and counters are maintained separately in each Cloudflare location; it is a basic abuse-control layer, not a strict global quota or a substitute for monitoring.

## Local tests

The Worker tests provide mock bindings, so rate-limit behavior can be tested without contacting Cloudflare. A local environment that does not define the bindings skips enforcement; production must deploy with all three bindings configured. The deployment smoke check verifies API health and CORS, but it does not inspect Cloudflare binding configuration or prove that quota limits are tuned for a particular audience size.
