-- Activate only after the new login endpoint is live. Retain the original
-- profile verification and require a server-approved session for every staff read.
begin;
set local lock_timeout = '5s';
do $copy$
declare original text:=pg_get_functiondef('pos_security.pos_current_profile()'::regprocedure);
begin
  if to_regprocedure('pos_security.verified_identity()') is not null
    or strpos(original,'FUNCTION pos_security.pos_current_profile()')=0
    or strpos(original,'sessions_valid_after')=0 then raise exception 'Unexpected profile'; end if;
  execute replace(original,'FUNCTION pos_security.pos_current_profile()','FUNCTION pos_security.verified_identity()');
end $copy$;
revoke all on function pos_security.verified_identity() from public,anon,authenticated,service_role;
create or replace function pos_security.pos_current_profile()
returns table(id uuid,username text,name text,role text,auth_user_id uuid)
language sql stable security definer set search_path='' as $$
  select p.* from pos_security.verified_identity() p
  where p.role in ('admin','owner') or (p.role='staff' and exists(
    select from pos_security.staff_sessions v join auth.sessions s on s.id=v.session_id
    where v.auth_user_id=p.auth_user_id and s.user_id=p.auth_user_id
      and v.session_id::text=(auth.jwt()->>'session_id')
      and (s.not_after is null or s.not_after>now())))
$$;
revoke all on function pos_security.pos_current_profile() from public,anon,authenticated,service_role;

create or replace view pos_security.push_eligible as
  select d.id device_id,d.admin_id,d.test_at,s.division
  from pos_security.push_devices d
  join pos_security.production_staff s using(admin_id)
  join pos_security.user_access u using(admin_id)
  join auth.sessions a on a.id=d.session_id and a.user_id=u.auth_user_id
  join pos_security.staff_sessions v on v.session_id=a.id and v.auth_user_id=a.user_id
  where u.active and u.role='staff' and u.reset_operation is null
    and a.created_at>u.sessions_valid_after and (a.not_after is null or a.not_after>now());
notify pgrst,'reload schema';
commit;
