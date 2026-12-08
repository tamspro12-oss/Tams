-- ==============================================================================
-- TAMS PRO — SEPARATE BACKFILL SCRIPT (DO NOT RUN UNTIL EXPLICITLY APPROVED)
-- File: supabase/scripts/backfill_refund_links_and_balances.sql
--
-- PURPOSE:
--   1. Links legacy active refunds where `booking_id IS NULL` (e.g. RF-00000001)
--      to their matching `booking_invoices` row by `agency_id` and normalized
--      invoice number (`invoice_no`, `invoice_search`, or `Ref Invoice: ...`).
--   2. Recomputes `booking_invoices` status (`refunded` / `partially_refunded` /
--      `void` / `paid` / `partial` / `unpaid`) for all invoices with active
--      refunds using `public._recompute_booking_refund_status(id, agency_id)`.
--   3. Recomputes `parties.current_balance` for all affected clients & vendors
--      using `public.recalculate_party_balance(party_id, agency_id)`.
--
-- SAFETY:
--   - Zero DROP TABLE / DROP COLUMN / DELETE / TRUNCATE.
--   - Strictly scoped by `agency_id`.
--   - Idempotent: safe to inspect and run inside a single transaction after
--     migration `20261207120000_expense_edit_atomic_and_refund_sync.sql`.
-- ==============================================================================

BEGIN;

DO $$
DECLARE
  v_linked_count INTEGER := 0;
  v_invoice_count INTEGER := 0;
  v_party_count INTEGER := 0;
  rec RECORD;
BEGIN
  IF to_regprocedure('public._recompute_booking_refund_status(uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION 'Required function public._recompute_booking_refund_status(uuid,uuid) is missing. Apply migration 20261206160000_refunds_voids_upgrade.sql first.';
  END IF;

  IF to_regprocedure('public.recalculate_party_balance(uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION 'Required function public.recalculate_party_balance(uuid,uuid) is missing. Apply accounting migrations first.';
  END IF;

  -- 1. Link legacy active refunds missing booking_id to their matching invoice
  WITH matched_refunds AS (
    SELECT
      r.id AS refund_id,
      bi.id AS target_booking_id,
      bi.invoice_no AS target_invoice_no,
      COALESCE(r.party_id, bi.party_id) AS target_party_id,
      COALESCE(r.vendor_id, bi.vendor_id) AS target_vendor_id
    FROM public.refunds r
    JOIN public.booking_invoices bi
      ON bi.agency_id = r.agency_id
     AND UPPER(TRIM(COALESCE(bi.invoice_no, ''))) <> ''
     AND UPPER(TRIM(bi.invoice_no)) = UPPER(TRIM(COALESCE(
       NULLIF(r.invoice_no, ''),
       NULLIF(r.invoice_search, ''),
       substring(COALESCE(r.notes, '') FROM 'Ref Invoice:\s*([^|]+)'),
       ''
     )))
    WHERE r.booking_id IS NULL
      AND COALESCE(r.is_deleted, false) = false
  )
  UPDATE public.refunds r
  SET
    booking_id = m.target_booking_id,
    invoice_no = COALESCE(NULLIF(r.invoice_no, ''), m.target_invoice_no),
    party_id = COALESCE(r.party_id, m.target_party_id),
    vendor_id = COALESCE(r.vendor_id, m.target_vendor_id)
  FROM matched_refunds m
  WHERE r.id = m.refund_id;

  GET DIAGNOSTICS v_linked_count = ROW_COUNT;

  -- 2. Recompute booking status for all invoices linked to active refunds
  FOR rec IN
    SELECT DISTINCT bi.id, bi.agency_id
    FROM public.booking_invoices bi
    JOIN public.refunds r
      ON r.booking_id = bi.id
     AND r.agency_id = bi.agency_id
    WHERE COALESCE(r.is_deleted, false) = false
  LOOP
    PERFORM public._recompute_booking_refund_status(rec.id, rec.agency_id);
    v_invoice_count := v_invoice_count + 1;
  END LOOP;

  -- 3. Recompute party balances for all clients & vendors affected by active refunds
  FOR rec IN
    SELECT DISTINCT p_id AS party_id, agency_id
    FROM (
      SELECT r.party_id AS p_id, r.agency_id
      FROM public.refunds r
      WHERE COALESCE(r.is_deleted, false) = false
        AND r.party_id IS NOT NULL
      UNION
      SELECT r.vendor_id AS p_id, r.agency_id
      FROM public.refunds r
      WHERE COALESCE(r.is_deleted, false) = false
        AND r.vendor_id IS NOT NULL
      UNION
      SELECT bi.party_id AS p_id, bi.agency_id
      FROM public.refunds r
      JOIN public.booking_invoices bi
        ON bi.id = r.booking_id
       AND bi.agency_id = r.agency_id
      WHERE COALESCE(r.is_deleted, false) = false
        AND bi.party_id IS NOT NULL
      UNION
      SELECT bi.vendor_id AS p_id, bi.agency_id
      FROM public.refunds r
      JOIN public.booking_invoices bi
        ON bi.id = r.booking_id
       AND bi.agency_id = r.agency_id
      WHERE COALESCE(r.is_deleted, false) = false
        AND bi.vendor_id IS NOT NULL
    ) affected_parties
  LOOP
    PERFORM public.recalculate_party_balance(rec.party_id, rec.agency_id);
    v_party_count := v_party_count + 1;
  END LOOP;

  RAISE NOTICE 'Backfill complete: linked % legacy refunds, recomputed % booking invoices, recomputed % party balances.',
    v_linked_count, v_invoice_count, v_party_count;
END $$;

COMMIT;

