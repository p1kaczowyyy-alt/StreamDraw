-- Serialize participant clearing with sync and winner selection.
create or replace function public.clear_giveaway_entries(
  p_giveaway_session_id uuid
)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  giveaway_row public.giveaway_sessions%rowtype;
  deleted_count integer;
begin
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

  delete from public.giveaway_entries
   where giveaway_session_id = p_giveaway_session_id;

  get diagnostics deleted_count = row_count;
  return deleted_count;
end;
$$;

revoke all on function public.clear_giveaway_entries(uuid) from public, anon, authenticated;
grant execute on function public.clear_giveaway_entries(uuid) to service_role;
