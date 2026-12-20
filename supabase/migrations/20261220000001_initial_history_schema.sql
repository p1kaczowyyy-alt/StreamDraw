-- StreamDraw: anonymous session and giveaway history schema.
-- All access is performed by the Cloudflare Worker using the Supabase service role.
-- Never expose the service-role key to the browser.

create table if not exists public.streamer_sessions (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz
);

create table if not exists public.stream_sessions (
  id uuid primary key default gen_random_uuid(),
  streamer_session_id uuid not null references public.streamer_sessions(id) on delete cascade,
  youtube_video_id text not null check (youtube_video_id ~ '^[A-Za-z0-9_-]{11}$'),
  youtube_live_chat_id text not null,
  video_title text not null,
  channel_title text not null,
  connected_at timestamptz not null default now(),
  disconnected_at timestamptz
);

create index if not exists stream_sessions_owner_connected_idx
  on public.stream_sessions (streamer_session_id, connected_at desc);

create table if not exists public.giveaway_sessions (
  id uuid primary key default gen_random_uuid(),
  stream_session_id uuid not null references public.stream_sessions(id) on delete cascade,
  prize text not null default '' check (char_length(prize) <= 80),
  keyword text not null check (char_length(keyword) between 1 and 24),
  animation text not null default 'wheel' check (animation in ('wheel', 'case')),
  duration_seconds integer not null default 8 check (duration_seconds in (5, 8, 10, 15)),
  no_repeat boolean not null default true,
  status text not null default 'draft' check (status in ('draft', 'open', 'drawn', 'closed')),
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

create index if not exists giveaway_sessions_stream_created_idx
  on public.giveaway_sessions (stream_session_id, created_at desc);

create table if not exists public.giveaway_entries (
  id uuid primary key default gen_random_uuid(),
  giveaway_session_id uuid not null references public.giveaway_sessions(id) on delete cascade,
  youtube_author_channel_id text not null,
  display_name text not null,
  last_message text not null default '',
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  eligible_at timestamptz,
  unique (giveaway_session_id, youtube_author_channel_id)
);

create index if not exists giveaway_entries_eligible_idx
  on public.giveaway_entries (giveaway_session_id, eligible_at)
  where eligible_at is not null;

create table if not exists public.giveaway_winners (
  id uuid primary key default gen_random_uuid(),
  giveaway_session_id uuid not null references public.giveaway_sessions(id) on delete cascade,
  entry_id uuid not null references public.giveaway_entries(id) on delete restrict,
  draw_order integer not null check (draw_order > 0),
  drawn_at timestamptz not null default now(),
  unique (giveaway_session_id, draw_order)
);

create index if not exists giveaway_winners_history_idx
  on public.giveaway_winners (giveaway_session_id, drawn_at desc);

create table if not exists public.overlay_tokens (
  id uuid primary key default gen_random_uuid(),
  giveaway_session_id uuid not null references public.giveaway_sessions(id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz
);

-- No direct browser access. With RLS enabled and no client policies, anon/authenticated
-- users cannot read or modify any of these tables. The Worker uses service_role.
alter table public.streamer_sessions enable row level security;
alter table public.stream_sessions enable row level security;
alter table public.giveaway_sessions enable row level security;
alter table public.giveaway_entries enable row level security;
alter table public.giveaway_winners enable row level security;
alter table public.overlay_tokens enable row level security;

revoke all on public.streamer_sessions from anon, authenticated;
revoke all on public.stream_sessions from anon, authenticated;
revoke all on public.giveaway_sessions from anon, authenticated;
revoke all on public.giveaway_entries from anon, authenticated;
revoke all on public.giveaway_winners from anon, authenticated;
revoke all on public.overlay_tokens from anon, authenticated;

grant all on public.streamer_sessions to service_role;
grant all on public.stream_sessions to service_role;
grant all on public.giveaway_sessions to service_role;
grant all on public.giveaway_entries to service_role;
grant all on public.giveaway_winners to service_role;
grant all on public.overlay_tokens to service_role;
