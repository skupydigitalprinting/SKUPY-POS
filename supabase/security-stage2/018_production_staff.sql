-- Candidate after 017. Assign only staff with access to the intended books.
begin;
create table pos_security.production_staff (
  admin_id uuid primary key references pos_security.user_access(admin_id) on delete cascade,
  division text not null check(division in ('Desain','Cetak','Press','Cutting','Jahit','Finishing'))
);
revoke all on pos_security.production_staff from public,anon,authenticated;
alter table pos_security.production_photos add column operator_id uuid;

-- Keep the original session/reset checks, but do not issue a POS profile
-- to a production worker. Existing business policies depend on that profile.
-- Preserve the public function OID referenced by Storage policies. Copy the
-- deployed checks privately, then replace the public body in place.
do $copy$
declare original text := pg_get_functiondef('public.pos_current_profile()'::regprocedure);
begin
 if to_regprocedure('pos_security.pos_current_profile()') is not null
    or strpos(original, 'FUNCTION public.pos_current_profile()') = 0 then
   raise exception 'Unexpected profile definition';
 end if;
 execute replace(original, 'FUNCTION public.pos_current_profile()', 'FUNCTION pos_security.pos_current_profile()');
end $copy$;
revoke all on function pos_security.pos_current_profile() from public,anon,authenticated;
create or replace function public.pos_current_profile()
returns table(id uuid,username text,name text,role text,auth_user_id uuid)
language sql stable security definer set search_path='' as $$
 select p.* from pos_security.pos_current_profile() p
 where p.role <> 'staff' or not exists
 (select from pos_security.production_staff d where d.admin_id=p.id)
$$;
create function public.production_profile()
returns table(id uuid,username text,name text,role text,auth_user_id uuid,division text)
language sql stable security definer set search_path='' as $$
 select p.id,p.username,p.name,'production'::text,p.auth_user_id,d.division
 from pos_security.pos_current_profile() p join pos_security.production_staff d on d.admin_id=p.id
 where p.role='staff'
$$;

create function public.production_team(member uuid default null, assignment text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if pos_security.business_owner() is not true then raise insufficient_privilege; end if;
 if member is not null then
   if assignment is null then
     delete from pos_security.production_staff where admin_id=member;
   else
     perform 1 from pos_security.user_access where admin_id=member and active and role='staff' for update;
     if not found then raise insufficient_privilege; end if;
     insert into pos_security.production_staff values(member,assignment)
       on conflict(admin_id) do update set division=excluded.division;
   end if;
 end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'name',a.name,'username',a.username,
   'division',d.division,'hasBook',exists(select from public.admin_book_access x join public.books b on b.id=x.book_id
    where x.admin_id=a.id and b.is_active and b.deleted_at is null)) order by a.name),'[]')
 from pos_security.user_access u join public.admins a on u.admin_id=a.id
 left join pos_security.production_staff d on d.admin_id=a.id where u.active and u.role='staff');
end $$;

create view pos_security.production_tasks as
 select t.id,t.invoice_no,t.customer,t.items,p.mode,p.history,w.id as worker,w.division
 from public.production_profile() w
 join public.admin_book_access a on a.admin_id=w.id
 join public.books b on b.id=a.book_id and b.is_active and b.deleted_at is null
 join pos_security.production_orders t on t.book_id=b.id
 join pos_security.production p on p.order_id=t.id and t.customer_id is not distinct from p.customer_id
 where w.division=(case when p.mode='press' then array['Desain','Cetak','Press']
   else array['Desain','Cetak','Press','Cutting','Jahit','Finishing'] end)[jsonb_array_length(p.history)];
revoke all on pos_security.production_tasks from public,anon,authenticated;

create function public.production_queue() returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('division',w.division,'hasBook',exists(
   select from public.admin_book_access x join public.books b on b.id=x.book_id
   where x.admin_id=w.id and b.is_active and b.deleted_at is null),
   'jobs',(select coalesce(jsonb_agg(jsonb_build_object('id',q.id,'invoiceNo',q.invoice_no,
   'customer',q.customer,'mode',q.mode,'history',q.history,'items',
   (select jsonb_agg(jsonb_build_object('name',item->>'name','qty',item->>'qty','unit',item->>'unit'))
    from jsonb_array_elements(case when jsonb_typeof(q.items)='array' then q.items else '[]' end) item))
   order by q.history->-1->>'at',q.invoice_no),'[]') from pos_security.production_tasks q))
 from public.production_profile() w
$$;

create function public.production_finish(oid uuid,kind text,idx int,jpeg text,note text)
returns boolean language plpgsql security definer set search_path='' as $$
declare actor uuid;
begin
 select worker into actor from pos_security.production_tasks
 where id=oid and mode=kind and jsonb_array_length(history)=idx for update;
 if not found or length(note)>240 or length(jpeg)>400000 then
   raise exception 'Tugas tidak tersedia'; end if;
 insert into pos_security.production_photos(order_id,step,photo,operator_id)
 values(oid,idx,decode(jpeg,'base64'),actor);
 update pos_security.production set history=history || jsonb_build_array(
   jsonb_build_object('at',clock_timestamp(),'note',note)) where order_id=oid;
 return true;
end $$;
revoke all on function public.pos_current_profile(),public.production_profile(),public.production_team(uuid,text),
 public.production_queue(),public.production_finish(uuid,text,int,text,text) from public,anon,authenticated;
grant execute on function public.pos_current_profile(),public.production_profile(),public.production_team(uuid,text),
 public.production_queue(),public.production_finish(uuid,text,int,text,text) to authenticated;
commit;
