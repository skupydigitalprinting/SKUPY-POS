-- Apply once after 016. No changes to transactions or payment status.
begin;
create table pos_security.production (
  order_id uuid primary key references public.transactions(id) on delete cascade,
  token uuid not null unique default gen_random_uuid(),
  mode text not null check(mode in ('jersey','press')),
  customer_id uuid,
  history jsonb not null default '[]'
);
create table pos_security.production_photos (
  order_id uuid references pos_security.production on delete cascade,
  step int,
  photo bytea not null,
  primary key(order_id,step),
  check(octet_length(photo) between 300 and 300000 and
    substring(photo from 1 for 3)=decode('ffd8ff','hex') and
    substring(photo from octet_length(photo)-1)=decode('ffd9','hex'))
);
revoke all on pos_security.production,pos_security.production_photos from public,anon,authenticated;

create view pos_security.production_orders as
select t.* from public.transactions t where t.deleted_at is null
and lower(coalesce(t.order_status,'')) not in ('dibatalkan','cancelled','canceled')
and lower(coalesce(t.status,'')) not in ('dibatalkan','cancelled','canceled')
and not exists(select from pos_security.invoice_states s where s.order_id=t.id and s.state<>'active');
revoke all on pos_security.production_orders from public,anon,authenticated;

create function public.production_list(ids uuid[]) returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_object_agg(p.order_id,jsonb_build_object('mode',p.mode,'history',p.history,
   'token',case when p.customer_id is not distinct from t.customer_id then p.token end)),'{}')
 from pos_security.production p join pos_security.production_orders t on t.id=p.order_id
 where t.id=any(ids) and (pos_security.business_manager() or
 (t.cashier_id=pos_security.business_admin_id() and pos_security.business_book(t.book_id)))
$$;

create function public.production_step(oid uuid, kind text, idx int, jpeg text, note text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare t public.transactions; p pos_security.production;
begin
 select * into t from pos_security.production_orders where id=oid for update;
 if not found or (pos_security.business_manager() or
  (t.cashier_id=pos_security.business_admin_id() and pos_security.business_book(t.book_id))) is not true
 then raise exception 'Order tidak tersedia'; end if;
 if idx=0 then
   insert into pos_security.production(order_id,mode,customer_id) values(oid,kind,t.customer_id)
   on conflict do nothing;
 end if;
 select * into p from pos_security.production where order_id=oid for update;
 if not found or p.mode is distinct from kind or p.customer_id is distinct from t.customer_id
   or idx is distinct from jsonb_array_length(p.history)
   or idx >= (case when kind='press' then 5 else 8 end)
   or length(note)>240 or length(jpeg)>400000
 then raise exception 'Tahap tidak valid'; end if;
 insert into pos_security.production_photos(order_id,step,photo) values(oid,idx,decode(jpeg,'base64'));
 update pos_security.production set history=history || jsonb_build_array(
   jsonb_build_object('at',clock_timestamp(),'note',note)) where order_id=oid returning * into p;
 return jsonb_build_object('mode',p.mode,'history',p.history,'token',p.token);
end $$;

-- The random token is the sole customer credential. Never expose the full order.
create function public.production_track(ticket uuid, picture int default null) returns jsonb
language sql stable security definer set search_path='' as $$
 select case when picture is not null then
   (select to_jsonb(replace(encode(photo,'base64'),chr(10),'')) from pos_security.production_photos
    where order_id=p.order_id and step=picture)
 else jsonb_build_object('mode',p.mode,'history',p.history,'invoice',t.invoice_no,
   'total',t.total,'paid',t.paid,'phone',s.phone,'shop',s.name) end
 from pos_security.production p join pos_security.production_orders t on t.id=p.order_id
 left join public.settings s on s.id=1
 where p.token=ticket and p.customer_id is not distinct from t.customer_id
$$;
revoke all on function public.production_list(uuid[]),public.production_step(uuid,text,int,text,text),
 public.production_track(uuid,int) from public,anon,authenticated;
grant execute on function public.production_list(uuid[]),public.production_step(uuid,text,int,text,text) to authenticated;
grant execute on function public.production_track(uuid,int) to anon,authenticated;
commit;
