-- After 033. The designer may read an assigned Print Press order immediately.
-- Uploads and stage transitions still use production_tasks, never the inbox.
begin;
set local lock_timeout='4s';

create view pos_security.production_inbox as
  select id,invoice_no,customer,items,mode,history,worker,division
    from pos_security.production_tasks
  union all
  select t.id,t.invoice_no,t.customer,t.items,p.mode,p.history,w.id,w.division
    from public.production_profile() w
    join pos_security.design_assignments d on d.designer_id=w.id
    join pos_security.production_orders t on t.id=d.order_id
    join pos_security.active_designers a on a.admin_id=w.id and a.book_id=t.book_id
    join pos_security.production p on p.order_id=t.id and p.customer_id is not distinct from t.customer_id
    where w.division='Desain' and p.mode='press' and p.history='[]'::jsonb;
revoke all on pos_security.production_inbox from public,anon,authenticated,service_role;

-- Preserve the existing auth checks, version checks and private projection.
-- Acknowledging instructions cannot change the production history.
do $patch$
declare spec record; def text;
begin
  for spec in select * from (values
    ('public.production_queue()',1),
    ('public.production_read_brief(uuid,integer)',1),
    ('public.production_ack_brief(uuid,integer,timestamptz)',2)
  ) as edits(signature,n) loop
    def:=pg_get_functiondef(spec.signature::regprocedure);
    if length(def)-length(replace(def,'pos_security.production_tasks q',''))
       <>spec.n*length('pos_security.production_tasks q') then
      raise exception 'Unexpected definition %',spec.signature;
    end if;
    execute replace(def,'pos_security.production_tasks q','pos_security.production_inbox q');
  end loop;
  def:=pg_get_functiondef('pos_security.design_brief_status(uuid)'::regprocedure);
  if strpos(def,$old$when coalesce(jsonb_array_length(p.history),0)=0 then 'waiting'$old$)=0 then
    raise exception 'Unexpected design status';
  end if;
  execute replace(def,$old$when coalesce(jsonb_array_length(p.history),0)=0 then 'waiting'$old$,
    $new$when coalesce(jsonb_array_length(p.history),0)=0 and p.mode is distinct from 'press' then 'waiting'$new$);
end $patch$;

-- Use the same assignment and revision event keys before and after the Order
-- photo. Saving that photo must not replay a notification already delivered.
create or replace view pos_security.push_pending as
 with eligible as (select * from pos_security.push_eligible), work as (
   select e.device_id,e.admin_id,p.order_id,k.stage,d.deadline,
     case when k.stage='Desain' and (i.po<>'' or i.note<>'' or cardinality(i.photos)>0)
       and r.read_at is null then i.revision end brief_revision,
     k.stage='Desain' and r.read_at is not null as confirmed,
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
   left join pos_security.production_briefs i on i.order_id=t.id and i.customer_id is not distinct from t.customer_id
   left join pos_security.design_brief_reads r on r.order_id=i.order_id and r.revision=i.revision
     and r.designer_id=da.designer_id and r.assigned_at=da.assigned_at
   cross join lateral (select case when p.mode='press' and p.history='[]'::jsonb then 'Desain'
     else (case p.mode
     when 'press' then array['Desain','Cetak','Press','Selesai']
     when 'jersey' then array['Desain','Cetak','Press','Cutting','Jahit','Finishing','Selesai']
     end)[jsonb_array_length(p.history)] end as stage) k
   where (k.stage<>'Desain' or da.designer_id=e.admin_id)
     and k.stage=any(case when e.division='Cutting + Jahit' then array['Cutting','Jahit'] else array[e.division] end)
 ), events as (
   select device_id,admin_id,order_id,stage,deadline,kind,
     concat_ws('/',order_id,stage,assigned,extract(epoch from deadline),kind) event_key from work
   where kind<>'new' or (brief_revision is null and not confirmed)
   union all
   select device_id,admin_id,order_id,stage,deadline,'brief',
     concat_ws('/',order_id,stage,assigned,'brief',brief_revision) from work where brief_revision is not null
   union all
   select device_id,admin_id,null,division,null,'test','test/'||extract(epoch from test_at)
     from eligible where test_at>now()-interval '10 minutes'
 )
 select e.* from events e left join pos_security.push_deliveries r using(device_id,event_key)
 where r.id is null or (r.sent_at is null and r.attempts<5 and r.next_try<=now());

notify pgrst,'reload schema';
commit;
