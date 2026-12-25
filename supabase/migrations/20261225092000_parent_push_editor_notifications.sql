-- Parent push notifications are explicitly requested by the editor after first publication.
-- Fixture row edits and age-group link inserts must not independently notify parents.
drop trigger if exists trg_parent_push_fixture_changed on public.match_fixtures;
drop trigger if exists trg_parent_push_fixture_group_added on public.match_fixture_age_groups;

create or replace function public.enqueue_parent_fixture_push_update(
  p_fixture_id bigint,
  p_age_group_ids bigint[],
  p_event_key text
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_fixture public.match_fixtures%rowtype;
  v_inserted integer := 0;
begin
  if p_fixture_id is null or coalesce(array_length(p_age_group_ids, 1), 0) = 0
     or p_event_key is null
     or (p_event_key not like 'fixture-initial:%' and p_event_key not like 'fixture-update:%') then
    raise exception 'Invalid fixture notification request';
  end if;

  select * into v_fixture from public.match_fixtures where id = p_fixture_id;
  if not found then raise exception 'Fixture not found'; end if;
  if v_fixture.status not in ('open','cancelled') and not (
    v_fixture.status = 'closed' and exists (
      select 1 from public.season_event_fixture_links link
      join public.season_planner_events event on event.id = link.event_id
      where link.fixture_id = p_fixture_id and event.event_type = 'cancelled'
    )
  ) then
    raise exception 'Fixture is not eligible for parent notification';
  end if;

  insert into public.parent_push_deliveries(event_key, source_type, source_id, recipient_parent_id)
  select distinct p_event_key, 'fixture', v_fixture.id::text, eligible.parent_id
  from (
    select sc.owner_parent_id as parent_id
    from public.match_parent_saved_children sc
    where sc.active = true and sc.age_group_id = any(p_age_group_ids)
    union
    select fm.parent_access_id as parent_id
    from public.match_parent_saved_children sc
    join public.match_parent_family_members fm on fm.family_id = sc.family_id
    where sc.active = true and sc.family_id is not null and sc.age_group_id = any(p_age_group_ids)
  ) eligible
  join public.parent_push_preferences pref
    on pref.parent_access_id = eligible.parent_id and pref.enabled = true
  where exists (
    select 1 from public.parent_push_subscriptions sub
    where sub.parent_access_id = eligible.parent_id and sub.revoked_at is null
  )
  on conflict (event_key, recipient_parent_id) do nothing;

  get diagnostics v_inserted = row_count;
  return v_inserted;
end;
$$;

revoke all on function public.enqueue_parent_fixture_push_update(bigint,bigint[],text) from public, anon, authenticated;
grant execute on function public.enqueue_parent_fixture_push_update(bigint,bigint[],text) to service_role;
