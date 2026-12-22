-- One statement snapshot per dashboard. Never cache identity across statements.
begin;
set local lock_timeout = '4s';
set local statement_timeout = '25s';

-- Uncorrelated scalar subqueries become InitPlans. The books table already
-- restricts staff to assigned, active books via business_book(id).
alter policy business_orders on public.transactions using (
  (select pos_security.business_manager()) or
  (cashier_id is not null and deleted_at is null and book_id in
    (select id from public.books where is_active and deleted_at is null))
);
alter policy business_customers on public.customers using (
  (select pos_security.business_manager()) or
  (owner_user_id=(select pos_security.business_admin_id()) and deleted_at is null and book_id in
    (select id from public.books where is_active and deleted_at is null))
);
-- Match BOTH fields. The customer must be active, owned and book-visible.
alter policy business_debts on public.debts using (
  (select pos_security.business_manager()) or
  (deleted_at is null and (customer_id,book_id) in
    (select id,book_id from public.customers
      where owner_user_id=(select pos_security.business_admin_id()) and deleted_at is null))
);
alter policy business_payments on public.debt_payments using (
  (select pos_security.business_manager()) or
  (deleted_at is null and debt_id in (select id from public.debts where deleted_at is null)
    and book_id in (select id from public.books where is_active and deleted_at is null))
);
alter policy business_directory on public.admins using (
  (select pos_security.business_manager()) or id=(select pos_security.business_admin_id())
);
alter policy business_read on public.credibook_income using ((select pos_security.business_manager()));
alter policy business_catalog on public.products using ((select pos_security.business_role()) is not null);

-- Explicit projections for the dashboard. One scalar response, independent
-- of the PostgREST row limit. No notes, bank details or item photos in orders.
create function public.pos_startup_finance(p_book uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
  select jsonb_build_object(
    'transactions', coalesce((select jsonb_agg(x order by created_at desc,id) from (
      select id, book_id, version, invoice_no, customer, customer_id, created_at,
        subtotal, discount, tax, total, paid, dp, remaining, payment_method,
        status, order_status, cashier, cashier_role, cashier_id, due_date,
        coalesce((select jsonb_agg(jsonb_build_object('productId',i->'productId','qty',i->'qty','price',i->'price'))
          from jsonb_array_elements(items) i),'[]'::jsonb) items
      from public.transactions where deleted_at is null and (p_book is null or book_id=p_book)
    ) x),'[]'::jsonb),
    'customers', coalesce((select jsonb_agg(c order by created_at desc,id) from public.customers c
      where deleted_at is null and (p_book is null or book_id=p_book)),'[]'::jsonb),
    'debts', coalesce((select jsonb_agg(d order by created_at desc,id) from public.debts d
      where deleted_at is null and (p_book is null or book_id=p_book)),'[]'::jsonb),
    'debt_payments', coalesce((select jsonb_agg(x order by paid_at desc,id) from (
      select id,debt_id,invoice_no,amount,payment_method,paid_at,recorded_at,cashier_id,deleted_at
      from public.debt_payments where deleted_at is null and (p_book is null or book_id=p_book)
    ) x),'[]'::jsonb),
    'credibook_income', coalesce((select jsonb_agg(x order by transaction_date desc,id) from (
      select id,name,transaction_date,amount,payment_method,note,income_type,book_id
      from public.credibook_income where deleted_at is null and (p_book is null or book_id=p_book)
    ) x),'[]'::jsonb)
  )
$$;
revoke all on function public.pos_startup_finance(uuid) from public, anon;
grant execute on function public.pos_startup_finance(uuid) to authenticated;

-- Disposable derivatives. Keep full resolution in products for edits/backups.
create table pos_security.catalog_thumbnails (
  product_id uuid primary key references public.products(id) on delete cascade,
  image text not null check (octet_length(image) <= 262144)
);
alter table pos_security.catalog_thumbnails enable row level security;
revoke all on pos_security.catalog_thumbnails from public, anon, authenticated;
grant select on pos_security.catalog_thumbnails to authenticated;
create policy thumbnail_read on pos_security.catalog_thumbnails for select to authenticated
  using (product_id in (select id from public.products));

create function pos_security.expire_catalog_thumbnail() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  delete from pos_security.catalog_thumbnails where product_id=old.id;
  return new;
end $$;
revoke all on function pos_security.expire_catalog_thumbnail() from public,anon,authenticated;
create trigger expire_catalog_thumbnail after update of image on public.products
  for each row when (old.image is distinct from new.image)
  execute function pos_security.expire_catalog_thumbnail();

create view public.pos_catalog_images with (security_invoker=true) as
  select p.id, coalesce(t.image,p.image) as image, p.created_at
  from public.products p left join pos_security.catalog_thumbnails t on t.product_id=p.id;
revoke all on public.pos_catalog_images from public, anon, authenticated;
grant select on public.pos_catalog_images to authenticated;
notify pgrst,'reload schema';
commit;
