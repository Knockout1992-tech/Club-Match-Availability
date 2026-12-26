-- Add Admin push delivery for Club Communications.
-- Coach push remains on coach_notification_outbox; dashboard delivery remains independent.

create or replace function public.queue_club_communication_coach_push()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
    v_event_key text;
    v_dashboard_event_id uuid;
begin
    if new.status <> 'published'
       or new.published_at is null
       or new.published_at > now()
       or (tg_op = 'UPDATE' and old.status = 'published') then
        return new;
    end if;

    v_event_key := 'club-communication-published:' || new.id::text;

    -- Existing Coach push route. It is preference-gated by the Coach dispatcher.
    insert into public.coach_notification_outbox
        (event_key, dedupe_key, event_kind, source_type, source_id,
         event_title, event_date, event_type, age_group_ids)
    values
        (v_event_key, v_event_key, 'published', 'club_communication',
         0, new.title, null, 'communication', '{}'::bigint[])
    on conflict (dedupe_key) do nothing;

    if exists (
        select 1 from public.notification_rules
         where rule_key='coach_club_communication_published' and enabled
    ) then
        insert into public.notification_events
            (rule_key,source_type,source_id,event_key,milestone_key,title,body,payload,
             status,scheduled_for,group_key)
        values
            ('coach_club_communication_published','club_communication',new.id::text,
             'club-communication-dashboard:' || new.id::text,'published',
             'New club communication',new.title,
             jsonb_build_object('communication_id',new.id,'destination','club-communications'),
             'dispatched',now(),'club-communication:' || new.id::text)
        on conflict (event_key) do nothing;

        select id into v_dashboard_event_id
          from public.notification_events
         where event_key='club-communication-dashboard:' || new.id::text;

        -- Keep the existing Coach Notification Centre delivery.
        insert into public.notification_deliveries
            (event_id,recipient_role,recipient_id,channel,status,scheduled_for,sent_at,dedupe_key)
        select v_dashboard_event_id,'coach',ura.person_id,'dashboard','sent',now(),now(),
               v_dashboard_event_id::text || ':coach:' || ura.person_id || ':dashboard'
          from public.user_role_assignments ura
         where ura.role_key='coach'
           and v_dashboard_event_id is not null
        on conflict (dedupe_key) do nothing;

        -- Add Admin push deliveries. The role-push trigger dispatches these
        -- through role_push_dispatch, which checks each Admin's push settings
        -- and active device subscriptions before sending.
        insert into public.notification_deliveries
            (event_id,recipient_role,recipient_id,installation_id,channel,status,scheduled_for,dedupe_key)
        select v_dashboard_event_id,'admin',ura.person_id,'','push','queued',now(),
               v_dashboard_event_id::text || ':admin:' || ura.person_id || ':push'
          from public.user_role_assignments ura
         where ura.role_key='admin'
           and v_dashboard_event_id is not null
        on conflict (dedupe_key) do nothing;
    end if;

    return new;
end;
$function$;
