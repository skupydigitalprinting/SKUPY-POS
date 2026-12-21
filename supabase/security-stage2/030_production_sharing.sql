-- After 029. Existing tickets keep their identity and full history. New sales
-- have no public capability until explicit opt-in, including older POS builds.
begin;
set local lock_timeout = '5s';
alter table pos_security.production
  alter column token drop not null, alter column token drop default,
  add column shared_from int not null default 0;

-- An in-progress upload can precede activation within the very same stage.
-- Mark it at insertion under the existing production row lock, not by time.
alter table pos_security.production_updates add column internal_only boolean not null default false;
create function pos_security.production_update_visibility() returns trigger
language plpgsql set search_path='' as $$
begin
  select p.token is null into strict new.internal_only
    from pos_security.production p where p.order_id=new.order_id for update;
  return new;
end $$;
revoke all on function pos_security.production_update_visibility() from public,anon,authenticated,service_role;
create trigger production_update_visibility before insert on pos_security.production_updates
  for each row execute function pos_security.production_update_visibility();

do $patch$
declare
  def text:=pg_get_functiondef('public.pos_checkout(uuid,jsonb)'::regprocedure);
  keys text:=$keys$'productionDeadline','productionMode')$keys$;
  replay text:='IF op.result IS NOT NULL THEN RETURN public.pos_checkout_status(p_operation_id); END IF;';
begin
  if (length(def)-length(replace(def,keys,'')))<>length(keys)
    or (length(def)-length(replace(def,replay,'')))<>length(replay)
    or position('shareProgress' in def)>0 then raise exception 'Unexpected checkout definition'; end if;
  def:=replace(def,keys,$new$'productionDeadline','productionMode','shareProgress')$new$);
  execute replace(def,replay,replay || $check$
    IF p_request ? 'shareProgress' AND jsonb_typeof(p_request->'shareProgress') <> 'boolean' THEN
      RAISE EXCEPTION 'Pilihan progres tidak valid' USING ERRCODE='22023';
    END IF;
  $check$);
end $patch$;

create or replace function pos_security.reserve_checkout_tracking() returns trigger
language plpgsql set search_path='' as $$
begin
  insert into pos_security.production(order_id,customer_id,mode,token)
    values ((new.result->>'id')::uuid,(new.result->>'customer_id')::uuid,new.request->>'productionMode',
      case when new.request->'shareProgress'='true'::jsonb then gen_random_uuid() end);
  return new;
end $$;

create or replace function public.production_list(ids uuid[]) returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_object_agg(p.order_id,jsonb_build_object(
    'mode',p.mode,'history',p.history,
    'shared',p.token is not null,'available',p.customer_id is not distinct from t.customer_id,
    'token',case when p.customer_id is not distinct from t.customer_id then p.token end,
    'photos',coalesce((
      select jsonb_object_agg(f.step,jsonb_build_object(
        'by',f.uploader_name,'source',f.photo_source,'takenAt',f.captured_at))
      from pos_security.production_photos f
      where f.order_id=p.order_id and f.uploaded_by is not null
        and p.customer_id is not distinct from t.customer_id
    ),'{}'::jsonb)
  )),'{}'::jsonb)
  from pos_security.production p join pos_security.production_orders t on t.id=p.order_id
  where t.id=any(ids) and (pos_security.business_manager() or
    (t.cashier_id=pos_security.business_admin_id() and pos_security.business_book(t.book_id)))
$$;

create or replace function public.production_queue() returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('division',w.division,'hasBook',exists(
   select from public.admin_book_access x join public.books b on b.id=x.book_id
   where x.admin_id=w.id and b.is_active and b.deleted_at is null),
   'jobs',(select coalesce(jsonb_agg(jsonb_build_object('id',q.id,'invoiceNo',q.invoice_no,
   'shared',p.token is not null,'deadline',pos_security.deadline_wib(d.deadline),'customer',q.customer,'mode',q.mode,'history',q.history,'items',
   (select jsonb_agg(jsonb_build_object('name',item->>'name','qty',item->>'qty','unit',item->>'unit'))
    from jsonb_array_elements(case when jsonb_typeof(q.items)='array' then q.items else '[]' end) item))
   order by d.deadline nulls last,q.history->-1->>'at',q.invoice_no),'[]')
   from pos_security.production_tasks q join pos_security.production p on p.order_id=q.id left join pos_security.production_deadlines d on d.order_id=q.id))
 from public.production_profile() w
$$;

-- Design credit follows the completed stage even if a private task needed no photo.
create or replace view pos_security.design_work as
 select t.id as order_id,t.book_id,t.cashier_id,coalesce(f.operator_id,d.designer_id) as designer_id,
   case when jsonb_array_length(p.history)>1 then ((p.history->1->>'at')::timestamptz at time zone 'Asia/Jakarta')::date end as finished
 from pos_security.production_orders t
 left join pos_security.design_assignments d on d.order_id=t.id
 left join pos_security.production p on p.order_id=t.id
 left join pos_security.production_photos f on f.order_id=p.order_id and f.step=1
 where (d.order_id is not null or f.operator_id is not null)
   and (p.order_id is null or p.customer_id is not distinct from t.customer_id);

create or replace function public.production_track(ticket uuid, picture int default null) returns jsonb
language sql stable security definer set search_path='' as $$
  select case when picture is not null then
    (select to_jsonb(replace(encode(photo,'base64'),chr(10),'')) from pos_security.production_photos
      where order_id=p.order_id and step=picture and picture>=p.shared_from)
  else jsonb_build_object('mode',p.mode,'history',case when p.shared_from=0 then p.history else (
    select jsonb_agg(case when n<=p.shared_from then jsonb_build_object('at',entry->'at','photo',false)
      else entry end order by n) from jsonb_array_elements(p.history) with ordinality as h(entry,n)
  ) end,'invoice',t.invoice_no,
    'total',t.total,'paid',t.paid,'phone',s.phone,'shop',s.name,'updates',coalesce((
      select jsonb_agg(jsonb_build_object('id',u.id,'step',u.step,'at',u.uploaded_at,'note',u.note)
        order by u.uploaded_at,u.id)
      from pos_security.production_updates u where u.order_id=p.order_id and not u.internal_only
    ),'[]'::jsonb)) end
  from pos_security.production p join pos_security.production_orders t on t.id=p.order_id
  left join public.settings s on s.id=1
  where p.token=ticket and p.customer_id is not distinct from t.customer_id
$$;

create or replace function public.production_update_photo(ticket uuid,photo_id uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select to_jsonb(replace(encode(u.photo,'base64'),chr(10),''))
  from pos_security.production p join pos_security.production_orders t on t.id=p.order_id
  join pos_security.production_updates u on u.order_id=p.order_id
  where p.token=ticket and p.customer_id is not distinct from t.customer_id and u.id=photo_id
    and not u.internal_only
$$;

-- Activation is one-way and idempotent. Serialize with uploads and re-check
-- the invoice and the step after acquiring the same locks as photo updates.
create function public.production_enable_sharing(oid uuid,expected_invoice text,expected_customer uuid,expected_step int)
returns jsonb language plpgsql security definer set search_path='' as $$
declare t public.transactions; p pos_security.production;
begin
  if pos_security.business_manager() is not true then raise insufficient_privilege; end if;
  select * into t from pos_security.production_orders where id=oid for update;
  if not found or t.invoice_no is distinct from expected_invoice or t.customer_id is distinct from expected_customer
    then raise insufficient_privilege; end if;
  insert into pos_security.production(order_id,customer_id) values(oid,t.customer_id) on conflict do nothing;
  select * into strict p from pos_security.production where order_id=oid for update;
  if p.customer_id is distinct from t.customer_id or jsonb_array_length(p.history) is distinct from expected_step
    then raise serialization_failure; end if;
  update pos_security.production set token=gen_random_uuid(),shared_from=expected_step
    where order_id=oid and token is null;
  return public.production_list(array[oid])->(oid::text);
end $$;

-- A private upload from a stale tab must never silently become public.
create function public.production_save_internal(oid uuid,kind text,idx int,jpeg text,note text,
  source text,taken_at timestamptz,upload_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare t public.transactions; p pos_security.production; actor uuid; worker boolean;
begin
  select a.id into actor from pos_security.pos_current_profile() a;
  if actor is null or kind is null or kind not in ('jersey','press') or length(note)>240
    then raise invalid_parameter_value; end if;
  select * into t from pos_security.production_orders where id=oid for update;
  if not found then raise insufficient_privilege; end if;
  worker:=exists(select from public.production_profile() w where w.id=actor);
  if not worker then
    if (pos_security.business_manager() or
      (t.cashier_id=actor and pos_security.business_book(t.book_id))) is not true then raise insufficient_privilege; end if;
    if idx=0 then
      insert into pos_security.production as old(order_id,customer_id,mode) values(oid,t.customer_id,kind)
        on conflict(order_id) do update set mode=excluded.mode
          where old.mode is null and old.token is null and old.customer_id is not distinct from excluded.customer_id;
    end if;
  end if;
  select * into p from pos_security.production where order_id=oid for update;
  if not found or p.token is not null or p.customer_id is distinct from t.customer_id
    or p.mode is distinct from kind or idx is distinct from jsonb_array_length(p.history)
    or idx >= (case when kind='press' then 5 else 8 end) then raise serialization_failure; end if;
  if worker and not exists(select from pos_security.production_tasks q where q.id=oid and q.worker=actor)
    then raise insufficient_privilege; end if;
  if upload_id is not null then
    return public.production_add_update(oid,kind,idx,jpeg,note,source,taken_at,upload_id);
  elsif jpeg is not null then
    return public.production_record_photo(oid,kind,idx,jpeg,note,source,taken_at);
  end if;
  if source is not null or taken_at is not null then raise invalid_parameter_value; end if;
  update pos_security.production set history=history || jsonb_build_array(
    jsonb_build_object('at',clock_timestamp(),'note',note,'photo',false)) where order_id=oid;
  if worker then return 'true'::jsonb; end if;
  return public.production_list(array[oid])->(oid::text);
end $$;

-- Private history is accessible to the same POS users as production_list.
create function public.production_private_photo(oid uuid,idx int,photo_id uuid) returns text
language plpgsql stable security definer set search_path='' as $$
declare bytes bytea;
begin
  if not exists(select from pos_security.production_orders t join pos_security.production p on t.id=p.order_id
    where t.id=oid and p.customer_id is not distinct from t.customer_id and (pos_security.business_manager()
      or (t.cashier_id=pos_security.business_admin_id() and pos_security.business_book(t.book_id))))
    then raise insufficient_privilege; end if;
  if photo_id is not null then
    select photo into bytes from pos_security.production_updates where order_id=oid and id=photo_id;
  else
    select photo into bytes from pos_security.production_photos where order_id=oid and step=idx;
  end if;
  return replace(encode(bytes,'base64'),chr(10),'');
end $$;
revoke all on function public.production_enable_sharing(uuid,text,uuid,int),
  public.production_save_internal(uuid,text,int,text,text,text,timestamptz,uuid),
  public.production_private_photo(uuid,int,uuid) from public,anon,authenticated,service_role;
grant execute on function public.production_enable_sharing(uuid,text,uuid,int),
  public.production_save_internal(uuid,text,int,text,text,text,timestamptz,uuid),
  public.production_private_photo(uuid,int,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
