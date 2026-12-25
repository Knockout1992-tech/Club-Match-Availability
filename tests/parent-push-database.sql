-- Runs against the disposable PostgreSQL service in parent-push-contract.yml.
insert into public.match_parent_family_members(family_id,parent_access_id,joined_at)
values (1001,202,'2026-01-03T00:00:00Z')
on conflict (parent_access_id) do update set family_id=excluded.family_id;

insert into public.parent_push_preferences(parent_access_id,enabled)
values (101,true),(202,true),(303,true)
on conflict (parent_access_id) do update set enabled=excluded.enabled;

insert into public.parent_push_subscriptions(parent_access_id,endpoint,p256dh,auth)
values
 (101,'https://fcm.googleapis.com/fcm/send/parent-101','AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA','AAAAAAAAAAAA'),
 (202,'https://updates.push.services.mozilla.com/wpush/v2/parent-202','BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB','BBBBBBBBBBBB'),
 (303,'https://web.push.apple.com/parent-303','CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC','CCCCCCCCCCCC')
on conflict (endpoint) do nothing;

insert into public.match_parent_saved_children(id,child_name,age_group_id,school_year,owner_parent_id,family_id,active)
values (9001,'Private child',1,'5',101,1001,true);

-- The editor explicitly queues the first fixture publication for saved-child owners and family members.
select public.enqueue_parent_fixture_push_update(55, array[1]::bigint[], 'fixture-initial:55:test-initial');
do $$
begin
  if (select count(*) from public.parent_push_deliveries where source_type='fixture' and source_id='55') <> 2 then
    raise exception 'Fixture routing did not target exactly the saved-child owner and family member';
  end if;
  if not public.parent_push_fixture_recipient_is_eligible(101,55)
     or not public.parent_push_fixture_recipient_is_eligible(202,55)
     or public.parent_push_fixture_recipient_is_eligible(303,55) then
    raise exception 'Fixture dispatch eligibility did not match saved-child ownership and family membership';
  end if;
end $$;

-- Dispatch must re-check saved-child eligibility after a delivery has been queued.
update public.match_parent_saved_children set active=false where id=9001;
do $$
begin
  if public.parent_push_fixture_recipient_is_eligible(101,55)
     or public.parent_push_fixture_recipient_is_eligible(202,55) then
    raise exception 'Inactive saved child remained eligible for fixture push delivery';
  end if;
end $$;
update public.match_parent_saved_children set active=true where id=9001;

-- Quiet edits do not queue a notification. An explicit editor request does.
update public.match_fixtures set opposition='Quiet edit must not notify' where id=55;
do $$
begin
  if (select count(*) from public.parent_push_deliveries where source_type='fixture' and source_id='55') <> 2 then
    raise exception 'A quiet fixture edit unexpectedly queued a notification';
  end if;
end $$;
select public.enqueue_parent_fixture_push_update(55, array[1,2]::bigint[], 'fixture-update:55:test-update');
do $$
begin
  if (select count(*) from public.parent_push_deliveries where source_type='fixture' and source_id='55') <> 4 then
    raise exception 'An explicit fixture update did not queue the affected parents';
  end if;
end $$;

-- A future announcement is queued for all opted-in parents with a device.
insert into public.club_announcements(id,title,body,status,published_at,expires_at)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Future','Do not include in push','published',now()+interval '1 hour',now()+interval '2 hours');
do $$
begin
  if (select count(*) from public.parent_push_deliveries where source_type='announcement' and source_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') <> 3 then
    raise exception 'Future club announcement was not queued for all opted-in parents with devices';
  end if;
end $$;

-- Editing a published post or moving its scheduled time must not create a new event.
update public.club_announcements
set body='Edited content', published_at=now()+interval '3 hours'
where id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
do $$
begin
  if (select count(*) from public.parent_push_deliveries where source_type='announcement' and source_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') <> 3 then
    raise exception 'Editing an already-published announcement created duplicate deliveries';
  end if;
  if exists (
    select 1 from public.parent_push_deliveries
    where source_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
      and available_at < now()+interval '2 hours'
  ) then
    raise exception 'Pending announcement delivery did not follow the updated scheduled time';
  end if;
end $$;

-- Parent 303 loses their only device but remains opted in.
update public.parent_push_subscriptions set revoked_at=now() where parent_access_id=303;

-- An opted-in parent who registers a device after scheduling receives the future announcement.
insert into public.club_announcements(id,title,body,status,published_at,expires_at)
values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','Future after opt-in','Do not include in push','published',now()+interval '1 hour',now()+interval '2 hours');
do $$
begin
  if exists (select 1 from public.parent_push_deliveries where source_id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' and recipient_parent_id=303) then
    raise exception 'Parent without a device was queued before device registration';
  end if;
end $$;
insert into public.parent_push_subscriptions(parent_access_id,endpoint,p256dh,auth)
values (303,'https://fcm.googleapis.com/fcm/send/parent-303','CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC','CCCCCCCCCCCC')
on conflict (endpoint) do nothing;
do $$
begin
  if not exists (select 1 from public.parent_push_deliveries where source_type='announcement' and source_id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' and recipient_parent_id=303 and status='pending') then
    raise exception 'Registering a device did not queue the future announcement';
  end if;
end $$;

-- If a scheduled delivery was cancelled while no device existed, a renewed device reopens it.
update public.parent_push_deliveries set status='cancelled'
where source_id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' and recipient_parent_id=303;
update public.parent_push_subscriptions set revoked_at=now()
where parent_access_id=303;
insert into public.parent_push_subscriptions(parent_access_id,endpoint,p256dh,auth)
values (303,'https://fcm.googleapis.com/fcm/send/parent-303-new','DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD','DDDDDDDDDDDD')
on conflict (endpoint) do nothing;
do $$
begin
  if not exists (select 1 from public.parent_push_deliveries where source_id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' and recipient_parent_id=303 and status='pending') then
    raise exception 'Renewed device did not reopen a cancelled future delivery';
  end if;
end $$;

-- Device removal must not change the account-level opt-in.
update public.parent_push_subscriptions set revoked_at=now() where parent_access_id=101;
do $$
begin
  if (select enabled from public.parent_push_preferences where parent_access_id=101) is not true then
    raise exception 'Removing a device changed the parent account opt-in';
  end if;
end $$;

select 'parent push database integration tests passed' as result;
