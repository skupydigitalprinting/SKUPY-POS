-- Reserve one tracking link at checkout. A null mode means no Order photo yet.
begin;
set local lock_timeout = '5s';
alter table pos_security.production alter column mode drop not null,
  add constraint production_waiting_empty check (mode is not null or history='[]'::jsonb);

-- The receipt transition occurs once, inside the sale transaction. Replays,
-- abandoned operations and invoice edits never issue a replacement token.
create function pos_security.reserve_checkout_tracking() returns trigger
language plpgsql set search_path='' as $$
begin
  insert into pos_security.production(order_id,customer_id)
    values ((new.result->>'id')::uuid,(new.result->>'customer_id')::uuid);
  return new;
end $$;
revoke all on function pos_security.reserve_checkout_tracking() from public,anon,authenticated,service_role;
create trigger checkout_tracking after update of result on pos_security.checkout_operations
  for each row when (old.result is null and new.result is not null and not new.abandoned)
  execute function pos_security.reserve_checkout_tracking();

-- The first valid photo selects the route. The token and customer stay bound
-- to the original order. Older orders without a reservation can still start.
create or replace function public.production_step(oid uuid, kind text, idx int, jpeg text, note text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare t public.transactions; p pos_security.production;
begin
  select * into t from pos_security.production_orders where id=oid for update;
  if not found or (pos_security.business_manager() or
    (t.cashier_id=pos_security.business_admin_id() and pos_security.business_book(t.book_id))) is not true
  then raise exception 'Order tidak tersedia'; end if;
  if kind is null or kind not in ('jersey','press') or jpeg is null or length(jpeg)>400000 or length(note)>240
  then raise exception 'Tahap tidak valid'; end if;
  if idx=0 then
    insert into pos_security.production as target(order_id,mode,customer_id) values(oid,kind,t.customer_id)
      on conflict(order_id) do update set mode=excluded.mode
      where target.mode is null and target.customer_id is not distinct from excluded.customer_id;
  end if;
  select * into p from pos_security.production where order_id=oid for update;
  if not found or p.mode is distinct from kind or p.customer_id is distinct from t.customer_id
    or idx is distinct from jsonb_array_length(p.history)
    or idx >= (case when kind='press' then 5 else 8 end)
  then raise exception 'Tahap tidak valid'; end if;
  insert into pos_security.production_photos(order_id,step,photo) values(oid,idx,decode(jpeg,'base64'));
  update pos_security.production set history=history || jsonb_build_array(
    jsonb_build_object('at',clock_timestamp(),'note',note)) where order_id=oid returning * into p;
  return jsonb_build_object('mode',p.mode,'history',p.history,'token',p.token);
end $$;

-- Verify the invoice still matches the preview before sharing. Return only
-- the ticket, and only to a cashier who can see this order in production.
create function public.production_invoice_link(oid uuid, expected_invoice text, expected_customer uuid,
  expected_phone text, expected_version bigint) returns uuid
language plpgsql stable security definer set search_path='' as $$
declare ticket uuid;
begin
  select p.token into ticket from pos_security.production_orders t
  left join pos_security.production p on p.order_id=t.id
  where t.id=oid and t.invoice_no=expected_invoice
    and t.customer_id is not distinct from expected_customer
    and coalesce(t.customer_phone,'')=expected_phone and t.version is not distinct from expected_version
    and (p.order_id is null or p.customer_id is not distinct from t.customer_id)
    and (pos_security.business_manager() or
      (t.cashier_id=pos_security.business_admin_id() and pos_security.business_book(t.book_id)));
  if not found then raise insufficient_privilege; end if;
  return ticket;
end $$;
revoke all on function public.production_invoice_link(uuid,text,uuid,text,bigint) from public,anon,authenticated,service_role;
grant execute on function public.production_invoice_link(uuid,text,uuid,text,bigint) to authenticated;
notify pgrst, 'reload schema';
commit;
