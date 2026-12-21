-- Server-authoritative, atomic winner selection.
-- Only the Cloudflare Worker service role may execute this function.

create or replace function public.draw_giveaway_winner(p_giveaway_session_id uuid)
returns table (
  winner_id uuid,
  display_name text,
  draw_order integer,
  drawn_at timestamptz
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  giveaway_row public.giveaway_sessions%rowtype;
  entry_row public.giveaway_entries%rowtype;
  next_order integer;
  selected_at timestamptz := now();
begin
  select *
    into giveaway_row
    from public.giveaway_sessions
   where id = p_giveaway_session_id
   for update;

  if not found then
    raise exception 'GIVEAWAY_NOT_FOUND' using errcode = 'P0002';
  end if;

  if giveaway_row.status not in ('open', 'drawn') then
    raise exception 'GIVEAWAY_NOT_OPEN' using errcode = 'P0001';
  end if;

  select coalesce(max(w.draw_order), 0) + 1
    into next_order
    from public.giveaway_winners w
   where w.giveaway_session_id = p_giveaway_session_id;

  select e.*
    into entry_row
    from public.giveaway_entries e
   where e.giveaway_session_id = p_giveaway_session_id
     and e.eligible_at is not null
     and (
       giveaway_row.no_repeat = false
       or not exists (
         select 1
           from public.giveaway_winners prior
          where prior.giveaway_session_id = p_giveaway_session_id
            and prior.entry_id = e.id
       )
     )
   order by gen_random_uuid()
   limit 1;

  if not found then
    raise exception 'NO_ELIGIBLE_ENTRIES' using errcode = 'P0001';
  end if;

  insert into public.giveaway_winners (giveaway_session_id, entry_id, draw_order, drawn_at)
  values (p_giveaway_session_id, entry_row.id, next_order, selected_at);

  update public.giveaway_sessions
     set status = 'drawn',
         completed_at = coalesce(completed_at, selected_at)
   where id = p_giveaway_session_id;

  return query
    select entry_row.id, entry_row.display_name, next_order, selected_at;
end;
$$;

revoke all on function public.draw_giveaway_winner(uuid) from public, anon, authenticated;
grant execute on function public.draw_giveaway_winner(uuid) to service_role;
