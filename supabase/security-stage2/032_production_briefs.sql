-- Internal PO instructions never enter transactions, tracking history or photo storage.
begin;
set local lock_timeout='4s';
create table pos_security.production_briefs (
  order_id uuid primary key references public.transactions(id) on delete cascade,
  customer_id uuid,
  po text not null check(char_length(po)<=120),
  note text not null check(char_length(note)<=2000),
  photos text[] not null check(cardinality(photos)<=3),
  revision int not null default 1 check(revision>0)
);
alter table pos_security.production_briefs enable row level security;
revoke all on pos_security.production_briefs from public,anon,authenticated,service_role;

-- A worker needs the CURRENT task (including book, stage and assigned designer).
-- Re-check even on a poll that would otherwise return "unchanged".
create function public.production_read_brief(oid uuid,known_revision int default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare b pos_security.production_briefs; customer uuid;
begin
  select t.customer_id into customer from pos_security.production_orders t
    left join pos_security.production p on p.order_id=t.id
    where t.id=oid and (p.order_id is null or p.customer_id is not distinct from t.customer_id)
      and (pos_security.business_manager() or
        (t.cashier_id=pos_security.business_admin_id() and pos_security.business_book(t.book_id))
        or exists(select from pos_security.production_tasks q where q.id=t.id));
  if not found then raise insufficient_privilege; end if;
  select * into b from pos_security.production_briefs where order_id=oid;
  if found and b.customer_id is distinct from customer then raise insufficient_privilege; end if;
  if known_revision=coalesce(b.revision,0) then return jsonb_build_object('unchanged',true); end if;
  return jsonb_build_object('revision',coalesce(b.revision,0),'brief',jsonb_build_object(
    'po',coalesce(b.po,''),'note',coalesce(b.note,''),'photos',coalesce(b.photos,array[]::text[])));
end $$;

create function public.production_save_brief(oid uuid,expected_revision int,body jsonb) returns int
language plpgsql security definer set search_path='' as $$
declare customer uuid; photo jsonb; bytes bytea; pics text[]:='{}'; rev int;
begin
  select t.customer_id into customer from pos_security.production_orders t
    where t.id=oid and (pos_security.business_manager() or
      (t.cashier_id=pos_security.business_admin_id() and pos_security.business_book(t.book_id)))
    for update of t;
  if not found or exists(select from pos_security.production p where p.order_id=oid
    and p.customer_id is distinct from customer) then raise insufficient_privilege; end if;
  select revision into rev from pos_security.production_briefs where order_id=oid for update;
  if expected_revision is distinct from coalesce(rev,0) then raise serialization_failure; end if;
  if jsonb_typeof(body) is distinct from 'object'
    or jsonb_typeof(body->'po') is distinct from 'string' or length(body->>'po')>120
    or jsonb_typeof(body->'note') is distinct from 'string' or length(body->>'note')>2000
    or jsonb_typeof(body->'photos') is distinct from 'array'
    or (body-'po'-'note'-'photos')<>'{}'::jsonb then raise invalid_parameter_value; end if;
  if jsonb_array_length(body->'photos')>3 then raise invalid_parameter_value; end if;
  for photo in select value from jsonb_array_elements(body->'photos') loop
    if jsonb_typeof(photo)<>'string' or length(photo#>>'{}')>400000 then raise invalid_parameter_value; end if;
    begin
      bytes:=decode(photo#>>'{}','base64');
    exception when data_exception then raise invalid_parameter_value; end;
    if octet_length(bytes) not between 300 and 300000 or substring(bytes from 1 for 3)<>decode('ffd8ff','hex')
      or substring(bytes from octet_length(bytes)-1)<>decode('ffd9','hex') then raise invalid_parameter_value; end if;
    pics:=array_append(pics,photo#>>'{}');
  end loop;
  insert into pos_security.production_briefs as b (order_id,customer_id,po,note,photos)
    values (oid,customer,btrim(body->>'po'),btrim(body->>'note'),pics)
    on conflict(order_id) do update set po=excluded.po,note=excluded.note,photos=excluded.photos,revision=b.revision+1
    where b.customer_id is not distinct from excluded.customer_id and b.revision=expected_revision
    returning revision into rev;
  if not found then raise serialization_failure; end if;
  return rev;
end $$;
revoke all on function public.production_read_brief(uuid,int),public.production_save_brief(uuid,int,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.production_read_brief(uuid,int),public.production_save_brief(uuid,int,jsonb) to authenticated;

-- Attach to the same atomic checkout and its existing actor-only retry record.
-- A replay returns the receipt before this block and never overwrites later edits.
do $patch$
declare
  def text:=pg_get_functiondef('public.pos_checkout(uuid,jsonb)'::regprocedure);
  keys text:=$keys$'productionMode','shareProgress')$keys$;
  receipt text:='UPDATE pos_security.checkout_operations SET result=to_jsonb(t) WHERE operation_id=p_operation_id;';
begin
  if length(def)-length(replace(def,keys,''))<>length(keys)
    or length(def)-length(replace(def,receipt,''))<>length(receipt)
    or position('productionBrief' in def)>0 then raise exception 'Unexpected checkout definition'; end if;
  def:=replace(def,keys,$new$'productionMode','shareProgress','productionBrief')$new$);
  execute replace(def,receipt,$save$
    IF p_request ? 'productionBrief' THEN
      PERFORM public.production_save_brief(t.id,0,p_request->'productionBrief');
    END IF;
  $save$ || receipt);
end $patch$;

-- Queue and overview never download the attachment bytes.
create or replace function public.production_overview(ids uuid[]) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('jobs',public.production_list(ids),'designers',coalesce((
    select jsonb_object_agg(w.order_id,jsonb_build_object('id',a.id,'name',a.name))
    from pos_security.design_work w join public.admins a on a.id=w.designer_id
    where w.order_id=any(ids) and (pos_security.business_manager() or
      (w.cashier_id=pos_security.business_admin_id() and pos_security.business_book(w.book_id)))
  ),'{}'::jsonb),'briefs',coalesce((
    select jsonb_object_agg(t.id,jsonb_build_object('po',b.po,'note',left(b.note,140),'photoCount',cardinality(b.photos)))
    from pos_security.production_orders t join pos_security.production_briefs b on b.order_id=t.id
    left join pos_security.production p on p.order_id=t.id
    where t.id=any(ids) and b.customer_id is not distinct from t.customer_id
      and (p.order_id is null or p.customer_id is not distinct from t.customer_id)
      and (pos_security.business_manager() or
        (t.cashier_id=pos_security.business_admin_id() and pos_security.business_book(t.book_id)))
  ),'{}'::jsonb),'deadlines',coalesce((
    select jsonb_object_agg(t.id,pos_security.deadline_wib(d.deadline))
    from pos_security.production_orders t join pos_security.production_deadlines d on d.order_id=t.id
    where t.id=any(ids) and (pos_security.business_manager() or
      (t.cashier_id=pos_security.business_admin_id() and pos_security.business_book(t.book_id)))
  ),'{}'::jsonb))
$$;

create or replace function public.production_queue() returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('division',w.division,'hasBook',exists(
   select from public.admin_book_access x join public.books b on b.id=x.book_id
   where x.admin_id=w.id and b.is_active and b.deleted_at is null),
   'jobs',(select coalesce(jsonb_agg(jsonb_build_object('id',q.id,'invoiceNo',q.invoice_no,
   'brief',case when b.order_id is not null then jsonb_build_object('po',b.po,'note',left(b.note,140),
     'photoCount',cardinality(b.photos)) end,
   'shared',p.token is not null,'deadline',pos_security.deadline_wib(d.deadline),'customer',q.customer,'mode',q.mode,'history',q.history,'items',
   (select jsonb_agg(jsonb_build_object('name',item->>'name','qty',item->>'qty','unit',item->>'unit'))
    from jsonb_array_elements(case when jsonb_typeof(q.items)='array' then q.items else '[]' end) item))
   order by d.deadline nulls last,q.history->-1->>'at',q.invoice_no),'[]')
   from pos_security.production_tasks q join pos_security.production p on p.order_id=q.id left join pos_security.production_deadlines d on d.order_id=q.id
   left join pos_security.production_briefs b on b.order_id=q.id and b.customer_id is not distinct from p.customer_id))
 from public.production_profile() w
$$;

notify pgrst,'reload schema';
commit;
