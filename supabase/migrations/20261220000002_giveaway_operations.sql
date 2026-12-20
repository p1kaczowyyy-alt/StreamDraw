-- Persist incoming giveaway entries without removing an earlier qualification.
create or replace function public.upsert_giveaway_entries(
  p_giveaway_session_id uuid,
  p_entries jsonb
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if jsonb_typeof(p_entries) <> 'array' or jsonb_array_length(p_entries) > 200 then
    raise exception 'Invalid entries payload';
  end if;

  insert into public.giveaway_entries as existing (
    giveaway_session_id,
    youtube_author_channel_id,
    display_name,
    last_message,
    first_seen_at,
    last_seen_at,
    eligible_at
  )
  select
    p_giveaway_session_id,
    entry.youtube_author_channel_id,
    entry.display_name,
    entry.last_message,
    now(),
    now(),
    case when entry.eligible then now() else null end
  from jsonb_to_recordset(p_entries) as entry(
    youtube_author_channel_id text,
    display_name text,
    last_message text,
    eligible boolean
  )
  where length(entry.youtube_author_channel_id) between 3 and 128
    and length(entry.display_name) between 1 and 100
    and length(entry.last_message) <= 500
  on conflict (giveaway_session_id, youtube_author_channel_id)
  do update set
    display_name = excluded.display_name,
    last_message = excluded.last_message,
    last_seen_at = now(),
    eligible_at = coalesce(existing.eligible_at, excluded.eligible_at);
end;
$$;

revoke all on function public.upsert_giveaway_entries(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.upsert_giveaway_entries(uuid, jsonb) to service_role;

-- Select and record a winner in one transaction, locking the giveaway against concurrent draws.
create or replace function public.draw_giveaway_winners(
  p_giveaway_session_id uuid,
  p_count integer default 1
)
returns table (
  entry_id uuid,
  display_name text,
  draw_order integer,
  drawn_at timestamptz
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_no_repeat boolean;
  v_status text;
  v_next_order integer;
  v_inserted_count integer;
begin
  if p_count < 1 or p_count > 10 then
    raise exception 'Winner count must be between 1 and 10';
  end if;

  select g.no_repeat, g.status
    into v_no_repeat, v_status
  from public.giveaway_sessions g
  where g.id = p_giveaway_session_id
  for update;

  if not found then
    raise exception 'Giveaway not found';
  end if;
  if v_status = 'closed' then
    raise exception 'Giveaway is closed';
  end if;
  if v_status = 'drawn' then
    raise exception 'Giveaway has already been drawn';
  end if;

  select coalesce(max(w.draw_order), 0) + 1
    into v_next_order
  from public.giveaway_winners w
  where w.giveaway_session_id = p_giveaway_session_id;

  return query
  with candidates as (
    select e.id, row_number() over (order by gen_random_uuid()) as position
    from public.giveaway_entries e
    where e.giveaway_session_id = p_giveaway_session_id
      and e.eligible_at is not null
      and (
        not v_no_repeat
        or not exists (
          select 1 from public.giveaway_winners w
          where w.giveaway_session_id = p_giveaway_session_id
            and w.entry_id = e.id
        )
      )
  ),
  inserted as (
    insert into public.giveaway_winners as gw (giveaway_session_id, entry_id, draw_order)
    select p_giveaway_session_id, c.id, v_next_order + c.position - 1
    from candidates c
    where c.position <= p_count
    returning gw.entry_id, gw.draw_order, gw.drawn_at
  )
  select i.entry_id, e.display_name, i.draw_order, i.drawn_at
  from inserted i
  join public.giveaway_entries e on e.id = i.entry_id;

  get diagnostics v_inserted_count = row_count;
  if v_inserted_count = 0 then
    raise exception 'No eligible entries';
  end if;

  update public.giveaway_sessions
  set status = 'drawn', completed_at = now()
  where id = p_giveaway_session_id;
end;
$$;

revoke all on function public.draw_giveaway_winners(uuid, integer) from public, anon, authenticated;
grant execute on function public.draw_giveaway_winners(uuid, integer) to service_role;
