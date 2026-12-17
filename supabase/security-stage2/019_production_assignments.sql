-- Keep one assignment per staff member and a separate photo for each stage.
begin;
alter table pos_security.production_staff
  drop constraint production_staff_division_check,
  add constraint production_staff_division_check check (
    division in ('Desain','Cetak','Press','Cutting','Jahit','Cutting + Jahit','Finishing','Selesai')
  );

-- Both the queue and the locked production_finish check use this view.
create or replace view pos_security.production_tasks as
 select t.id,t.invoice_no,t.customer,t.items,p.mode,p.history,w.id as worker,w.division
 from public.production_profile() w
 join public.admin_book_access a on a.admin_id=w.id
 join public.books b on b.id=a.book_id and b.is_active and b.deleted_at is null
 join pos_security.production_orders t on t.book_id=b.id
 join pos_security.production p on p.order_id=t.id and t.customer_id is not distinct from p.customer_id
 where (case p.mode
   when 'press' then array['Desain','Cetak','Press','Selesai']
   when 'jersey' then array['Desain','Cetak','Press','Cutting','Jahit','Finishing','Selesai']
 end)[jsonb_array_length(p.history)] = any(
   case when w.division='Cutting + Jahit' then array['Cutting','Jahit'] else array[w.division] end
 );
commit;
