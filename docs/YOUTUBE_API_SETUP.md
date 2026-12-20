# YouTube API setup

StreamDraw uses one YouTube Data API v3 key owned by the project. Streamers do **not** need to create API keys or sign in.

## 1. Create the API key

1. Open the Google Cloud Console and create/select a project.
2. Enable **YouTube Data API v3** for that project.
3. Create an API key in **APIs & Services → Credentials**.
4. Restrict the key to YouTube Data API v3 where Google Cloud offers API restrictions.
5. Do not put the key in frontend code, GitHub, screenshots, or chat messages.

## 2. Add it as a Cloudflare Worker secret

From the repository's `workers/api` directory, configure the secret for the Worker:

```bash
npx wrangler secret put YOUTUBE_API_KEY
```

Paste the key only into the Wrangler prompt. Alternatively, in the Cloudflare dashboard open the `streamdraw-api` Worker and add `YOUTUBE_API_KEY` under **Settings → Variables and Secrets** as a secret.

The Worker reads the value from its server-side environment. It is never returned by an API route.

## 3. Configure the allowed website origin

Set `ALLOWED_ORIGIN` in `workers/api/wrangler.toml` to the exact deployed frontend origin, with no trailing slash, for example:

```toml
[vars]
ALLOWED_ORIGIN = "https://your-site.pages.dev"
```

Keep `http://localhost:5173` only for local development. Deploy the Worker again after changing the variable.

## 4. Endpoint

The first integration endpoint is:

- `POST /api/youtube/resolve`
- JSON body: `{"url":"https://www.youtube.com/watch?v=VIDEO_ID"}`

It accepts standard YouTube watch, live, embed, shorts, and youtu.be URLs. It returns the video title, channel name, video ID, and active live-chat ID only when YouTube reports an active chat.

Possible expected responses include:

- `400 INVALID_YOUTUBE_URL` — link is not a supported YouTube URL.
- `404 VIDEO_NOT_FOUND` — video ID does not exist or is not accessible.
- `422 LIVE_CHAT_UNAVAILABLE` — no active live chat is available.
- `503 SERVER_NOT_CONFIGURED` — the Worker secret has not been configured.
- `502 YOUTUBE_API_UNAVAILABLE` — YouTube rejected the API request; check the key and quota.

## Security notes

- The API key must remain a Cloudflare Worker secret.
- CORS is configured for the exact frontend origin, but CORS is not authentication or rate limiting.
- The frontend must never call Google APIs directly with the private project key.
- The resolve endpoint returns the active chat ID. The separate `POST /api/youtube/chat` endpoint accepts `{ "liveChatId": "...", "pageToken": "..." }` and returns text messages, the next page token, and YouTube's recommended polling interval. The dashboard uses that interval to request new messages and builds a participant list using channel IDs. It does not yet store sessions or select giveaway winners.
- Add request rate limiting before opening the endpoint to unrestricted public traffic.
\n## Before public launch\n\nThe chat endpoint currently has no per-IP or per-session rate limiter. Do not deploy it for unrestricted public use until rate limiting and abuse protection are configured. CORS is not an access-control mechanism and can be spoofed by non-browser clients. The endpoint must also be tested against real public streams and YouTube API quota behavior.\n