-- Internal production targets. The wire format is minute precision in Jakarta.
begin;
set local lock_timeout = '5s';
create table pos_security.production_deadlines (
  order_id uuid primary key references public.transactions(id) on delete cascade,
  deadline timestamptz not null,
  updated_by uuid not null references public.admins(id),
  updated_at timestamptz not null default clock_timestamp()
);
alter table pos_security.production_deadlines enable row level security;
revoke all on pos_security.production_deadlines from public,anon,authenticated,service_role;

create function pos_security.deadline_wib(d timestamptz) returns text
language sql stable strict set search_path='' as $$
  select to_char(d at time zone 'Asia/Jakarta','YYYY-MM-DD"T"HH24:MI')
$$;

create function public.production_set_deadline(oid uuid, target text, previous text) returns boolean
language plpgsql security definer set search_path='' as $$
declare t public.transactions; p pos_security.production; actor uuid:=pos_security.business_admin_id();
  due timestamptz;
begin
  select * into t from pos_security.production_orders where id=oid for update;
  if not found or actor is null or (pos_security.business_manager() or
    (t.cashier_id=actor and pos_security.business_book(t.book_id))) is not true then
    raise insufficient_privilege;
  end if;
  select * into p from pos_security.production where order_id=oid for update;
  if found and (p.customer_id is distinct from t.customer_id or
    jsonb_array_length(p.history)>=(case when p.mode='press' then 5 else 8 end)) then
    raise exception 'Produksi ditutup' using errcode='22023';
  end if;
  if (select pos_security.deadline_wib(deadline) from pos_security.production_deadlines
      where order_id=oid) is distinct from previous then
    raise exception 'Deadline sudah berubah' using errcode='40001';
  end if;
  if target is null then
    delete from pos_security.production_deadlines where order_id=oid;
    return true;
  end if;
  begin
    if target !~ '^[2-9][0-9]{3}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}$' then raise invalid_datetime_format; end if;
    due:=target::timestamp at time zone 'Asia/Jakarta';
    if pos_security.deadline_wib(due)<>target then raise invalid_datetime_format; end if;
  exception when datetime_field_overflow or invalid_datetime_format then
    raise exception 'Deadline tidak valid' using errcode='22023';
  end;
  insert into pos_security.production_deadlines(order_id,deadline,updated_by) values(oid,due,actor)
    on conflict(order_id) do update set deadline=excluded.deadline,updated_by=actor,updated_at=clock_timestamp();
  return true;
end $$;

-- Keep the checkout's authorization, atomicity and original replay result.
do $patch$
declare
  def text:=pg_get_functiondef('public.pos_checkout(uuid,jsonb)'::regprocedure);
  allowed text:=$keys$('bookId','customerId','customerName','items','discount','paid','method','dueDate','notes','designerId')$keys$;
  receipt text:='UPDATE pos_security.checkout_operations SET result=to_jsonb(t) WHERE operation_id=p_operation_id;';
begin
  if (length(def)-length(replace(def,allowed,'')))<>length(allowed)
    or (length(def)-length(replace(def,receipt,'')))<>length(receipt)
    or position('productionDeadline' in def)>0 then raise exception 'Unexpected checkout definition'; end if;
  def:=replace(def,allowed,replace(allowed,')', $extra$,'productionDeadline')$extra$));
  execute replace(def,receipt,$save$
    IF p_request ? 'productionDeadline' THEN
      PERFORM public.production_set_deadline(t.id,p_request->>'productionDeadline',null);
    END IF;
    $save$ || receipt);
end $patch$;

create or replace function public.production_overview(ids uuid[]) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('jobs',public.production_list(ids),'designers',coalesce((
    select jsonb_object_agg(w.order_id,jsonb_build_object('id',a.id,'name',a.name))
    from pos_security.design_work w join public.admins a on a.id=w.designer_id
    where w.order_id=any(ids) and (pos_security.business_manager() or
      (w.cashier_id=pos_security.business_admin_id() and pos_security.business_book(w.book_id)))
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
   'deadline',pos_security.deadline_wib(d.deadline),'customer',q.customer,'mode',q.mode,'history',q.history,'items',
   (select jsonb_agg(jsonb_build_object('name',item->>'name','qty',item->>'qty','unit',item->>'unit'))
    from jsonb_array_elements(case when jsonb_typeof(q.items)='array' then q.items else '[]' end) item))
   order by d.deadline nulls last,q.history->-1->>'at',q.invoice_no),'[]')
   from pos_security.production_tasks q left join pos_security.production_deadlines d on d.order_id=q.id))
 from public.production_profile() w
$$;
revoke all on function public.production_set_deadline(uuid,text,text),pos_security.deadline_wib(timestamptz)
  from public,anon,authenticated,service_role;
grant execute on function public.production_set_deadline(uuid,text,text) to authenticated;
notify pgrst, 'reload schema';
commit;
