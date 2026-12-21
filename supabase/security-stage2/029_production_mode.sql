-- After 028. The original checkout request remains immutable on correction.
begin;
set local lock_timeout = '5s';

-- Validate only new sales. A completed pre-migration request must still replay.
do $patch$
declare
  def text:=pg_get_functiondef('public.pos_checkout(uuid,jsonb)'::regprocedure);
  allowed text:=$keys$('bookId','customerId','customerName','items','discount','paid','method','dueDate','notes','designerId','productionDeadline')$keys$;
  replay text:='IF op.result IS NOT NULL THEN RETURN public.pos_checkout_status(p_operation_id); END IF;';
begin
  if (length(def)-length(replace(def,allowed,'')))<>length(allowed)
    or (length(def)-length(replace(def,replay,'')))<>length(replay)
    or position('productionMode' in def)>0 then raise exception 'Unexpected checkout definition'; end if;
  def:=replace(def,allowed,replace(allowed,')', $extra$,'productionMode')$extra$));
  execute replace(def,replay,replay || $check$
    IF coalesce(p_request->>'productionMode','') NOT IN ('jersey','press') THEN
      RAISE EXCEPTION 'Pilih mode produksi' USING ERRCODE='22023';
    END IF;
  $check$);
end $patch$;

-- The same trigger reserves the token and mode, without advancing Order.
create or replace function pos_security.reserve_checkout_tracking() returns trigger
language plpgsql set search_path='' as $$
begin
  insert into pos_security.production(order_id,customer_id,mode)
    values ((new.result->>'id')::uuid,(new.result->>'customer_id')::uuid,new.request->>'productionMode');
  return new;
end $$;

create function public.production_set_mode(oid uuid, target text, previous text, expected_step int) returns jsonb
language plpgsql security definer set search_path='' as $$
declare t public.transactions; p pos_security.production;
begin
  if pos_security.business_manager() is not true then raise insufficient_privilege; end if;
  if target is null or target not in ('jersey','press') or target=previous then
    raise invalid_parameter_value;
  end if;
  -- Same row locks as final and interim uploads. Recheck what the admin saw.
  select * into t from pos_security.production_orders where id=oid for update;
  if not found then raise insufficient_privilege; end if;
  select * into p from pos_security.production where order_id=oid for update;
  if not found or p.customer_id is distinct from t.customer_id then raise insufficient_privilege; end if;
  if p.mode is null or p.mode is distinct from previous
     or jsonb_array_length(p.history) is distinct from expected_step then
    raise exception 'Progres sudah berubah' using errcode='40001';
  end if;
  -- Steps 0..3 are shared. Step 4 means Cutting or Selesai, never relabel its photos.
  if expected_step>4 or exists(select from pos_security.production_photos where order_id=oid and step>=4)
     or exists(select from pos_security.production_updates where order_id=oid and step>=4) then
    raise exception 'Tahap setelah Press sudah didokumentasikan' using errcode='22023';
  end if;
  update pos_security.production set mode=target where order_id=oid;
  return public.production_list(array[oid])->(oid::text);
end $$;
revoke all on function public.production_set_mode(uuid,text,text,int) from public,anon,authenticated,service_role;
grant execute on function public.production_set_mode(uuid,text,text,int) to authenticated;
notify pgrst,'reload schema';
commit;
