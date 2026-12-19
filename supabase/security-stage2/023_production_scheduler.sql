-- Install on the production project only, after deploying /api/production-push.
begin;
set local lock_timeout = '5s';
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

create function pos_security.dispatch_production_push() returns bigint
language plpgsql security definer set search_path='' as $$
declare next_ticket uuid;
begin
  delete from pos_security.push_tickets where expires<=now();
  delete from pos_security.push_devices d where not exists (
    select from auth.sessions a join pos_security.user_access u on u.auth_user_id=a.user_id
    where u.admin_id=d.admin_id and a.id=d.session_id and a.created_at>u.sessions_valid_after
      and (a.not_after is null or a.not_after>now()) and u.active and u.role='staff');
  if not exists(select from pos_security.push_pending) then return null; end if;
  insert into pos_security.push_tickets default values returning ticket into next_ticket;
  return net.http_post(url:='https://pos.skupy.id/api/production-push',
    body:=jsonb_build_object('ticket',next_ticket),timeout_milliseconds:=20000);
end $$;
revoke all on function pos_security.dispatch_production_push() from public,anon,authenticated,service_role;
select cron.schedule('skupy-production-push','* * * * *','select pos_security.dispatch_production_push()');
commit;
