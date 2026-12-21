-- Operator-only reconciliation of explicitly reviewed pre-lifecycle cancellations.
-- Run inside BEGIN ... COMMIT after SET LOCAL skupy.archive_targets to a JSON
-- array of { "invoice": ..., "debt": <uuid>, "amount": <original total> }.
-- Use ROLLBACK for the first run. No persistent function or client grant.
SET LOCAL lock_timeout = '5s';
DO $repair$
DECLARE
  targets jsonb := current_setting('skupy.archive_targets', true)::jsonb;
  target record;
  t public.transactions;
  d public.debts;
  c public.customers;
  valid_count bigint;
  valid_spent numeric;
  stamp timestamptz := clock_timestamp();
BEGIN
  IF jsonb_typeof(targets) IS DISTINCT FROM 'array' OR jsonb_array_length(targets) = 0 THEN
    RAISE EXCEPTION 'archive refused: no reviewed targets';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('skupy:business-invoice-binding:v1', 0));
  FOR target IN SELECT * FROM jsonb_to_recordset(targets) AS r(invoice text, debt uuid, amount numeric)
    ORDER BY invoice
  LOOP
    SELECT * INTO t FROM public.transactions WHERE invoice_no = target.invoice FOR UPDATE;
    SELECT * INTO d FROM public.debts WHERE id = target.debt FOR UPDATE;
    SELECT * INTO c FROM public.customers WHERE id = t.customer_id FOR UPDATE;
    -- The summary trigger also refreshes purchase stats. Only accept an exact
    -- match or the known legacy overcount of this one cancelled purchase.
    SELECT count(*), coalesce(sum(x.total), 0) INTO valid_count, valid_spent
      FROM public.transactions x WHERE x.customer_id = c.id AND x.deleted_at IS NULL
        AND coalesce(x.order_status, '') NOT IN ('dibatalkan','cancelled','canceled');
    IF (t.id IS NOT NULL AND t.order_status = 'dibatalkan' AND t.deleted_at IS NULL
        AND t.version = 0 AND t.status = 'pending' AND t.dp = 0 AND t.paid = 0
        AND t.total = target.amount AND t.total > 0 AND t.remaining = t.total
        AND d.transaction_id = t.id AND d.invoice_no = t.invoice_no
        AND d.customer_id = c.id AND d.book_id = t.book_id AND c.book_id = t.book_id
        AND c.deleted_at IS NULL AND d.status = 'aktif' AND d.deleted_at IS NULL
        AND d.is_opening IS FALSE AND d.paid = 0 AND d.remaining = t.total AND d.total_debt = t.total
        AND ((c.total_transactions = valid_count AND c.total_spent = valid_spent)
          OR (c.total_transactions = valid_count + 1 AND c.total_spent = valid_spent + t.total))
        AND c.total_debt = (SELECT sum(x.remaining) FROM public.debts x
          WHERE x.customer_id = c.id AND x.status = 'aktif' AND x.deleted_at IS NULL)) IS NOT TRUE
      OR EXISTS (SELECT FROM public.transactions x WHERE x.invoice_no = t.invoice_no AND x.id <> t.id)
      OR EXISTS (SELECT FROM public.debts x WHERE (x.invoice_no = t.invoice_no OR x.transaction_id = t.id) AND x.id <> d.id)
      OR EXISTS (SELECT FROM public.debt_payments p WHERE p.invoice_no = t.invoice_no OR p.debt_id = d.id)
      OR EXISTS (SELECT FROM pos_security.invoice_states s WHERE s.order_id = t.id OR s.invoice_no = t.invoice_no)
      OR EXISTS (SELECT FROM pos_security.payment_baselines b WHERE b.order_id = t.id OR b.debt_id = d.id OR b.invoice_no = t.invoice_no)
      OR EXISTS (SELECT FROM public.accounting_entries e WHERE e.invoice_no = t.invoice_no OR e.source_id IN (t.id,d.id))
      OR EXISTS (SELECT FROM public.cash_movements m WHERE m.invoice_no = t.invoice_no OR m.source_id IN (t.id,d.id))
    THEN RAISE EXCEPTION 'archive refused: verify cancellation, links, balances and journals'; END IF;

    -- Use the same transaction-local, invoice-scoped write context as 011.
    -- Preserve the original invoice and every historical amount on its debt.
    INSERT INTO pos_security.invoice_write_context(transaction_id, order_id, invoice_no, operation_id)
      VALUES (txid_current(), t.id, t.invoice_no, gen_random_uuid());
    UPDATE public.debts SET status = 'dibatalkan', deleted_at = stamp WHERE id = d.id;
    DELETE FROM pos_security.invoice_write_context WHERE transaction_id = txid_current() AND order_id = t.id;
    IF NOT EXISTS (SELECT FROM public.debts x WHERE x.id = d.id AND x.deleted_at = stamp
        AND x.status = 'dibatalkan' AND to_jsonb(x) - ARRAY['updated_at','deleted_at','status']
          = to_jsonb(d) - ARRAY['updated_at','deleted_at','status'])
      OR NOT EXISTS (SELECT FROM public.customers x WHERE x.id = c.id AND x.total_debt = c.total_debt - d.remaining
        AND x.total_spent = valid_spent AND x.total_transactions = valid_count)
      OR NOT EXISTS (SELECT FROM public.transactions x WHERE x.id = t.id AND to_jsonb(x) = to_jsonb(t))
    THEN RAISE EXCEPTION 'archive refused: unexpected changes to financial summary'; END IF;
  END LOOP;
END $repair$;
