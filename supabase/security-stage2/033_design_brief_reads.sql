-- After 032. Only explicit confirmation by the current designer creates a receipt.
begin;
set local lock_timeout='4s';

create table pos_security.design_brief_reads (
  order_id uuid not null references pos_security.production_briefs(order_id) on delete cascade,
  revision int not null,
  designer_id uuid not null references public.admins(id),
  assigned_at timestamptz not null,
  read_at timestamptz not null default clock_timestamp(),
  primary key(order_id,revision,designer_id,assigned_at)
);
alter table pos_security.design_brief_reads enable row level security;
revoke all on pos_security.design_brief_reads from public,anon,authenticated,service_role;

-- A reassignment (even back to the same designer) or a new revision invalidates
-- the current receipt without losing older confirmations.
create function pos_security.design_brief_status(oid uuid) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object(
    'state',case when r.read_at is not null then 'read'
      when jsonb_array_length(p.history)>1 then 'closed'
      when d.designer_id is null then 'unassigned'
      when coalesce(jsonb_array_length(p.history),0)=0 then 'waiting'
      else 'unread' end,
    'name',a.name,'assignedAt',d.assigned_at,'at',r.read_at)
  from pos_security.production_briefs b
  left join pos_security.production p on p.order_id=b.order_id
  left join pos_security.design_assignments d on d.order_id=b.order_id
  left join public.admins a on a.id=d.designer_id
  left join pos_security.design_brief_reads r on r.order_id=b.order_id and r.revision=b.revision
    and r.designer_id=d.designer_id and r.assigned_at=d.assigned_at
  where b.order_id=oid and (b.po<>'' or b.note<>'' or cardinality(b.photos)>0)
$$;
revoke all on function pos_security.design_brief_status(uuid) from public,anon,authenticated,service_role;

create function public.production_ack_brief(oid uuid, expected_revision int, expected_assignment timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid; stamp timestamptz; rev int;
begin
  -- Same lock order as editing instructions and changing PIC. Re-check access after waiting.
  perform 1 from pos_security.production_orders t where t.id=oid
    and exists(select from pos_security.production_tasks q where q.id=t.id and q.division='Desain')
    for update of t;
  if not found then raise insufficient_privilege; end if;
  perform 1 from pos_security.production where order_id=oid for update;
  select q.worker,d.assigned_at,b.revision into actor,stamp,rev
    from pos_security.production_tasks q
    join pos_security.design_assignments d on d.order_id=q.id and d.designer_id=q.worker
    join pos_security.production p on p.order_id=q.id
    join pos_security.production_briefs b on b.order_id=q.id and b.customer_id is not distinct from p.customer_id
    where q.id=oid and q.division='Desain' and (b.po<>'' or b.note<>'' or cardinality(b.photos)>0);
  if not found then raise insufficient_privilege; end if;
  if rev is distinct from expected_revision or stamp is distinct from expected_assignment then
    raise serialization_failure;
  end if;
  insert into pos_security.design_brief_reads(order_id,revision,designer_id,assigned_at)
    values(oid,rev,actor,stamp) on conflict do nothing;
  return pos_security.design_brief_status(oid);
end $$;
revoke all on function public.production_ack_brief(uuid,int,timestamptz) from public,anon,authenticated,service_role;
grant execute on function public.production_ack_brief(uuid,int,timestamptz) to authenticated;

-- Keep 032's access predicates and minimal queue projections. Return status on
-- unchanged polls too, without serializing the reference photos again.
do $patch$
declare spec record; def text;
begin
  for spec in select * from (values
    ('public.production_save_brief(uuid,integer,jsonb)',
     'revision=b.revision+1',
     'revision=case when (b.po,b.note,b.photos) is distinct from (excluded.po,excluded.note,excluded.photos) then b.revision+1 else b.revision end'),
    ('public.production_read_brief(uuid,integer)',
     $old$if known_revision=coalesce(b.revision,0) then return jsonb_build_object('unchanged',true); end if;
  return jsonb_build_object('revision',$old$,
     $new$if exists(select from public.production_profile() where division<>'Desain') then
    if known_revision=coalesce(b.revision,0) then return jsonb_build_object('unchanged',true); end if;
    return jsonb_build_object('revision',coalesce(b.revision,0),'brief',jsonb_build_object(
      'po',coalesce(b.po,''),'note',coalesce(b.note,''),'photos',coalesce(b.photos,array[]::text[])));
  end if;
  if known_revision=coalesce(b.revision,0) then
    return jsonb_build_object('unchanged',true,'designRead',pos_security.design_brief_status(oid));
  end if;
  return jsonb_build_object('designRead',pos_security.design_brief_status(oid),'revision',$new$),
    ('public.production_overview(uuid[])',
     $old$'photoCount',cardinality(b.photos)$old$,
     $new$'designRead',pos_security.design_brief_status(t.id),'photoCount',cardinality(b.photos)$new$),
    ('public.production_queue()',
     $old$'photoCount',cardinality(b.photos)$old$,
     $new$'designRead',case when w.division='Desain' then pos_security.design_brief_status(q.id) end,
     'photoCount',cardinality(b.photos)$new$)
  ) as edits(signature,needle,replacement) loop
    def:=pg_get_functiondef(spec.signature::regprocedure);
    if length(def)-length(replace(def,spec.needle,''))<>length(spec.needle)
      or position('design_brief_status' in def)>0 then raise exception 'Unexpected definition %',spec.signature; end if;
    execute replace(def,spec.needle,spec.replacement);
  end loop;
end $patch$;

-- Match 022 permissions, deadline events, claim leases and retry policy. One
-- instruction alert replaces the generic new-task alert. Deadlines stay independent.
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
   cross join lateral (select (case p.mode
     when 'press' then array['Desain','Cetak','Press','Selesai']
     when 'jersey' then array['Desain','Cetak','Press','Cutting','Jahit','Finishing','Selesai']
     end)[jsonb_array_length(p.history)] as stage) k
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
