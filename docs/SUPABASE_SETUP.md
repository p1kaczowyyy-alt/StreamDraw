# Supabase setup

StreamDraw uses Supabase only from the Cloudflare Worker. The browser must never receive the service-role key.

## 1. Create the project

Create a Supabase project named `StreamDraw` and choose a European region (Frankfurt is recommended). Keep the database password private.

## 2. Run the database migration

1. Open the project dashboard and go to **SQL Editor**.
2. Open `supabase/migrations/20261220000001_initial_history_schema.sql` in this repository.
3. Copy the complete SQL file into a new SQL query and run it.
4. Confirm that the six StreamDraw tables were created.

## 3. Configure the Cloudflare Worker

In Cloudflare, open the `streamdraw-api` Worker and add these values under **Settings → Variables and Secrets**:

- `SUPABASE_URL` — the Project URL from Supabase → Project Settings → API.
- `SUPABASE_SERVICE_ROLE_KEY` — the service-role secret from the same API settings page. Add it as a **Secret**, not a plain text variable.

Never paste the service-role key into GitHub, frontend variables, screenshots, or chat messages.

Save the settings and redeploy the Worker.

## 4. Available endpoints

- `POST /api/session` creates an anonymous streamer session and returns a one-time 256-bit session token.
- `GET /api/history` returns the stream and giveaway history for the session. Send the token in the `Authorization: Bearer <token>` header.

Sessions expire after 90 days. The API stores only the SHA-256 hash of the token. The frontend integration and secure session persistence are a separate next step; do not put the token in a URL or commit it to source control.

## Security

All database requests use the Worker-side service-role key. RLS remains enabled and the browser has no direct table access. CORS is not authentication; public deployment still needs rate limiting and abuse protection.
