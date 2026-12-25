-- Re-check current fixture audience eligibility immediately before dispatch.
-- This prevents queued notifications reaching parents after their saved-child eligibility changes.

create or replace function public.parent_push_fixture_recipient_is_eligible(
  p_parent_access_id bigint,
  p_fixture_id bigint
)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1
    from public.match_fixture_age_groups fixture_group
    join public.match_parent_saved_children saved_child
      on saved_child.age_group_id = fixture_group.age_group_id
     and saved_child.active is true
    where fixture_group.fixture_id = p_fixture_id
      and (
        saved_child.owner_parent_id = p_parent_access_id
        or (
          saved_child.family_id is not null
          and exists (
            select 1
            from public.match_parent_family_members family_member
            where family_member.family_id = saved_child.family_id
              and family_member.parent_access_id = p_parent_access_id
          )
        )
      )
  );
$$;

revoke all on function public.parent_push_fixture_recipient_is_eligible(bigint,bigint)
  from public, anon, authenticated;
grant execute on function public.parent_push_fixture_recipient_is_eligible(bigint,bigint)
  to service_role;
