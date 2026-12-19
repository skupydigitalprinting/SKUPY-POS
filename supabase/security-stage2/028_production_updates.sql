-- After 027. Progress snapshots never modify production.history or the single
-- completion photo for a step. Older clients continue to use those as before.
begin;
set local lock_timeout = '5s';

create table pos_security.production_updates (
  order_id uuid not null references pos_security.production on delete cascade,
  id uuid not null,
  step int not null check(step between 1 and 7),
  uploaded_at timestamptz not null default clock_timestamp(),
  uploaded_by uuid not null,
  uploader_name text,
  photo_source text not null check(photo_source in ('camera','gallery')),
  captured_at timestamptz,
  note text not null check(length(note)<=240),
  photo bytea not null,
  primary key(order_id,id),
  check((photo_source='camera')=(captured_at is not null)),
  check(octet_length(photo) between 300 and 300000 and
    substring(photo from 1 for 3)=decode('ffd8ff','hex') and
    substring(photo from octet_length(photo)-1)=decode('ffd9','hex'))
);
alter table pos_security.production_updates enable row level security;
revoke all on pos_security.production_updates from public,anon,authenticated,service_role;

-- Keep the queue and order list small. Fetch only the opened order's details.
-- A worker can see updates for the assigned current step only.
create function public.production_update_history(oid uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',u.id,'step',u.step,'at',u.uploaded_at,'note',u.note,
    'by',u.uploader_name,'source',u.photo_source,'takenAt',u.captured_at
  ) order by u.uploaded_at,u.id),'[]'::jsonb)
  from pos_security.production_updates u
  join pos_security.production p on p.order_id=u.order_id
  join pos_security.production_orders t on t.id=p.order_id
  where u.order_id=oid and p.customer_id is not distinct from t.customer_id
    and (pos_security.business_manager() or
      (t.cashier_id=pos_security.business_admin_id() and pos_security.business_book(t.book_id)) or
      (u.step=jsonb_array_length(p.history) and exists (
        select from pos_security.production_tasks q where q.id=oid
      )))
$$;

create function public.production_add_update(oid uuid,kind text,idx int,jpeg text,note text,
  source text,taken_at timestamptz,upload_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid;
  label text;
  t public.transactions;
  p pos_security.production;
  bytes bytea;
begin
  select a.id,a.name into actor,label from pos_security.pos_current_profile() a;
  if actor is null then raise insufficient_privilege; end if;
  if upload_id is null or idx is null or idx<1 or kind is null or jpeg is null or length(jpeg)>400000
    or length(note)>240 or source is null or source not in ('camera','gallery')
    or (source='camera') is distinct from (taken_at is not null)
    or not isfinite(taken_at) or taken_at>clock_timestamp()+interval '10 minutes'
    or taken_at<'2000-01-01'::timestamptz then raise invalid_parameter_value; end if;

  -- Serialize with assignment changes and final photos. Check the live task
  -- after obtaining the locks so a stale tab cannot post to another stage.
  select * into t from pos_security.production_orders where id=oid for update;
  if not found then raise insufficient_privilege; end if;
  select * into p from pos_security.production where order_id=oid for update;
  if not found or p.mode is distinct from kind or p.customer_id is distinct from t.customer_id
    or idx<>jsonb_array_length(p.history) or idx>=(case when kind='press' then 5 else 8 end)
  then raise exception 'Tahap tidak tersedia' using errcode='22023'; end if;
  if exists(select from public.production_profile() w where w.id=actor) then
    perform 1 from pos_security.production_tasks q where q.id=oid and q.worker=actor
      and q.mode=kind and jsonb_array_length(q.history)=idx for share;
    if not found then raise insufficient_privilege; end if;
  elsif (pos_security.business_manager() or
    (t.cashier_id=pos_security.business_admin_id() and pos_security.business_book(t.book_id))) is not true
  then raise insufficient_privilege; end if;

  bytes:=decode(jpeg,'base64');
  insert into pos_security.production_updates(order_id,id,step,photo,note,uploaded_by,uploader_name,photo_source,captured_at)
    values(oid,upload_id,idx,bytes,coalesce(note,''),actor,label,source,taken_at)
    on conflict (order_id,id) do nothing;
  if not found and not exists(
    select from pos_security.production_updates u where u.order_id=oid and u.id=upload_id
      and u.step=idx and u.uploaded_by=actor and u.photo=bytes and u.note=coalesce(production_add_update.note,'')
      and u.photo_source=source and u.captured_at is not distinct from taken_at
  ) then raise invalid_parameter_value; end if;
  return public.production_update_history(oid);
end $$;

-- Public summaries contain no account details, image bytes or file metadata.
create or replace function public.production_track(ticket uuid, picture int default null) returns jsonb
language sql stable security definer set search_path='' as $$
  select case when picture is not null then
    (select to_jsonb(replace(encode(photo,'base64'),chr(10),'')) from pos_security.production_photos
      where order_id=p.order_id and step=picture)
  else jsonb_build_object('mode',p.mode,'history',p.history,'invoice',t.invoice_no,
    'total',t.total,'paid',t.paid,'phone',s.phone,'shop',s.name,'updates',coalesce((
      select jsonb_agg(jsonb_build_object('id',u.id,'step',u.step,'at',u.uploaded_at,'note',u.note)
        order by u.uploaded_at,u.id)
      from pos_security.production_updates u where u.order_id=p.order_id
    ),'[]'::jsonb)) end
  from pos_security.production p join pos_security.production_orders t on t.id=p.order_id
  left join public.settings s on s.id=1
  where p.token=ticket and p.customer_id is not distinct from t.customer_id
$$;

create function public.production_update_photo(ticket uuid,photo_id uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select to_jsonb(replace(encode(u.photo,'base64'),chr(10),''))
  from pos_security.production p join pos_security.production_orders t on t.id=p.order_id
  join pos_security.production_updates u on u.order_id=p.order_id
  where p.token=ticket and p.customer_id is not distinct from t.customer_id and u.id=photo_id
$$;
revoke all on function public.production_add_update(uuid,text,int,text,text,text,timestamptz,uuid),
  public.production_update_history(uuid),public.production_update_photo(uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.production_add_update(uuid,text,int,text,text,text,timestamptz,uuid),
  public.production_update_history(uuid) to authenticated;
grant execute on function public.production_update_photo(uuid,uuid) to anon,authenticated;
notify pgrst,'reload schema';
commit;
