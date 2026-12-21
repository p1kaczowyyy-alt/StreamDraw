-- Keep participant synchronization and winner selection serialized per giveaway.
-- This prevents an in-flight chat sync from changing eligibility during/after a draw.

create or replace function public.upsert_giveaway_entries(
  p_giveaway_session_id uuid,
  p_entries jsonb
)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  giveaway_row public.giveaway_sessions%rowtype;
  affected_count integer;
begin
  if jsonb_typeof(p_entries) <> 'array' then
    raise exception 'INVALID_ENTRIES' using errcode = '22023';
  end if;

  select *
    into giveaway_row
    from public.giveaway_sessions
   where id = p_giveaway_session_id
   for update;

  if not found then
    raise exception 'GIVEAWAY_NOT_FOUND' using errcode = 'P0002';
  end if;

  if giveaway_row.status <> 'open' then
    raise exception 'GIVEAWAY_NOT_OPEN' using errcode = 'P0001';
  end if;

  insert into public.giveaway_entries (
    giveaway_session_id,
    youtube_author_channel_id,
    display_name,
    last_message,
    last_seen_at,
    eligible_at
  )
  select
    p_giveaway_session_id,
    entry.channel_id,
    entry.display_name,
    entry.message,
    now(),
    case when entry.eligible then now() else null end
  from jsonb_to_recordset(p_entries) as entry(
    channel_id text,
    display_name text,
    message text,
    eligible boolean
  )
  on conflict (giveaway_session_id, youtube_author_channel_id)
  do update set
    display_name = excluded.display_name,
    last_message = excluded.last_message,
    last_seen_at = excluded.last_seen_at,
    eligible_at = excluded.eligible_at;

  get diagnostics affected_count = row_count;
  return affected_count;
end;
$$;

revoke all on function public.upsert_giveaway_entries(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.upsert_giveaway_entries(uuid, jsonb) to service_role;
