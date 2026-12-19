-- Prepare before releasing the new login endpoint. Only the server can attest
-- a session, after verifying the password and matching the Supabase identity.
begin;
set local lock_timeout = '5s';
create table pos_security.staff_sessions (
  session_id uuid primary key,
  auth_user_id uuid not null references pos_security.user_access(auth_user_id) on delete cascade
);
create index staff_sessions_by_user on pos_security.staff_sessions(auth_user_id);
alter table pos_security.staff_sessions enable row level security;
revoke all on pos_security.staff_sessions from public,anon,authenticated,service_role;

create function public.pos_staff_login(p_actor uuid,p_session uuid,p_default boolean)
returns text language plpgsql security definer set search_path='' as $$
declare account_role text;
begin
  select u.role into account_role from pos_security.user_access u
    join auth.sessions s on s.user_id=u.auth_user_id
    where u.auth_user_id=p_actor and u.active and u.reset_operation is null
      and s.id=p_session and s.created_at>u.sessions_valid_after
      and (s.not_after is null or s.not_after>now()) for update of u;
  if not found or p_default is null then return null; end if;
  if account_role in ('owner','admin') then return 'privileged'; end if;
  if account_role<>'staff' then return null; end if;
  delete from pos_security.staff_sessions v where v.auth_user_id=p_actor and
    (v.session_id=p_session or not exists(select from auth.sessions s
      join pos_security.user_access u on u.auth_user_id=s.user_id
      where s.id=v.session_id and s.user_id=p_actor and s.created_at>u.sessions_valid_after
        and (s.not_after is null or s.not_after>now())));
  if p_default then return 'pin_required'; end if;
  insert into pos_security.staff_sessions(session_id,auth_user_id) values(p_session,p_actor);
  return 'staff';
end $$;
revoke all on function public.pos_staff_login(uuid,uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function public.pos_staff_login(uuid,uuid,boolean) to service_role;
notify pgrst,'reload schema';
commit;
