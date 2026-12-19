-- Web Push. Subscriptions and VAPID credentials never appear in public reads.
begin;
set local lock_timeout = '5s';

create table pos_security.push_keys (
  singleton boolean primary key default true check(singleton),
  keys jsonb not null
);
create table pos_security.push_devices (
  id uuid primary key default gen_random_uuid(),
  admin_id uuid not null references pos_security.production_staff(admin_id) on delete cascade,
  session_id uuid not null,
  subscription jsonb not null,
  test_at timestamptz,
  unique(session_id)
);
create unique index push_endpoint on pos_security.push_devices ((subscription->>'endpoint'));
create table pos_security.push_tickets (
  ticket uuid primary key default gen_random_uuid(),
  expires timestamptz not null default now()+interval '2 minutes'
);
create table pos_security.push_deliveries (
  id bigint generated always as identity primary key,
  device_id uuid not null references pos_security.push_devices on delete cascade,
  event_key text not null,
  attempts int not null default 1,
  next_try timestamptz not null default now()+interval '3 minutes',
  sent_at timestamptz,
  unique(device_id,event_key)
);
alter table pos_security.push_keys enable row level security;
alter table pos_security.push_devices enable row level security;
alter table pos_security.push_tickets enable row level security;
alter table pos_security.push_deliveries enable row level security;

create function public.production_push_keys(candidate jsonb default null) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if candidate is not null then
    if (candidate->>'publicKey' ~ '^[A-Za-z0-9_-]{87}$'
      and candidate->>'privateKey' ~ '^[A-Za-z0-9_-]{42,43}$') is not true then
      raise invalid_parameter_value;
    end if;
    insert into pos_security.push_keys(keys) values(candidate) on conflict do nothing;
  end if;
  return (select keys from pos_security.push_keys);
end $$;

create function public.production_device(sub jsonb, action text) returns boolean
language plpgsql security definer set search_path='' as $$
declare
  worker uuid:=(select id from public.production_profile());
  sid uuid:=(auth.jwt()->>'session_id')::uuid;
  endpoint text:=sub->>'endpoint';
  device jsonb;
begin
  if worker is null or sid is null then raise insufficient_privilege; end if;
  if (length(sub::text)<=4096 and length(endpoint)<=2000 and
    endpoint ~ '^https://(fcm[.]googleapis[.]com|web[.]push[.]apple[.]com|updates[.]push[.]services[.]mozilla[.]com|[a-z0-9-]+[.]notify[.]windows[.]com)/[!-~]+$'
    and sub#>>'{keys,auth}' ~ '^[a-zA-Z0-9_-]{22}$'
    and sub#>>'{keys,p256dh}' ~ '^[a-zA-Z0-9_-]{87}$') is not true then raise invalid_parameter_value; end if;
  device:=jsonb_build_object('endpoint',endpoint,'keys',sub->'keys');
  if action='enable' then
    -- Only the browser holding the exact subscription can rebind its device.
    delete from pos_security.push_devices where (subscription=device and session_id<>sid)
      or (session_id=sid and subscription<>device);
    insert into pos_security.push_devices(session_id,admin_id,subscription) values(sid,worker,device)
      on conflict(session_id) do nothing;
  elsif action='disable' then
    delete from pos_security.push_devices where admin_id=worker and subscription=device;
  elsif action='test' then
    update pos_security.push_devices set test_at=clock_timestamp()
      where admin_id=worker and session_id=sid and subscription=device
      and (test_at is null or test_at<now()-interval '1 minute');
    return found;
  elsif action='status' then
    return exists(select from pos_security.push_devices where admin_id=worker and session_id=sid and subscription=device);
  else raise invalid_parameter_value;
  end if;
  return true;
end $$;

-- Re-evaluate current permissions and work on each dispatch, including retries.
create view pos_security.push_eligible as
   select d.id device_id,d.admin_id,d.test_at,s.division
   from pos_security.push_devices d
   join pos_security.production_staff s using(admin_id)
   join pos_security.user_access u using(admin_id)
   join auth.sessions a on a.id=d.session_id and a.user_id=u.auth_user_id
   where u.active and u.role='staff' and u.reset_operation is null
     and a.created_at>u.sessions_valid_after and (a.not_after is null or a.not_after>now());

create function public.production_push_coverage() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if pos_security.business_owner() is not true then raise insufficient_privilege; end if;
  return (select coalesce(jsonb_agg(distinct admin_id),'[]') from pos_security.push_eligible);
end $$;

create view pos_security.push_pending as
 with eligible as (select * from pos_security.push_eligible), work as (
   select e.device_id,e.admin_id,p.order_id,k.stage,d.deadline,
     case when k.stage='Desain' then extract(epoch from da.assigned_at) end assigned,
     case when d.deadline<=now() then 'late'
       when d.deadline<=now()+interval '2 hours' then 'soon'
       when d.deadline<=now()+interval '24 hours' then 'day' else 'new' end kind
   from eligible e join public.admin_book_access x on x.admin_id=e.admin_id
   join public.books b on b.id=x.book_id and b.is_active and b.deleted_at is null
   join pos_security.production_orders t on t.book_id=b.id
   join pos_security.production p on p.order_id=t.id and t.customer_id is not distinct from p.customer_id
   left join pos_security.design_assignments da on da.order_id=t.id
   left join pos_security.production_deadlines d on d.order_id=t.id
   cross join lateral (select (case p.mode
     when 'press' then array['Desain','Cetak','Press','Selesai']
     when 'jersey' then array['Desain','Cetak','Press','Cutting','Jahit','Finishing','Selesai']
     end)[jsonb_array_length(p.history)] as stage) k
   where (k.stage<>'Desain' or da.designer_id=e.admin_id)
     and k.stage=any(case when e.division='Cutting + Jahit' then array['Cutting','Jahit'] else array[e.division] end)
 ), events as (
   select device_id,admin_id,order_id,stage,deadline,kind,
     concat_ws('/',order_id,stage,assigned,extract(epoch from deadline),kind) event_key from work
   union all
   select device_id,admin_id,null,division,null,'test','test/'||extract(epoch from test_at)
     from eligible where test_at>now()-interval '10 minutes'
 )
 select e.* from events e left join pos_security.push_deliveries r using(device_id,event_key)
 where r.id is null or (r.sent_at is null and r.attempts<5 and r.next_try<=now());

create function public.production_push_claim(ticket_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare jobs jsonb;
begin
  delete from pos_security.push_tickets where ticket=ticket_id and expires>now();
  if not found then return null; end if;
  with batch as materialized (
      select * from pos_security.push_pending
      order by (kind='test') desc,deadline nulls last,device_id,event_key limit 20
    ), leased as (
      insert into pos_security.push_deliveries as q(device_id,event_key)
      select device_id,event_key from batch
      on conflict(device_id,event_key) do update set attempts=q.attempts+1,next_try=now()+interval '3 minutes'
        where q.sent_at is null and q.attempts<5 and q.next_try<=now()
      returning id,device_id,event_key,attempts
    )
    select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'attempt',l.attempts,'subscription',d.subscription,
      'stage',b.stage,'order',b.order_id,'kind',b.kind,'deadline',pos_security.deadline_wib(b.deadline))),'[]')
    into jobs from leased l join batch b using(device_id,event_key) join pos_security.push_devices d on d.id=l.device_id;
  return jobs;
end $$;

create function public.production_push_ack(results jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare item record;
begin
  for item in select * from jsonb_to_recordset(results) as r(id bigint,attempt int,status text) loop
    if item.status='expired' then
      delete from pos_security.push_devices where id in
        (select device_id from pos_security.push_deliveries where id=item.id and attempts=item.attempt and sent_at is null);
    else
      update pos_security.push_deliveries set sent_at=case when item.status='sent' then now() end,
        next_try=now() + interval '1 minute' * power(2,attempts-1)
      where id=item.id and attempts=item.attempt and sent_at is null;
    end if;
  end loop;
end $$;

revoke all on pos_security.push_eligible,pos_security.push_pending,pos_security.push_devices,pos_security.push_deliveries,
  pos_security.push_keys,pos_security.push_tickets from public,anon,authenticated,service_role;
revoke all on function public.production_push_coverage(),public.production_device(jsonb,text),public.production_push_keys(jsonb),
  public.production_push_claim(uuid),public.production_push_ack(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.production_push_coverage(),public.production_device(jsonb,text) to authenticated;
grant execute on function public.production_push_keys(jsonb),public.production_push_claim(uuid),
  public.production_push_ack(jsonb) to service_role;
notify pgrst, 'reload schema';
commit;
