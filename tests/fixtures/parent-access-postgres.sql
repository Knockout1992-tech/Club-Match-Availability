create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create role authenticator login password 'authenticator-test-password' noinherit;
grant anon, authenticated, service_role to authenticator;
grant usage on schema public to anon, authenticated, service_role;

create table public.match_parent_access (
  id bigint primary key,
  parent_name text not null,
  normalised_name text not null unique,
  pin_salt text not null,
  pin_hash text not null,
  failed_attempts integer not null default 0,
  locked_until timestamptz,
  verification_status text not null default 'verified',
  last_activity_at timestamptz
);
create table public.match_parent_families (
  id bigint primary key,
  created_by_parent_id bigint not null references public.match_parent_access(id)
);
create table public.match_parent_family_members (
  family_id bigint not null references public.match_parent_families(id),
  parent_access_id bigint primary key,
  joined_at timestamptz not null default now(),
  constraint match_parent_family_members_parent_access_id_fkey
    foreign key (parent_access_id) references public.match_parent_access(id)
);
create table public.match_parent_family_invitations (
  id bigint primary key,
  family_id bigint not null references public.match_parent_families(id),
  invited_by_parent_id bigint not null references public.match_parent_access(id),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  revoked_at timestamptz
);
create table public.match_submissions (
  id bigint primary key,
  fixture_id bigint not null,
  parent_name text not null,
  family_id bigint,
  last_updated_by_parent_id bigint,
  updated_at timestamptz not null default now()
);
create table public.match_availability (
  id bigint primary key,
  submission_id bigint not null references public.match_submissions(id),
  child_name text not null,
  age_group_id bigint not null,
  school_year text,
  availability text not null,
  updated_at timestamptz not null default now()
);
create table public.system_admin_audit_log (
  id bigserial primary key,
  source_system text,
  severity text,
  event_type text,
  outcome text,
  actor_type text,
  actor_reference text,
  details jsonb
);

create function public.verify_parent_pin_attempt(p_parent_access_id bigint, p_supplied_hash text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare stored_hash text;
begin
  select pin_hash into stored_hash from public.match_parent_access where id = p_parent_access_id;
  if stored_hash is null or stored_hash <> p_supplied_hash then
    return jsonb_build_object('ok', false, 'reason', 'incorrect_pin');
  end if;
  return jsonb_build_object('ok', true, 'verification_status', 'verified');
end;
$$;

grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
grant execute on function public.verify_parent_pin_attempt(bigint,text) to service_role;

insert into public.match_parent_access(id,parent_name,normalised_name,pin_salt,pin_hash)
values
 (101,'Parent One','parent one','MDEyMzQ1Njc4OWFiY2RlZg==','0ab30096b0aaff88e02ebc3392619cc86ee6ecf846afe2356df46633e6560d19'),
 (202,'Parent Two','parent two','MDEyMzQ1Njc4OWFiY2RlZg==','8bb58866ecb90d7dfcb933dd5e443f66f4526ed47452bdd0533548b9dd27f890'),
 (303,'Parent One','parent one duplicate','MDEyMzQ1Njc4OWFiY2RlZg==','0ab30096b0aaff88e02ebc3392619cc86ee6ecf846afe2356df46633e6560d19');
insert into public.match_parent_families(id,created_by_parent_id) values (1001,101),(2002,202);
insert into public.match_parent_family_members(family_id,parent_access_id,joined_at)
values (1001,101,'2026-01-01T00:00:00Z'),(2002,202,'2026-01-02T00:00:00Z');
insert into public.match_submissions(id,fixture_id,parent_name,family_id,last_updated_by_parent_id,updated_at)
values
 (7001,99,'Parent One',null,101,'2026-01-01T00:00:00Z'),
 (7002,99,'Parent One',null,303,'2026-01-02T00:00:00Z');
insert into public.match_availability(id,submission_id,child_name,age_group_id,school_year,availability)
values (8001,7001,'Child One',1,'5','yes'),(8002,7002,'Other Parent Child',1,'6','no');
notify pgrst, 'reload schema';

-- Minimal real Parent Home request-path schema. All records are disposable fixtures.
alter table public.match_parent_access
  add column rejected_name_reviewed_at timestamptz,
  add column review_blocked_at timestamptz,
  add column review_block_reason text,
  add column review_register_id bigint;
create table public.match_parent_registration_name_clearances (
  id bigint primary key,
  normalised_name text not null,
  expires_at timestamptz not null,
  consumed_at timestamptz
);
create table public.match_parent_rejected_register (
  id bigint primary key,
  parent_name text not null,
  reason text not null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.match_submissions
  add column submitted_at timestamptz,
  add column edit_lock_expires_at timestamptz,
  add column edit_token_hash text;
create table public.match_parent_saved_children (
  id bigint primary key,
  child_name text not null,
  age_group_id bigint not null,
  school_year text,
  owner_parent_id bigint not null references public.match_parent_access(id),
  family_id bigint,
  active boolean not null default true
);
create table public.age_groups (
  id bigint primary key,
  age_group text not null,
  display_name text not null,
  sort_order integer not null default 1,
  active boolean not null default true
);
create table public.match_fixtures (
  id bigint primary key,
  opposition text not null,
  fixture_date date not null,
  fixture_type text,
  kick_off_time time,
  venue text,
  venue_address text,
  response_deadline timestamptz,
  status text not null,
  public_token_encrypted text,
  public_token_hash text
);
create table public.match_fixture_age_groups (
  fixture_id bigint not null references public.match_fixtures(id),
  age_group_id bigint not null references public.age_groups(id),
  primary key(fixture_id,age_group_id)
);
create table public.seasons (
  id bigint primary key,
  is_current boolean not null default false
);
create table public.season_planner_events (
  id bigint primary key,
  season_id bigint not null references public.seasons(id),
  age_group_id bigint not null references public.age_groups(id),
  event_date date not null,
  event_type text not null,
  title text not null,
  start_time time,
  end_time time,
  venue text,
  match_location text,
  opposition text,
  notes text,
  availability_enabled boolean not null default false
);
create table public.season_event_fixture_links (
  event_id bigint primary key references public.season_planner_events(id),
  fixture_id bigint not null references public.match_fixtures(id)
);
create table public.club_announcements (
  id uuid primary key,
  title text not null,
  body text not null,
  status text not null,
  priority text,
  pinned boolean not null default false,
  published_at timestamptz,
  expires_at timestamptz,
  archived_at timestamptz
);
create table public.club_announcement_reads (
  announcement_id uuid not null references public.club_announcements(id),
  parent_access_id bigint not null references public.match_parent_access(id),
  read_at timestamptz,
  primary key(announcement_id,parent_access_id)
);
create table public.club_announcement_attachments (
  id bigint primary key,
  announcement_id uuid not null references public.club_announcements(id),
  file_name text not null,
  content_type text,
  file_size bigint,
  storage_path text not null,
  created_at timestamptz not null default now()
);
insert into public.age_groups(id,age_group,display_name,sort_order,active)
values (1,'U11','Under 11',1,true);
insert into public.match_fixtures(id,opposition,fixture_date,fixture_type,status)
values (55,'Isolated test fixture','2099-01-01','home','open');
insert into public.match_fixture_age_groups(fixture_id,age_group_id) values (55,1);
insert into public.match_submissions(id,fixture_id,parent_name,family_id,last_updated_by_parent_id,updated_at,submitted_at)
values
 (7101,55,'Parent One',null,101,'2026-01-01T00:00:00Z','2026-01-01T00:00:00Z'),
 (7102,55,'Parent One',null,303,'2026-01-02T00:00:00Z','2026-01-02T00:00:00Z'),
 (7103,55,'Parent Two',2002,202,'2026-01-03T00:00:00Z','2026-01-03T00:00:00Z');
insert into public.match_availability(id,submission_id,child_name,age_group_id,school_year,availability)
values
 (8101,7101,'Child One',1,'5','yes'),
 (8102,7102,'Child Two Same Name',1,'6','no'),
 (8103,7103,'Child Two',1,'6','yes');
insert into public.match_submissions(id,fixture_id,parent_name,family_id,last_updated_by_parent_id,updated_at,submitted_at)
values
 (7201,99,'Parent One',null,101,'2026-01-04T00:00:00Z','2026-01-04T00:00:00Z'),
 (7202,99,'Parent One',null,303,'2026-01-05T00:00:00Z','2026-01-05T00:00:00Z');
insert into public.match_submissions(id,fixture_id,parent_name,family_id,last_updated_by_parent_id,updated_at,submitted_at)
values
 (7301,100,'Parent One',1001,101,'2026-01-06T00:00:00Z','2026-01-06T00:00:00Z'),
 (7302,100,'Parent One',null,303,'2026-01-07T00:00:00Z','2026-01-07T00:00:00Z');
grant select, insert, update, delete on all tables in schema public to service_role;
notify pgrst, 'reload schema';
