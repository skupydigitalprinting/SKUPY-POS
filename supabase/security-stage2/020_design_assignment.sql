-- Manual assignment is private to production. Keep the cashier, customer PIC,
-- invoice snapshot and the customer tracking payload unchanged.
begin;
set local lock_timeout = '5s';
create table pos_security.design_assignments (
  order_id uuid primary key references public.transactions(id) on delete cascade,
  designer_id uuid not null references public.admins(id),
  assigned_by uuid not null references public.admins(id),
  assigned_at timestamptz not null default clock_timestamp()
);
alter table pos_security.design_assignments enable row level security;

create view pos_security.active_designers as
 select d.admin_id, b.id as book_id
 from pos_security.production_staff d
 join pos_security.user_access u using(admin_id)
 join public.admin_book_access x using(admin_id)
 join public.books b on b.id=x.book_id
 where d.division='Desain' and u.active and u.role='staff' and u.reset_operation is null
   and b.is_active and b.deleted_at is null;

-- One row per valid order. A designer's actual upload also covers old orders.
-- A POS upload on behalf of a designer counts for the locked assignment.
create view pos_security.design_work as
 select t.id as order_id,t.book_id,t.cashier_id,coalesce(f.operator_id,d.designer_id) as designer_id,
   case when f.step=1 then ((p.history->1->>'at')::timestamptz at time zone 'Asia/Jakarta')::date end as finished
 from pos_security.production_orders t
 left join pos_security.design_assignments d on d.order_id=t.id
 left join pos_security.production p on p.order_id=t.id
 left join pos_security.production_photos f on f.order_id=p.order_id and f.step=1
 where (d.order_id is not null or f.operator_id is not null)
   and (p.order_id is null or p.customer_id is not distinct from t.customer_id);
revoke all on pos_security.design_assignments,pos_security.active_designers,pos_security.design_work
 from public,anon,authenticated,service_role;

create function public.production_designers(p_book uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare manager boolean := pos_security.business_manager();
  today date := (now() at time zone 'Asia/Jakarta')::date;
begin
  if not manager and (p_book is null or not pos_security.business_book(p_book)) then
    raise insufficient_privilege;
  end if;
  return (
    with eligible as (
      select distinct admin_id from pos_security.active_designers where p_book is null or book_id=p_book
    ), totals as (
      select designer_id, count(*) filter (where finished is null) as pending,
        count(finished) as completed, count(*) filter (where finished=today) as daily,
        count(*) filter (where date_trunc('month',finished)=date_trunc('month',today)) as monthly
      from pos_security.design_work where p_book is null or book_id=p_book group by designer_id
    )
    select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'name',a.name,'eligible',e.admin_id is not null,
      'open',coalesce(t.pending,0)) || case when manager then jsonb_build_object(
        'completed',coalesce(t.completed,0),'today',coalesce(t.daily,0),'month',coalesce(t.monthly,0))
        else '{}'::jsonb end order by lower(a.name),a.id),'[]'::jsonb)
    from eligible e full join totals t on e.admin_id=t.designer_id
    join public.admins a on a.id=coalesce(e.admin_id,t.designer_id)
    where manager or e.admin_id is not null
  );
end $$;

create function public.production_overview(ids uuid[]) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('jobs',public.production_list(ids),'designers',coalesce((
    select jsonb_object_agg(w.order_id,jsonb_build_object('id',a.id,'name',a.name))
    from pos_security.design_work w join public.admins a on a.id=w.designer_id
    where w.order_id=any(ids) and (pos_security.business_manager() or
      (w.cashier_id=pos_security.business_admin_id() and pos_security.business_book(w.book_id)))
  ),'{}'::jsonb))
$$;

create function public.production_set_designer(oid uuid, designer uuid, previous uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare t public.transactions; p pos_security.production; actor uuid:=pos_security.business_admin_id();
begin
  select * into t from pos_security.production_orders where id=oid for update;
  if not found or actor is null or (pos_security.business_manager() or
    (t.cashier_id=actor and pos_security.business_book(t.book_id))) is not true then
    raise insufficient_privilege;
  end if;
  select * into p from pos_security.production where order_id=oid for update;
  if found and (p.customer_id is distinct from t.customer_id or jsonb_array_length(p.history)>1) then
    raise exception 'Desain sudah ditutup' using errcode='22023';
  end if;
  if (select designer_id from pos_security.design_assignments where order_id=oid) is distinct from previous then
    raise exception 'PIC sudah berubah' using errcode='40001';
  end if;
  perform 1 from pos_security.active_designers where book_id=t.book_id and admin_id=designer for share;
  if not found then raise exception 'PIC Desain tidak tersedia' using errcode='22023'; end if;
  insert into pos_security.design_assignments(order_id,designer_id,assigned_by) values(oid,designer,actor)
    on conflict(order_id) do update set designer_id=excluded.designer_id,assigned_by=excluded.assigned_by,
      assigned_at=clock_timestamp();
  if not found then raise exception 'PIC Desain tidak tersimpan' using errcode='23514'; end if;
  return true;
end $$;

-- Extend the existing checkout request allowlist and commit the assignment before
-- the receipt is acknowledged. Replays return the original receipt without
-- undoing a later reassignment. Refuse to patch an unexpected checkout body.
do $patch$
declare
  def text:=pg_get_functiondef('public.pos_checkout(uuid,jsonb)'::regprocedure);
  allowed text:=$keys$('bookId','customerId','customerName','items','discount','paid','method','dueDate','notes')$keys$;
  receipt text:='UPDATE pos_security.checkout_operations SET result=to_jsonb(t) WHERE operation_id=p_operation_id;';
begin
  if (length(def)-length(replace(def,allowed,'')))<>length(allowed)
    or (length(def)-length(replace(def,receipt,'')))<>length(receipt)
    or position('designerId' in def)>0 then raise exception 'Unexpected checkout definition'; end if;
  def:=replace(def,allowed,replace(allowed,')', $extra$,'designerId')$extra$));
  execute replace(def,receipt,$save$
    IF p_request ? 'designerId' THEN
      PERFORM public.production_set_designer(t.id,(p_request->>'designerId')::uuid,null);
    END IF;
    $save$ || receipt);
end $patch$;

-- Keep the routing from 019, adding the individual filter only to Desain.
create or replace view pos_security.production_tasks as
 select t.id,t.invoice_no,t.customer,t.items,p.mode,p.history,w.id as worker,w.division
 from public.production_profile() w
 join public.admin_book_access a on a.admin_id=w.id
 join public.books b on b.id=a.book_id and b.is_active and b.deleted_at is null
 join pos_security.production_orders t on t.book_id=b.id
 join pos_security.production p on p.order_id=t.id and t.customer_id is not distinct from p.customer_id
 where (w.division<>'Desain' or exists (
   select from pos_security.design_assignments d where d.order_id=t.id and d.designer_id=w.id
 )) and (case p.mode
   when 'press' then array['Desain','Cetak','Press','Selesai']
   when 'jersey' then array['Desain','Cetak','Press','Cutting','Jahit','Finishing','Selesai']
 end)[jsonb_array_length(p.history)] = any(
   case when w.division='Cutting + Jahit' then array['Cutting','Jahit'] else array[w.division] end
 );

create or replace function public.production_finish(oid uuid,kind text,idx int,jpeg text,note text)
returns boolean language plpgsql security definer set search_path='' as $$
declare actor uuid;
begin
 select worker into actor from pos_security.production_tasks
 where id=oid and mode=kind and jsonb_array_length(history)=idx for update;
 if not found or length(note)>240 or length(jpeg)>400000 then
   raise exception 'Tugas tidak tersedia'; end if;
 -- Re-read the assignment once the production row lock is held. This also
 -- rejects an upload that waited behind a concurrent reassignment.
 if idx=1 and not exists (select from pos_security.design_assignments where order_id=oid and designer_id=actor)
 then raise exception 'PIC sudah berubah'; end if;
 insert into pos_security.production_photos(order_id,step,photo,operator_id)
 values(oid,idx,decode(jpeg,'base64'),actor);
 update pos_security.production set history=history || jsonb_build_array(
   jsonb_build_object('at',clock_timestamp(),'note',note)) where order_id=oid;
 return true;
end $$;

revoke all on function public.production_designers(uuid),public.production_overview(uuid[]),
 public.production_set_designer(uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.production_designers(uuid),public.production_overview(uuid[]),
 public.production_set_designer(uuid,uuid,uuid) to authenticated;
notify pgrst, 'reload schema';
commit;
