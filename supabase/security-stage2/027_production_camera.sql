-- Apply after 026. Keep personal details out of the public production history.
begin;
set local lock_timeout = '5s';
alter table pos_security.production_photos
  add column uploaded_by uuid,
  add column uploader_name text,
  add column photo_source text check (photo_source in ('camera','gallery')),
  add column captured_at timestamptz;

-- Only authorized POS users can read this metadata. Older clients and photos
-- still use the existing history, timestamp and public tracking token.
create or replace function public.production_list(ids uuid[]) returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_object_agg(p.order_id,jsonb_build_object(
    'mode',p.mode,'history',p.history,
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

-- Reuse the locked, assignment-aware transitions. operator_id remains reserved
-- for production workers so a proxy upload cannot change the design report.
create function public.production_record_photo(oid uuid,kind text,idx int,jpeg text,note text,
  source text,taken_at timestamptz) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid; label text; worker boolean;
begin
  select a.id,a.name into actor,label from pos_security.pos_current_profile() a;
  if actor is null then raise insufficient_privilege; end if;
  if source is null or source not in ('camera','gallery')
    or (source='camera') is distinct from (taken_at is not null)
    or not isfinite(taken_at) or taken_at > clock_timestamp() + interval '10 minutes'
    or taken_at < '2000-01-01'::timestamptz
  then raise exception 'Waktu atau sumber foto tidak valid'; end if;
  worker := exists(select from public.production_profile() w where w.id=actor);
  if worker then
    perform public.production_finish(oid,kind,idx,jpeg,note);
  else
    perform public.production_step(oid,kind,idx,jpeg,note);
  end if;
  update pos_security.production_photos
  set uploaded_by=actor,uploader_name=label,photo_source=source,captured_at=taken_at
  where order_id=oid and step=idx and uploaded_by is null
    and (not worker or operator_id=actor);
  if not found then raise exception 'Foto tidak tersedia'; end if;
  if worker then return 'true'::jsonb; end if;
  return public.production_list(array[oid])->(oid::text);
end $$;
revoke all on function public.production_record_photo(uuid,text,int,text,text,text,timestamptz)
  from public,anon,authenticated,service_role;
grant execute on function public.production_record_photo(uuid,text,int,text,text,text,timestamptz)
  to authenticated;
notify pgrst,'reload schema';
commit;
