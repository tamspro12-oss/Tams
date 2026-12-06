-- ============================================================================
-- Sales & Expenses > Refunds / Voids Upgrade (Additive & Backward-Compatible)
-- Migration: 20261206160000_refunds_voids_upgrade.sql
--
-- SAFETY GUARANTEES:
--   - Additive only: ADD COLUMN IF NOT EXISTS with nullable or safe defaults.
--   - Zero DROP TABLE, DROP COLUMN, column renames, or destructive rewrites.
--   - Existing refund & booking records (e.g. RF-00000001) remain intact.
--   - Strict multi-agency isolation via assert_agency_scope(NULL).
-- ============================================================================

-- 1. Additive columns on public.refunds
ALTER TABLE public.refunds
  ADD COLUMN IF NOT EXISTS vendor_id UUID REFERENCES public.parties(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS pending_vendor_refund BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS vendor_refund_status TEXT NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS vendor_refund_received_at DATE,
  ADD COLUMN IF NOT EXISTS vendor_refund_account_id UUID REFERENCES public.accounts(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS vendor_refund_mode TEXT,
  ADD COLUMN IF NOT EXISTS vendor_refund_bank_name TEXT,
  ADD COLUMN IF NOT EXISTS vendor_refund_ref_no TEXT,
  ADD COLUMN IF NOT EXISTS ticket_no TEXT,
  ADD COLUMN IF NOT EXISTS pnr TEXT,
  ADD COLUMN IF NOT EXISTS invoice_no TEXT,
  ADD COLUMN IF NOT EXISTS is_deleted BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deleted_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS delete_reason TEXT;

ALTER TABLE public.refunds
  DROP CONSTRAINT IF EXISTS refunds_vendor_refund_status_check;

ALTER TABLE public.refunds
  ADD CONSTRAINT refunds_vendor_refund_status_check
  CHECK (vendor_refund_status IN ('none', 'pending', 'received'));

CREATE INDEX IF NOT EXISTS idx_refunds_agency_booking
  ON public.refunds (agency_id, booking_id)
  WHERE NOT is_deleted;

-- 2. Safe metadata-only backfill for existing refunds (never overwrites non-null values)
UPDATE public.refunds r
SET
  invoice_no = COALESCE(r.invoice_no, bi.invoice_no),
  pnr = COALESCE(r.pnr, bi.pnr),
  ticket_no = COALESCE(r.ticket_no, bi.ticket_no),
  vendor_id = COALESCE(r.vendor_id, bi.vendor_id)
FROM public.booking_invoices bi
WHERE r.booking_id = bi.id
  AND r.agency_id = bi.agency_id
  AND (r.invoice_no IS NULL OR r.pnr IS NULL OR r.ticket_no IS NULL OR r.vendor_id IS NULL);

UPDATE public.refunds r
SET
  pending_vendor_refund = true,
  vendor_refund_status = 'pending'
WHERE COALESCE(r.vendor_refund_amount, 0) > 0
  AND r.vendor_refund_status = 'none'
  AND COALESCE(r.notes, '') ILIKE '%Track as pending vendor refund: YES%';

-- 3. Allow 'partially_refunded' alongside existing booking_invoices payment statuses
ALTER TABLE public.booking_invoices
  DROP CONSTRAINT IF EXISTS booking_invoices_payment_status_check;

ALTER TABLE public.booking_invoices
  ADD CONSTRAINT booking_invoices_payment_status_check
  CHECK (
    payment_status IN (
      'unpaid',
      'pending',
      'partial',
      'paid',
      'partially_refunded',
      'void',
      'refunded',
      'cancelled'
    )
  );

-- 4. Helper: Recompute booking_invoices status from active (non-deleted) refunds
CREATE OR REPLACE FUNCTION public._recompute_booking_refund_status(
  p_booking_id UUID,
  p_agency_id UUID
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_inv public.booking_invoices%ROWTYPE;
  v_total_reversed NUMERIC := 0;
  v_has_void BOOLEAN := false;
  v_last_reason TEXT := NULL;
  v_new_status TEXT;
  v_new_is_void BOOLEAN := false;
BEGIN
  IF p_booking_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_inv
  FROM public.booking_invoices
  WHERE id = p_booking_id
    AND agency_id = p_agency_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT
    COALESCE(SUM(COALESCE(r.client_refund_amount, r.refund_amount, 0) + COALESCE(r.deductions, 0)), 0),
    BOOL_OR(LOWER(COALESCE(r.refund_type, 'refund')) = 'void'),
    MAX(r.reason)
  INTO v_total_reversed, v_has_void, v_last_reason
  FROM public.refunds r
  WHERE r.agency_id = p_agency_id
    AND r.booking_id = p_booking_id
    AND COALESCE(r.is_deleted, false) = false;

  IF v_has_void THEN
    v_new_status := 'void';
    v_new_is_void := true;
  ELSIF v_total_reversed > 0 AND (
    (COALESCE(v_inv.client_amount, 0) > 0 AND v_total_reversed >= COALESCE(v_inv.client_amount, 0))
    OR (COALESCE(v_inv.paid_amount, 0) > 0 AND v_total_reversed >= COALESCE(v_inv.paid_amount, 0))
  ) THEN
    v_new_status := 'refunded';
    v_new_is_void := true;
  ELSIF v_total_reversed > 0 THEN
    v_new_status := 'partially_refunded';
    v_new_is_void := false;
  ELSE
    v_new_is_void := false;
    IF COALESCE(v_inv.paid_amount, 0) >= COALESCE(v_inv.client_amount, 0) AND COALESCE(v_inv.client_amount, 0) > 0 THEN
      v_new_status := 'paid';
    ELSIF COALESCE(v_inv.paid_amount, 0) > 0 THEN
      v_new_status := 'partial';
    ELSE
      v_new_status := 'unpaid';
    END IF;
  END IF;

  UPDATE public.booking_invoices
  SET
    is_void = v_new_is_void,
    payment_status = v_new_status,
    void_reason = CASE WHEN v_new_is_void THEN COALESCE(void_reason, v_last_reason) ELSE NULL END,
    voided_at = CASE WHEN v_new_is_void THEN COALESCE(voided_at, now()) ELSE NULL END,
    voided_by = CASE WHEN v_new_is_void THEN COALESCE(voided_by, auth.uid()) ELSE NULL END,
    updated_at = now()
  WHERE id = v_inv.id
    AND agency_id = p_agency_id;

  RETURN v_new_status;
END;
$function$;

-- 5. Drop all existing overloads of public.record_refund and recreate with p_pending_vendor_refund
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT p.oid::regprocedure AS fn_sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'record_refund'
  LOOP
    EXECUTE 'DROP FUNCTION IF EXISTS ' || r.fn_sig || ' CASCADE';
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.record_refund(
  p_amount NUMERIC DEFAULT 0,
  p_account_id UUID DEFAULT NULL::uuid,
  p_party_id UUID DEFAULT NULL::uuid,
  p_party_type TEXT DEFAULT 'client'::text,
  p_booking_id UUID DEFAULT NULL::uuid,
  p_date DATE DEFAULT CURRENT_DATE,
  p_method TEXT DEFAULT 'cash'::text,
  p_reference_no TEXT DEFAULT NULL::text,
  p_reason TEXT DEFAULT NULL::text,
  p_notes TEXT DEFAULT NULL::text,
  p_action_type TEXT DEFAULT 'refund'::text,
  p_vendor_refund_amount NUMERIC DEFAULT 0,
  p_deductions NUMERIC DEFAULT 0,
  p_bank_name TEXT DEFAULT NULL::text,
  p_party_name TEXT DEFAULT NULL::text,
  p_invoice_search TEXT DEFAULT NULL::text,
  p_void_invoice BOOLEAN DEFAULT NULL::boolean,
  p_is_manual BOOLEAN DEFAULT false,
  p_request_id UUID DEFAULT NULL::uuid,
  p_pending_vendor_refund BOOLEAN DEFAULT false
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_agency_id UUID := public.assert_agency_scope(NULL);
  v_cached JSONB;
  v_acc_id UUID;
  v_vendor_acc_id UUID;
  v_ref_id UUID;
  v_group_id UUID := gen_random_uuid();
  v_vendor_group_id UUID := gen_random_uuid();
  v_rev_group_id UUID := gen_random_uuid();
  v_ref_no TEXT := NULLIF(TRIM(COALESCE(p_reference_no, '')), '');
  v_rdate DATE := COALESCE(p_date, public.karachi_today());
  v_action TEXT := LOWER(COALESCE(p_action_type, 'refund'));
  v_inv public.booking_invoices%ROWTYPE;
  v_has_inv BOOLEAN := false;
  v_party_id UUID := p_party_id;
  v_vendor_id UUID := NULL;
  v_cash_refund NUMERIC := GREATEST(0, COALESCE(p_amount, 0));
  v_vendor_refund NUMERIC := GREATEST(0, COALESCE(p_vendor_refund_amount, 0));
  v_deductions NUMERIC := GREATEST(0, COALESCE(p_deductions, 0));
  v_already_reversed NUMERIC := 0;
  v_remaining_refundable NUMERIC := 0;
  v_total_reversed NUMERIC := 0;
  v_unpaid_rev NUMERIC := 0;
  v_should_void BOOLEAN := false;
  v_was_voided BOOLEAN := false;
  v_pending_vendor BOOLEAN := COALESCE(p_pending_vendor_refund, false) AND v_vendor_refund > 0;
  v_vendor_status TEXT := 'none';
  v_new_status TEXT := NULL;
  v_result JSONB;
BEGIN
  PERFORM public.assert_module_permission(ARRAY['bookings', 'invoices', 'clients'], 'write');

  IF p_request_id IS NOT NULL AND to_regprocedure('public._idempotency_check(uuid,uuid)') IS NOT NULL THEN
    v_cached := public._idempotency_check(v_agency_id, p_request_id);
    IF v_cached IS NOT NULL THEN
      RETURN v_cached;
    END IF;
  END IF;

  IF COALESCE(p_amount, 0) < 0 OR COALESCE(p_vendor_refund_amount, 0) < 0 OR COALESCE(p_deductions, 0) < 0 THEN
    RAISE EXCEPTION 'Amounts cannot be negative';
  END IF;

  -- Void mode: treat p_amount from older clients as retained void fee when p_deductions = 0
  IF v_action = 'void' THEN
    IF v_deductions = 0 AND v_cash_refund > 0 THEN
      v_deductions := v_cash_refund;
    END IF;
    v_cash_refund := 0;
  END IF;

  IF p_booking_id IS NOT NULL THEN
    SELECT * INTO v_inv
    FROM public.booking_invoices
    WHERE id = p_booking_id AND agency_id = v_agency_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION '403 Forbidden: Booking invoice not found in your active agency';
    END IF;

    v_has_inv := true;
    v_was_voided := COALESCE(v_inv.is_void, false);
    v_party_id := COALESCE(v_party_id, v_inv.party_id);
    v_vendor_id := v_inv.vendor_id;

    IF v_was_voided OR LOWER(COALESCE(v_inv.payment_status, 'unpaid')) IN ('void', 'refunded', 'cancelled') THEN
      RAISE EXCEPTION 'Invoice % is already % and cannot be refunded again.', COALESCE(v_inv.invoice_no, ''), COALESCE(v_inv.payment_status, 'closed');
    END IF;

    SELECT COALESCE(SUM(COALESCE(r.client_refund_amount, r.refund_amount, 0) + COALESCE(r.deductions, 0)), 0)
    INTO v_already_reversed
    FROM public.refunds r
    WHERE r.agency_id = v_agency_id
      AND r.booking_id = p_booking_id
      AND COALESCE(r.is_deleted, false) = false;

    v_remaining_refundable := GREATEST(0, COALESCE(v_inv.paid_amount, 0) - v_already_reversed);

    IF v_action = 'refund' THEN
      IF v_cash_refund <= 0 THEN
        RAISE EXCEPTION 'Client refund amount must be greater than zero';
      END IF;
      IF (v_cash_refund + v_deductions) > v_remaining_refundable THEN
        RAISE EXCEPTION 'Refund + service charge (PKR %) exceeds remaining refundable amount paid (PKR %).',
          (v_cash_refund + v_deductions), v_remaining_refundable;
      END IF;
    END IF;
  END IF;

  IF v_party_id IS NOT NULL THEN
    PERFORM 1 FROM public.parties WHERE id = v_party_id AND agency_id = v_agency_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION '403 Forbidden: Party does not belong to your active agency';
    END IF;
  END IF;

  IF COALESCE(p_is_manual, false) THEN
    IF v_ref_no IS NULL OR v_ref_no ~* '^(__AUTO__|preview|auto-generated)$' THEN
      RAISE EXCEPTION 'Please enter a valid custom refund/void number';
    END IF;
  ELSE
    v_ref_no := public.next_unused_agency_number(
      v_agency_id,
      CASE WHEN v_action = 'void' THEN 'void' ELSE 'refund' END
    );
  END IF;

  IF v_cash_refund > 0 THEN
    v_acc_id := public.resolve_agency_account(v_agency_id, p_account_id, p_method, p_bank_name);
  END IF;

  IF v_vendor_refund > 0 THEN
    v_vendor_status := CASE WHEN v_pending_vendor THEN 'pending' ELSE 'received' END;
  ELSE
    v_vendor_status := 'none';
  END IF;

  v_total_reversed := CASE WHEN v_action = 'void' THEN 0 ELSE v_cash_refund + v_deductions END;

  v_should_void := COALESCE(p_void_invoice, false)
    OR v_action = 'void'
    OR (v_has_inv AND (
      (COALESCE(v_inv.client_amount, 0) > 0 AND (v_already_reversed + v_total_reversed) >= COALESCE(v_inv.client_amount, 0))
      OR (COALESCE(v_inv.paid_amount, 0) > 0 AND (v_already_reversed + v_total_reversed) >= COALESCE(v_inv.paid_amount, 0))
    ));

  INSERT INTO public.refunds (
    agency_id, client_id, booking_id, party_id, vendor_id, account_id, refund_no,
    refund_date, refund_amount, client_refund_amount, vendor_refund_amount,
    deductions, refund_type, payment_mode, bank_name, reason, notes,
    party_name, invoice_search, invoice_no, pnr, ticket_no,
    pending_vendor_refund, vendor_refund_status,
    vendor_refund_received_at, vendor_refund_account_id, vendor_refund_mode, vendor_refund_bank_name,
    created_by
  ) VALUES (
    v_agency_id, v_party_id, p_booking_id, v_party_id, v_vendor_id, v_acc_id, v_ref_no,
    v_rdate, v_cash_refund, v_cash_refund, v_vendor_refund,
    v_deductions, v_action, COALESCE(p_method, 'cash'), p_bank_name,
    p_reason, p_notes,
    COALESCE(p_party_name, (SELECT name FROM public.parties WHERE id = v_party_id)),
    COALESCE(p_invoice_search, v_inv.invoice_no),
    v_inv.invoice_no, v_inv.pnr, v_inv.ticket_no,
    v_pending_vendor, v_vendor_status,
    CASE WHEN v_vendor_status = 'received' THEN v_rdate ELSE NULL END,
    CASE WHEN v_vendor_status = 'received' THEN COALESCE(v_acc_id, public.resolve_agency_account(v_agency_id, p_account_id, p_method, p_bank_name)) ELSE NULL END,
    CASE WHEN v_vendor_status = 'received' THEN COALESCE(p_method, 'cash') ELSE NULL END,
    CASE WHEN v_vendor_status = 'received' THEN p_bank_name ELSE NULL END,
    auth.uid()
  )
  RETURNING id INTO v_ref_id;

  IF v_has_inv AND v_inv.id IS NOT NULL THEN
    v_new_status := public._recompute_booking_refund_status(v_inv.id, v_agency_id);

    IF v_should_void THEN
      INSERT INTO public.refund_void_records (
        agency_id, record_no, action_type, invoice_id, party_id, vendor_id,
        client_refund_amount, vendor_refund_amount, pending_vendor_refund,
        reason, payment_mode, account_id, created_by
      ) VALUES (
        v_agency_id, v_ref_no, v_action, v_inv.id, v_party_id, v_vendor_id,
        v_cash_refund, v_vendor_refund, v_pending_vendor,
        COALESCE(p_reason, 'Refund/Void'), COALESCE(p_method, 'cash'), v_acc_id, auth.uid()
      );
    END IF;
  END IF;

  -- Balanced double-entry for Client Refund + Service Charge Income
  IF v_action <> 'void' AND v_total_reversed > 0 THEN
    INSERT INTO public.central_journal_entries (
      agency_id, entry_group_id, entry_date, account_type, party_id, invoice_id, booking_id, refund_id,
      debit, credit, description, created_by
    ) VALUES (
      v_agency_id, v_group_id, v_rdate, 'revenue', v_party_id, p_booking_id, p_booking_id, v_ref_id,
      v_total_reversed, 0, 'Sales Returns / Refunds: ' || v_ref_no || COALESCE(' (' || p_reason || ')', ''), auth.uid()
    );

    IF v_cash_refund > 0 THEN
      INSERT INTO public.central_journal_entries (
        agency_id, entry_group_id, entry_date, account_type, account_id, invoice_id, booking_id, refund_id,
        debit, credit, description, created_by
      ) VALUES (
        v_agency_id, v_group_id, v_rdate, 'cash_bank', v_acc_id, p_booking_id, p_booking_id, v_ref_id,
        0, v_cash_refund, 'Refund Paid Out (' || v_ref_no || ')', auth.uid()
      );

      INSERT INTO public.transactions (
        agency_id, date, type, party_id, party_type, booking_id, account_id,
        debit, credit, method, reference_no, category, notes, legacy_source, legacy_id, created_by
      ) VALUES (
        v_agency_id, v_rdate, 'refund', v_party_id, COALESCE(p_party_type, 'client'), p_booking_id, v_acc_id,
        0, v_cash_refund, COALESCE(p_method, 'cash'), v_ref_no, 'Refund', COALESCE(p_notes, p_reason), 'refunds', v_ref_id, auth.uid()
      );
    END IF;

    IF v_deductions > 0 THEN
      INSERT INTO public.central_journal_entries (
        agency_id, entry_group_id, entry_date, account_type, party_id, invoice_id, booking_id, refund_id,
        debit, credit, description, created_by
      ) VALUES (
        v_agency_id, v_group_id, v_rdate, 'income', v_party_id, p_booking_id, p_booking_id, v_ref_id,
        0, v_deductions, 'Service Charge Income (' || v_ref_no || ')', auth.uid()
      );
    END IF;
  END IF;

  -- If booking becomes void/refunded and had unpaid balance, reverse unpaid receivable
  IF v_has_inv AND v_should_void AND NOT v_was_voided THEN
    v_unpaid_rev := GREATEST(0, COALESCE(v_inv.client_amount, 0) - v_already_reversed - v_total_reversed);
    IF v_unpaid_rev > 0 THEN
      INSERT INTO public.central_journal_entries (
        agency_id, entry_group_id, entry_date, account_type, party_id, invoice_id, booking_id, refund_id,
        debit, credit, description, is_reversal, created_by
      ) VALUES (
        v_agency_id, v_rev_group_id, v_rdate, 'receivable', v_inv.party_id, v_inv.id, v_inv.id, v_ref_id,
        0, v_unpaid_rev, 'Reversal (Unpaid Portion Voided) Invoice ' || COALESCE(v_inv.invoice_no, '') || ' (' || v_ref_no || ')', true, auth.uid()
      );

      INSERT INTO public.central_journal_entries (
        agency_id, entry_group_id, entry_date, account_type, invoice_id, booking_id, refund_id,
        debit, credit, description, is_reversal, created_by
      ) VALUES (
        v_agency_id, v_rev_group_id, v_rdate, 'revenue', v_inv.id, v_inv.id, v_ref_id,
        v_unpaid_rev, 0, 'Reversal (Unpaid Portion Voided) Sales Revenue: ' || COALESCE(v_inv.invoice_no, '') || ' (' || v_ref_no || ')', true, auth.uid()
      );
    END IF;
  END IF;

  -- Void mode retained fee (charges client receivable / credits Service Charge Income)
  IF v_action = 'void' AND v_deductions > 0 THEN
    INSERT INTO public.central_journal_entries (
      agency_id, entry_group_id, entry_date, account_type, party_id, invoice_id, booking_id, refund_id,
      debit, credit, description, created_by
    ) VALUES (
      v_agency_id, v_group_id, v_rdate, 'receivable', v_party_id, p_booking_id, p_booking_id, v_ref_id,
      v_deductions, 0, 'Void / Service Charge Fee (' || v_ref_no || ')', auth.uid()
    );
    INSERT INTO public.central_journal_entries (
      agency_id, entry_group_id, entry_date, account_type, party_id, invoice_id, booking_id, refund_id,
      debit, credit, description, created_by
    ) VALUES (
      v_agency_id, v_group_id, v_rdate, 'income', v_party_id, p_booking_id, p_booking_id, v_ref_id,
      0, v_deductions, 'Service Charge Income (' || v_ref_no || ')', auth.uid()
    );
  END IF;

  -- Balanced double-entry for Vendor Refund (Pending Receivable OR Immediate Receipt)
  IF v_vendor_refund > 0 THEN
    IF v_pending_vendor THEN
      INSERT INTO public.central_journal_entries (
        agency_id, entry_group_id, entry_date, account_type, party_id, invoice_id, booking_id, refund_id,
        debit, credit, description, created_by
      ) VALUES (
        v_agency_id, v_vendor_group_id, v_rdate, 'receivable', v_vendor_id, p_booking_id, p_booking_id, v_ref_id,
        v_vendor_refund, 0, 'Vendor Receivable (Pending Refund): ' || v_ref_no, auth.uid()
      );
      INSERT INTO public.central_journal_entries (
        agency_id, entry_group_id, entry_date, account_type, invoice_id, booking_id, refund_id,
        debit, credit, description, created_by
      ) VALUES (
        v_agency_id, v_vendor_group_id, v_rdate, 'expense', p_booking_id, p_booking_id, v_ref_id,
        0, v_vendor_refund, 'Ticket Cost Reversal (Vendor Refund): ' || v_ref_no, auth.uid()
      );
    ELSE
      v_vendor_acc_id := COALESCE(v_acc_id, public.resolve_agency_account(v_agency_id, p_account_id, p_method, p_bank_name));
      INSERT INTO public.central_journal_entries (
        agency_id, entry_group_id, entry_date, account_type, account_id, invoice_id, booking_id, refund_id,
        debit, credit, description, created_by
      ) VALUES (
        v_agency_id, v_vendor_group_id, v_rdate, 'cash_bank', v_vendor_acc_id, p_booking_id, p_booking_id, v_ref_id,
        v_vendor_refund, 0, 'Vendor Refund Received (' || v_ref_no || ')', auth.uid()
      );
      INSERT INTO public.central_journal_entries (
        agency_id, entry_group_id, entry_date, account_type, invoice_id, booking_id, refund_id,
        debit, credit, description, created_by
      ) VALUES (
        v_agency_id, v_vendor_group_id, v_rdate, 'expense', p_booking_id, p_booking_id, v_ref_id,
        0, v_vendor_refund, 'Ticket Cost Reversal (Vendor Refund): ' || v_ref_no, auth.uid()
      );
      INSERT INTO public.transactions (
        agency_id, date, type, party_id, party_type, booking_id, account_id,
        debit, credit, method, reference_no, category, notes, legacy_source, legacy_id, created_by
      ) VALUES (
        v_agency_id, v_rdate, 'payment_in', v_vendor_id, 'vendor', p_booking_id, v_vendor_acc_id,
        v_vendor_refund, 0, COALESCE(p_method, 'cash'), v_ref_no || '-VR', 'Vendor Refund', COALESCE(p_notes, p_reason),
        'refunds_vendor_receipt', v_ref_id, auth.uid()
      );
    END IF;
  ELSIF v_has_inv AND v_should_void AND NOT v_was_voided AND COALESCE(v_inv.vendor_payable, 0) > 0 THEN
    INSERT INTO public.central_journal_entries (
      agency_id, entry_group_id, entry_date, account_type, invoice_id, booking_id, refund_id,
      debit, credit, description, is_reversal, created_by
    ) VALUES (
      v_agency_id, v_vendor_group_id, v_rdate, 'expense', v_inv.id, v_inv.id, v_ref_id,
      0, v_inv.vendor_payable, 'Reversal (Void/Refund) Cost of Service: ' || COALESCE(v_inv.invoice_no, '') || ' (' || v_ref_no || ')', true, auth.uid()
    );
    INSERT INTO public.central_journal_entries (
      agency_id, entry_group_id, entry_date, account_type, party_id, invoice_id, booking_id, refund_id,
      debit, credit, description, is_reversal, created_by
    ) VALUES (
      v_agency_id, v_vendor_group_id, v_rdate, 'payable', v_inv.vendor_id, v_inv.id, v_inv.id, v_ref_id,
      v_inv.vendor_payable, 0, 'Reversal (Void/Refund) Vendor Payable: ' || COALESCE(v_inv.invoice_no, '') || ' (' || v_ref_no || ')', true, auth.uid()
    );
  END IF;

  IF v_party_id IS NOT NULL THEN
    PERFORM public.recalculate_party_balance(v_party_id, v_agency_id);
  END IF;
  IF v_vendor_id IS NOT NULL THEN
    PERFORM public.recalculate_party_balance(v_vendor_id, v_agency_id);
  END IF;

  v_result := jsonb_build_object(
    'success', true,
    'refund_id', v_ref_id,
    'refund_no', v_ref_no,
    'voided_invoice', v_should_void,
    'booking_status', v_new_status,
    'vendor_refund_status', v_vendor_status
  );

  IF p_request_id IS NOT NULL AND to_regprocedure('public._idempotency_store(uuid,uuid,text,jsonb)') IS NOT NULL THEN
    PERFORM public._idempotency_store(v_agency_id, p_request_id, 'record_refund', v_result);
  END IF;

  RETURN v_result;
END;
$function$;

-- 6. Receive Pending Vendor Refund (Dr Bank/Cash, Cr Vendor Receivable)
CREATE OR REPLACE FUNCTION public.receive_vendor_refund_atomic(
  p_refund_id UUID,
  p_account_id UUID DEFAULT NULL::uuid,
  p_method TEXT DEFAULT 'bank'::text,
  p_bank_name TEXT DEFAULT NULL::text,
  p_received_date DATE DEFAULT CURRENT_DATE,
  p_reference_no TEXT DEFAULT NULL::text,
  p_notes TEXT DEFAULT NULL::text,
  p_request_id UUID DEFAULT NULL::uuid
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_agency_id UUID := public.assert_agency_scope(NULL);
  v_cached JSONB;
  v_ref public.refunds%ROWTYPE;
  v_inv public.booking_invoices%ROWTYPE;
  v_vendor_id UUID;
  v_acc_id UUID;
  v_group_id UUID := gen_random_uuid();
  v_rdate DATE := COALESCE(p_received_date, public.karachi_today());
  v_method TEXT := LOWER(COALESCE(p_method, 'bank'));
  v_ref_no TEXT;
  v_vendor_amt NUMERIC;
  v_result JSONB;
BEGIN
  PERFORM public.assert_module_permission(ARRAY['bookings', 'invoices', 'clients'], 'write');

  IF p_request_id IS NOT NULL AND to_regprocedure('public._idempotency_check(uuid,uuid)') IS NOT NULL THEN
    v_cached := public._idempotency_check(v_agency_id, p_request_id);
    IF v_cached IS NOT NULL THEN
      RETURN v_cached;
    END IF;
  END IF;

  SELECT * INTO v_ref
  FROM public.refunds
  WHERE id = p_refund_id
    AND agency_id = v_agency_id
  FOR UPDATE;

  IF NOT FOUND OR COALESCE(v_ref.is_deleted, false) THEN
    RAISE EXCEPTION 'Refund record not found in your active agency';
  END IF;

  v_vendor_amt := GREATEST(0, COALESCE(v_ref.vendor_refund_amount, 0));
  IF v_vendor_amt <= 0 THEN
    RAISE EXCEPTION 'This refund does not have a vendor refund amount.';
  END IF;

  IF COALESCE(v_ref.vendor_refund_status, 'none') = 'received' THEN
    RAISE EXCEPTION 'Vendor refund for % has already been received.', COALESCE(v_ref.refund_no, p_refund_id::text);
  END IF;

  v_vendor_id := v_ref.vendor_id;
  IF v_vendor_id IS NULL AND v_ref.booking_id IS NOT NULL THEN
    SELECT * INTO v_inv
    FROM public.booking_invoices
    WHERE id = v_ref.booking_id AND agency_id = v_agency_id;
    IF FOUND THEN
      v_vendor_id := v_inv.vendor_id;
    END IF;
  END IF;

  v_acc_id := public.resolve_agency_account(v_agency_id, p_account_id, v_method, p_bank_name);
  IF v_acc_id IS NULL THEN
    RAISE EXCEPTION 'Please select a valid Cash or Bank account to receive the vendor refund.';
  END IF;

  v_ref_no := COALESCE(v_ref.refund_no, 'REF-' || UPPER(LEFT(v_ref.id::text, 6)));

  INSERT INTO public.central_journal_entries (
    agency_id, entry_group_id, entry_date, account_type, account_id, invoice_id, booking_id, refund_id,
    debit, credit, description, created_by
  ) VALUES (
    v_agency_id, v_group_id, v_rdate, 'cash_bank', v_acc_id, v_ref.booking_id, v_ref.booking_id, v_ref.id,
    v_vendor_amt, 0, 'Vendor Refund Received (' || v_ref_no || ')', auth.uid()
  );

  INSERT INTO public.central_journal_entries (
    agency_id, entry_group_id, entry_date, account_type, party_id, invoice_id, booking_id, refund_id,
    debit, credit, description, created_by
  ) VALUES (
    v_agency_id, v_group_id, v_rdate, 'receivable', v_vendor_id, v_ref.booking_id, v_ref.booking_id, v_ref.id,
    0, v_vendor_amt, 'Vendor Receivable Settled (' || v_ref_no || ')', auth.uid()
  );

  INSERT INTO public.transactions (
    agency_id, date, type, party_id, party_type, booking_id, account_id,
    debit, credit, method, reference_no, category, notes, legacy_source, legacy_id, created_by
  ) VALUES (
    v_agency_id, v_rdate, 'payment_in', v_vendor_id, 'vendor', v_ref.booking_id, v_acc_id,
    v_vendor_amt, 0, v_method, COALESCE(NULLIF(TRIM(p_reference_no), ''), v_ref_no || '-VR'),
    'Vendor Refund', COALESCE(NULLIF(TRIM(p_notes), ''), 'Received pending vendor refund for ' || v_ref_no),
    'refunds_vendor_receipt', v_ref.id, auth.uid()
  );

  UPDATE public.refunds
  SET
    vendor_id = COALESCE(vendor_id, v_vendor_id),
    pending_vendor_refund = false,
    vendor_refund_status = 'received',
    vendor_refund_received_at = v_rdate,
    vendor_refund_account_id = v_acc_id,
    vendor_refund_mode = v_method,
    vendor_refund_bank_name = CASE WHEN v_method = 'bank' THEN p_bank_name ELSE NULL END,
    vendor_refund_ref_no = NULLIF(TRIM(COALESCE(p_reference_no, '')), ''),
    updated_at = now()
  WHERE id = v_ref.id
    AND agency_id = v_agency_id;

  IF v_ref.refund_no IS NOT NULL THEN
    UPDATE public.refund_void_records
    SET pending_vendor_refund = false
    WHERE agency_id = v_agency_id
      AND record_no = v_ref.refund_no;
  END IF;

  IF v_vendor_id IS NOT NULL THEN
    PERFORM public.recalculate_party_balance(v_vendor_id, v_agency_id);
  END IF;

  v_result := jsonb_build_object(
    'success', true,
    'refund_id', v_ref.id,
    'refund_no', v_ref_no,
    'vendor_refund_status', 'received',
    'vendor_refund_amount', v_vendor_amt,
    'account_id', v_acc_id
  );

  IF p_request_id IS NOT NULL AND to_regprocedure('public._idempotency_store(uuid,uuid,text,jsonb)') IS NOT NULL THEN
    PERFORM public._idempotency_store(v_agency_id, p_request_id, 'receive_vendor_refund', v_result);
  END IF;

  RETURN v_result;
END;
$function$;

-- 7. Update edit_refund_atomic (reverses & reposts all refund legs including Service Charge Income)
CREATE OR REPLACE FUNCTION public.edit_refund_atomic(
  p_refund_id UUID,
  p_reason TEXT,
  p_refund_amount NUMERIC DEFAULT NULL::numeric,
  p_vendor_refund_amount NUMERIC DEFAULT NULL::numeric,
  p_deductions NUMERIC DEFAULT NULL::numeric,
  p_refund_reason TEXT DEFAULT NULL::text,
  p_notes TEXT DEFAULT NULL::text,
  p_request_id UUID DEFAULT NULL::uuid
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_agency_id UUID := public.assert_agency_scope(NULL);
  v_cached JSONB;
  v_old public.refunds%ROWTYPE;
  v_reason TEXT := TRIM(COALESCE(p_reason, ''));
  v_editor_name TEXT;

  v_old_client_amt NUMERIC;
  v_new_client_amt NUMERIC;
  v_old_vendor_amt NUMERIC;
  v_new_vendor_amt NUMERIC;
  v_old_deductions NUMERIC;
  v_new_deductions NUMERIC;
  v_new_refund_reason TEXT;
  v_new_notes TEXT;
  v_refund_type TEXT;
  v_acc_id UUID;
  v_vendor_acc_id UUID;
  v_party_id UUID;
  v_vendor_id UUID := NULL;
  v_inv public.booking_invoices%ROWTYPE;
  v_has_inv BOOLEAN := false;
  v_other_reversed NUMERIC := 0;
  v_max_allowed NUMERIC := 0;
  v_total_reversed NUMERIC := 0;
  v_unpaid_rev NUMERIC := 0;
  v_should_void BOOLEAN := false;

  v_old_diff JSONB := '{}'::jsonb;
  v_new_diff JSONB := '{}'::jsonb;
  v_changed_fields TEXT[] := '{}'::text[];
  v_affects_ledger BOOLEAN := false;

  v_rev_group_id UUID := gen_random_uuid();
  v_new_group_id UUID := gen_random_uuid();
  v_new_vendor_group_id UUID := gen_random_uuid();
  v_new_rev_group_id UUID := gen_random_uuid();
  v_je RECORD;
  v_tx RECORD;
  v_rev_tx_id UUID;
  v_ref_no TEXT;
  v_now TIMESTAMPTZ := now();
  v_new_status TEXT := NULL;
  v_result JSONB;
BEGIN
  PERFORM public.assert_module_permission(ARRAY['bookings', 'invoices', 'clients'], 'write');

  IF NOT public.agency_license_ok(v_agency_id) THEN
    RAISE EXCEPTION 'Trial or license has expired. Please renew your plan to edit refunds. Viewing and exporting remain available.';
  END IF;

  IF p_request_id IS NOT NULL AND to_regprocedure('public._idempotency_check(uuid,uuid)') IS NOT NULL THEN
    v_cached := public._idempotency_check(v_agency_id, p_request_id);
    IF v_cached IS NOT NULL THEN
      RETURN v_cached;
    END IF;
  END IF;

  IF v_reason = '' THEN
    RAISE EXCEPTION 'Edit reason is required';
  END IF;

  SELECT * INTO v_old
  FROM public.refunds
  WHERE id = p_refund_id
    AND agency_id = v_agency_id
  FOR UPDATE;

  IF NOT FOUND OR COALESCE(v_old.is_deleted, false) THEN
    RAISE EXCEPTION '403 Forbidden: Refund record not found in your active agency';
  END IF;

  v_refund_type := LOWER(COALESCE(v_old.refund_type, 'refund'));
  v_old_client_amt := COALESCE(v_old.client_refund_amount, v_old.refund_amount, 0);
  v_new_client_amt := COALESCE(p_refund_amount, v_old_client_amt);
  v_old_vendor_amt := COALESCE(v_old.vendor_refund_amount, 0);
  v_new_vendor_amt := COALESCE(p_vendor_refund_amount, v_old_vendor_amt);
  v_old_deductions := COALESCE(v_old.deductions, 0);
  v_new_deductions := COALESCE(p_deductions, v_old_deductions);

  IF v_new_client_amt < 0 OR v_new_vendor_amt < 0 OR v_new_deductions < 0 THEN
    RAISE EXCEPTION 'Amounts cannot be negative';
  END IF;

  IF v_refund_type <> 'void' AND v_new_client_amt <= 0 THEN
    RAISE EXCEPTION 'Amount must be greater than zero';
  END IF;

  v_party_id := COALESCE(v_old.party_id, v_old.client_id);
  v_vendor_id := v_old.vendor_id;

  IF v_old.booking_id IS NOT NULL THEN
    SELECT * INTO v_inv
    FROM public.booking_invoices
    WHERE id = v_old.booking_id
      AND agency_id = v_agency_id
    FOR UPDATE;

    IF FOUND THEN
      v_has_inv := true;
      v_party_id := COALESCE(v_party_id, v_inv.party_id);
      v_vendor_id := COALESCE(v_vendor_id, v_inv.vendor_id);

      SELECT COALESCE(SUM(COALESCE(r.client_refund_amount, r.refund_amount, 0) + COALESCE(r.deductions, 0)), 0)
      INTO v_other_reversed
      FROM public.refunds r
      WHERE r.agency_id = v_agency_id
        AND r.booking_id = v_inv.id
        AND r.id <> v_old.id
        AND COALESCE(r.is_deleted, false) = false;

      v_max_allowed := GREATEST(0, COALESCE(v_inv.paid_amount, 0) - v_other_reversed);
      IF v_refund_type <> 'void'
         AND (v_new_client_amt + v_new_deductions) > v_max_allowed
         AND (v_new_client_amt + v_new_deductions) > (v_old_client_amt + v_old_deductions) THEN
        RAISE EXCEPTION 'Refund + service charge (PKR %) cannot exceed remaining paid amount (PKR %).',
          (v_new_client_amt + v_new_deductions), v_max_allowed;
      END IF;
    END IF;
  END IF;

  v_new_refund_reason := CASE
    WHEN p_refund_reason IS NOT NULL THEN NULLIF(TRIM(p_refund_reason), '')
    ELSE v_old.reason
  END;

  IF v_new_refund_reason IS NULL THEN
    RAISE EXCEPTION 'Please provide a refund or void reason';
  END IF;

  v_new_notes := CASE
    WHEN p_notes IS NOT NULL THEN NULLIF(TRIM(p_notes), '')
    ELSE v_old.notes
  END;

  IF v_new_client_amt IS DISTINCT FROM v_old_client_amt THEN
    v_old_diff := v_old_diff || jsonb_build_object('refund_amount', v_old_client_amt);
    v_new_diff := v_new_diff || jsonb_build_object('refund_amount', v_new_client_amt);
    v_changed_fields := array_append(v_changed_fields, 'refund_amount');
    v_affects_ledger := true;
  END IF;

  IF v_new_vendor_amt IS DISTINCT FROM v_old_vendor_amt THEN
    v_old_diff := v_old_diff || jsonb_build_object('vendor_refund_amount', v_old_vendor_amt);
    v_new_diff := v_new_diff || jsonb_build_object('vendor_refund_amount', v_new_vendor_amt);
    v_changed_fields := array_append(v_changed_fields, 'vendor_refund_amount');
    v_affects_ledger := true;
  END IF;

  IF v_new_deductions IS DISTINCT FROM v_old_deductions THEN
    v_old_diff := v_old_diff || jsonb_build_object('deductions', v_old_deductions);
    v_new_diff := v_new_diff || jsonb_build_object('deductions', v_new_deductions);
    v_changed_fields := array_append(v_changed_fields, 'deductions');
    v_affects_ledger := true;
  END IF;

  IF v_new_refund_reason IS DISTINCT FROM v_old.reason THEN
    v_old_diff := v_old_diff || jsonb_build_object('reason', v_old.reason);
    v_new_diff := v_new_diff || jsonb_build_object('reason', v_new_refund_reason);
    v_changed_fields := array_append(v_changed_fields, 'reason');
  END IF;

  IF v_new_notes IS DISTINCT FROM v_old.notes THEN
    v_old_diff := v_old_diff || jsonb_build_object('notes', v_old.notes);
    v_new_diff := v_new_diff || jsonb_build_object('notes', v_new_notes);
    v_changed_fields := array_append(v_changed_fields, 'notes');
  END IF;

  IF COALESCE(array_length(v_changed_fields, 1), 0) = 0 THEN
    v_result := jsonb_build_object(
      'success', true,
      'no_changes', true,
      'refund_id', v_old.id,
      'refund_no', COALESCE(v_old.refund_no, 'REF-' || UPPER(LEFT(v_old.id::text, 6)))
    );
    IF p_request_id IS NOT NULL AND to_regprocedure('public._idempotency_store(uuid,uuid,text,jsonb)') IS NOT NULL THEN
      PERFORM public._idempotency_store(v_agency_id, p_request_id, 'edit_refund', v_result);
    END IF;
    RETURN v_result;
  END IF;

  v_ref_no := COALESCE(v_old.refund_no, 'REF-' || UPPER(LEFT(v_old.id::text, 6)));

  IF v_old.account_id IS NOT NULL THEN
    v_acc_id := v_old.account_id;
  ELSIF v_old_client_amt > 0 OR v_new_client_amt > 0 THEN
    v_acc_id := public.resolve_agency_account(v_agency_id, NULL, COALESCE(v_old.payment_mode, 'cash'), v_old.bank_name);
  ELSE
    v_acc_id := NULL;
  END IF;

  IF v_affects_ledger THEN
    -- Reverse all prior non-reversed central_journal_entries for this refund
    FOR v_je IN
      SELECT *
      FROM public.central_journal_entries
      WHERE agency_id = v_agency_id
        AND refund_id = v_old.id
        AND COALESCE(is_reversal, false) = false
        AND NOT EXISTS (
          SELECT 1 FROM public.central_journal_entries rev
          WHERE rev.reversed_entry_id = public.central_journal_entries.id
        )
    LOOP
      INSERT INTO public.central_journal_entries (
        agency_id, entry_group_id, entry_date, account_type, account_id, party_id,
        invoice_id, booking_id, refund_id, debit, credit, description,
        is_reversal, reversed_entry_id, created_by
      ) VALUES (
        v_agency_id, v_rev_group_id, v_old.refund_date, v_je.account_type, v_je.account_id, v_je.party_id,
        v_je.invoice_id, v_je.booking_id, v_old.id, v_je.credit, v_je.debit,
        'Reversal (Edit) ' || COALESCE(v_je.description, v_ref_no) || ' — ' || v_reason,
        true, v_je.id, auth.uid()
      );
    END LOOP;

    -- Reverse active transactions linked to this refund
    FOR v_tx IN
      SELECT *
      FROM public.transactions
      WHERE agency_id = v_agency_id
        AND reversed_of IS NULL
        AND (
          (legacy_source IN ('refunds', 'refunds_vendor_receipt') AND legacy_id = v_old.id)
          OR (type = 'refund' AND v_old.refund_no IS NOT NULL AND reference_no = v_old.refund_no)
        )
      FOR UPDATE
    LOOP
      INSERT INTO public.transactions (
        agency_id, date, type, party_id, party_type, booking_id, account_id,
        debit, credit, method, reference_no, category, notes, reversed_of,
        legacy_source, legacy_id, created_by
      ) VALUES (
        v_agency_id, v_old.refund_date, 'adjustment', v_tx.party_id, v_tx.party_type,
        v_tx.booking_id, v_tx.account_id, v_tx.credit, v_tx.debit, v_tx.method,
        'REV-' || COALESCE(v_tx.reference_no, v_ref_no),
        'Reversal', 'Edit Reversal (' || v_ref_no || '): ' || v_reason,
        v_tx.id, v_tx.legacy_source, v_old.id, auth.uid()
      )
      RETURNING id INTO v_rev_tx_id;

      UPDATE public.transactions
      SET reversed_of = v_rev_tx_id,
          notes = COALESCE(NULLIF(notes, '') || ' | ', '') || 'REVERSED ON EDIT: ' || v_reason,
          updated_at = v_now
      WHERE id = v_tx.id
        AND agency_id = v_agency_id;
    END LOOP;

    -- Repost updated client refund + service charge legs
    v_total_reversed := CASE WHEN v_refund_type = 'void' THEN 0 ELSE v_new_client_amt + v_new_deductions END;
    v_should_void := v_refund_type = 'void'
      OR (v_has_inv AND (
        (COALESCE(v_inv.client_amount, 0) > 0 AND (v_other_reversed + v_total_reversed) >= COALESCE(v_inv.client_amount, 0))
        OR (COALESCE(v_inv.paid_amount, 0) > 0 AND (v_other_reversed + v_total_reversed) >= COALESCE(v_inv.paid_amount, 0))
      ));

    IF v_refund_type <> 'void' AND v_total_reversed > 0 THEN
      INSERT INTO public.central_journal_entries (
        agency_id, entry_group_id, entry_date, account_type, party_id, invoice_id, booking_id, refund_id,
        debit, credit, description, created_by
      ) VALUES (
        v_agency_id, v_new_group_id, v_old.refund_date, 'revenue', v_party_id, v_old.booking_id, v_old.booking_id, v_old.id,
        v_total_reversed, 0, 'Edited Sales Returns / Refunds: ' || v_ref_no || COALESCE(' (' || v_new_refund_reason || ')', ''), auth.uid()
      );

      IF v_new_client_amt > 0 THEN
        INSERT INTO public.central_journal_entries (
          agency_id, entry_group_id, entry_date, account_type, account_id, invoice_id, booking_id, refund_id,
          debit, credit, description, created_by
        ) VALUES (
          v_agency_id, v_new_group_id, v_old.refund_date, 'cash_bank', v_acc_id, v_old.booking_id, v_old.booking_id, v_old.id,
          0, v_new_client_amt, 'Edited Refund Paid Out (' || v_ref_no || ')', auth.uid()
        );

        INSERT INTO public.transactions (
          agency_id, date, type, party_id, party_type, booking_id, account_id,
          debit, credit, method, reference_no, category, notes, legacy_source, legacy_id, created_by
        ) VALUES (
          v_agency_id, v_old.refund_date, 'refund', v_party_id, 'client', v_old.booking_id, v_acc_id,
          0, v_new_client_amt, LOWER(COALESCE(v_old.payment_mode, 'cash')), v_ref_no, 'Refund',
          COALESCE(v_new_notes, v_new_refund_reason), 'refunds', v_old.id, auth.uid()
        );
      END IF;

      IF v_new_deductions > 0 THEN
        INSERT INTO public.central_journal_entries (
          agency_id, entry_group_id, entry_date, account_type, party_id, invoice_id, booking_id, refund_id,
          debit, credit, description, created_by
        ) VALUES (
          v_agency_id, v_new_group_id, v_old.refund_date, 'income', v_party_id, v_old.booking_id, v_old.booking_id, v_old.id,
          0, v_new_deductions, 'Edited Service Charge Income (' || v_ref_no || ')', auth.uid()
        );
      END IF;
    END IF;

    IF v_has_inv AND v_should_void THEN
      v_unpaid_rev := GREATEST(0, COALESCE(v_inv.client_amount, 0) - v_other_reversed - v_total_reversed);
      IF v_unpaid_rev > 0 THEN
        INSERT INTO public.central_journal_entries (
          agency_id, entry_group_id, entry_date, account_type, party_id, invoice_id, booking_id, refund_id,
          debit, credit, description, created_by
        ) VALUES (
          v_agency_id, v_new_rev_group_id, v_old.refund_date, 'receivable', v_inv.party_id, v_inv.id, v_inv.id, v_old.id,
          0, v_unpaid_rev, 'Edited Reversal (Unpaid Portion Voided) Invoice ' || COALESCE(v_inv.invoice_no, '') || ' (' || v_ref_no || ')', auth.uid()
        );
        INSERT INTO public.central_journal_entries (
          agency_id, entry_group_id, entry_date, account_type, invoice_id, booking_id, refund_id,
          debit, credit, description, created_by
        ) VALUES (
          v_agency_id, v_new_rev_group_id, v_old.refund_date, 'revenue', v_inv.id, v_inv.id, v_old.id,
          v_unpaid_rev, 0, 'Edited Reversal (Unpaid Portion Voided) Sales Revenue: ' || COALESCE(v_inv.invoice_no, '') || ' (' || v_ref_no || ')', auth.uid()
        );
      END IF;
    END IF;

    IF v_refund_type = 'void' AND v_new_deductions > 0 THEN
      INSERT INTO public.central_journal_entries (
        agency_id, entry_group_id, entry_date, account_type, party_id, invoice_id, booking_id, refund_id,
        debit, credit, description, created_by
      ) VALUES (
        v_agency_id, v_new_group_id, v_old.refund_date, 'receivable', v_party_id, v_old.booking_id, v_old.booking_id, v_old.id,
        v_new_deductions, 0, 'Edited Void / Service Charge Fee (' || v_ref_no || ')', auth.uid()
      );
      INSERT INTO public.central_journal_entries (
        agency_id, entry_group_id, entry_date, account_type, party_id, invoice_id, booking_id, refund_id,
        debit, credit, description, created_by
      ) VALUES (
        v_agency_id, v_new_group_id, v_old.refund_date, 'income', v_party_id, v_old.booking_id, v_old.booking_id, v_old.id,
        0, v_new_deductions, 'Edited Service Charge Income (' || v_ref_no || ')', auth.uid()
      );
    END IF;

    -- Repost updated vendor refund legs
    IF v_new_vendor_amt > 0 THEN
      IF COALESCE(v_old.vendor_refund_status, 'none') = 'pending' OR (COALESCE(v_old.pending_vendor_refund, false) AND COALESCE(v_old.vendor_refund_status, 'none') <> 'received') THEN
        INSERT INTO public.central_journal_entries (
          agency_id, entry_group_id, entry_date, account_type, party_id, invoice_id, booking_id, refund_id,
          debit, credit, description, created_by
        ) VALUES (
          v_agency_id, v_new_vendor_group_id, v_old.refund_date, 'receivable', v_vendor_id, v_old.booking_id, v_old.booking_id, v_old.id,
          v_new_vendor_amt, 0, 'Edited Vendor Receivable (Pending Refund): ' || v_ref_no, auth.uid()
        );
        INSERT INTO public.central_journal_entries (
          agency_id, entry_group_id, entry_date, account_type, invoice_id, booking_id, refund_id,
          debit, credit, description, created_by
        ) VALUES (
          v_agency_id, v_new_vendor_group_id, v_old.refund_date, 'expense', v_old.booking_id, v_old.booking_id, v_old.id,
          0, v_new_vendor_amt, 'Edited Ticket Cost Reversal (Vendor Refund): ' || v_ref_no, auth.uid()
        );
      ELSE
        v_vendor_acc_id := COALESCE(v_old.vendor_refund_account_id, v_acc_id, public.resolve_agency_account(v_agency_id, NULL, COALESCE(v_old.payment_mode, 'cash'), v_old.bank_name));
        INSERT INTO public.central_journal_entries (
          agency_id, entry_group_id, entry_date, account_type, account_id, invoice_id, booking_id, refund_id,
          debit, credit, description, created_by
        ) VALUES (
          v_agency_id, v_new_vendor_group_id, COALESCE(v_old.vendor_refund_received_at, v_old.refund_date), 'cash_bank', v_vendor_acc_id, v_old.booking_id, v_old.booking_id, v_old.id,
          v_new_vendor_amt, 0, 'Edited Vendor Refund Received (' || v_ref_no || ')', auth.uid()
        );
        INSERT INTO public.central_journal_entries (
          agency_id, entry_group_id, entry_date, account_type, invoice_id, booking_id, refund_id,
          debit, credit, description, created_by
        ) VALUES (
          v_agency_id, v_new_vendor_group_id, COALESCE(v_old.vendor_refund_received_at, v_old.refund_date), 'expense', v_old.booking_id, v_old.booking_id, v_old.id,
          0, v_new_vendor_amt, 'Edited Ticket Cost Reversal (Vendor Refund): ' || v_ref_no, auth.uid()
        );
        INSERT INTO public.transactions (
          agency_id, date, type, party_id, party_type, booking_id, account_id,
          debit, credit, method, reference_no, category, notes, legacy_source, legacy_id, created_by
        ) VALUES (
          v_agency_id, COALESCE(v_old.vendor_refund_received_at, v_old.refund_date), 'payment_in', v_vendor_id, 'vendor', v_old.booking_id, v_vendor_acc_id,
          v_new_vendor_amt, 0, LOWER(COALESCE(v_old.vendor_refund_mode, v_old.payment_mode, 'cash')), v_ref_no || '-VR', 'Vendor Refund',
          COALESCE(v_new_notes, v_new_refund_reason), 'refunds_vendor_receipt', v_old.id, auth.uid()
        );
      END IF;
    ELSIF v_has_inv AND v_should_void AND COALESCE(v_inv.vendor_payable, 0) > 0 THEN
      INSERT INTO public.central_journal_entries (
        agency_id, entry_group_id, entry_date, account_type, invoice_id, booking_id, refund_id,
        debit, credit, description, created_by
      ) VALUES (
        v_agency_id, v_new_vendor_group_id, v_old.refund_date, 'expense', v_inv.id, v_inv.id, v_old.id,
        0, v_inv.vendor_payable, 'Edited Reversal Cost of Service: ' || COALESCE(v_inv.invoice_no, '') || ' (' || v_ref_no || ')', auth.uid()
      );
      INSERT INTO public.central_journal_entries (
        agency_id, entry_group_id, entry_date, account_type, party_id, invoice_id, booking_id, refund_id,
        debit, credit, description, created_by
      ) VALUES (
        v_agency_id, v_new_vendor_group_id, v_old.refund_date, 'payable', v_inv.vendor_id, v_inv.id, v_inv.id, v_old.id,
        v_inv.vendor_payable, 0, 'Edited Reversal Vendor Payable: ' || COALESCE(v_inv.invoice_no, '') || ' (' || v_ref_no || ')', auth.uid()
      );
    END IF;
  END IF;

  IF v_old.refund_no IS NOT NULL THEN
    UPDATE public.refund_void_records
    SET client_refund_amount = v_new_client_amt,
        vendor_refund_amount = v_new_vendor_amt,
        reason = v_new_refund_reason
    WHERE agency_id = v_agency_id
      AND record_no = v_old.refund_no;
  END IF;

  UPDATE public.refunds
  SET refund_amount = v_new_client_amt,
      client_refund_amount = v_new_client_amt,
      vendor_refund_amount = v_new_vendor_amt,
      deductions = v_new_deductions,
      reason = v_new_refund_reason,
      notes = v_new_notes,
      account_id = v_acc_id,
      vendor_refund_status = CASE WHEN v_new_vendor_amt <= 0 THEN 'none' ELSE vendor_refund_status END,
      pending_vendor_refund = CASE WHEN v_new_vendor_amt <= 0 THEN false ELSE pending_vendor_refund END,
      is_edited = true,
      edit_count = COALESCE(edit_count, 0) + 1,
      last_edited_at = v_now,
      last_edited_by = auth.uid(),
      updated_at = v_now
  WHERE id = v_old.id
    AND agency_id = v_agency_id;

  IF v_has_inv AND v_inv.id IS NOT NULL THEN
    v_new_status := public._recompute_booking_refund_status(v_inv.id, v_agency_id);
  END IF;

  IF v_affects_ledger THEN
    IF v_party_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.parties WHERE id = v_party_id AND agency_id = v_agency_id
    ) THEN
      PERFORM public.recalculate_party_balance(v_party_id, v_agency_id);
    END IF;

    IF v_vendor_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.parties WHERE id = v_vendor_id AND agency_id = v_agency_id
    ) THEN
      PERFORM public.recalculate_party_balance(v_vendor_id, v_agency_id);
    END IF;
  END IF;

  v_editor_name := public._resolve_editor_name(auth.uid());

  INSERT INTO public.document_edit_history (
    agency_id, document_type, document_id, document_no,
    edited_by, edited_by_name, edited_at, reason,
    old_values, new_values, changed_fields, affected_ledger, reversal_group_id
  ) VALUES (
    v_agency_id, 'refund', v_old.id, v_ref_no,
    auth.uid(), v_editor_name, v_now, v_reason,
    v_old_diff, v_new_diff, v_changed_fields, v_affects_ledger,
    CASE WHEN v_affects_ledger THEN v_rev_group_id ELSE NULL END
  );

  v_result := jsonb_build_object(
    'success', true,
    'no_changes', false,
    'refund_id', v_old.id,
    'refund_no', v_ref_no,
    'refund_amount', v_new_client_amt,
    'vendor_refund_amount', v_new_vendor_amt,
    'deductions', v_new_deductions,
    'booking_status', v_new_status,
    'affected_ledger', v_affects_ledger,
    'changed_fields', v_changed_fields,
    'last_edited_at', v_now
  );

  IF p_request_id IS NOT NULL AND to_regprocedure('public._idempotency_store(uuid,uuid,text,jsonb)') IS NOT NULL THEN
    PERFORM public._idempotency_store(v_agency_id, p_request_id, 'edit_refund', v_result);
  END IF;
  RETURN v_result;
END;
$function$;

-- 8. Soft-delete refund & reverse all posted journal/transaction entries + restore booking status
CREATE OR REPLACE FUNCTION public.delete_refund_atomic(
  p_refund_id UUID,
  p_reason TEXT DEFAULT 'Deleted refund record'::text,
  p_request_id UUID DEFAULT NULL::uuid
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_agency_id UUID := public.assert_agency_scope(NULL);
  v_cached JSONB;
  v_old public.refunds%ROWTYPE;
  v_reason TEXT := COALESCE(NULLIF(TRIM(p_reason), ''), 'Deleted refund record');
  v_rev_group_id UUID := gen_random_uuid();
  v_je RECORD;
  v_tx RECORD;
  v_rev_tx_id UUID;
  v_ref_no TEXT;
  v_party_id UUID;
  v_vendor_id UUID;
  v_new_status TEXT := NULL;
  v_now TIMESTAMPTZ := now();
  v_result JSONB;
BEGIN
  PERFORM public.assert_module_permission(ARRAY['bookings', 'invoices', 'clients'], 'write');

  IF p_request_id IS NOT NULL AND to_regprocedure('public._idempotency_check(uuid,uuid)') IS NOT NULL THEN
    v_cached := public._idempotency_check(v_agency_id, p_request_id);
    IF v_cached IS NOT NULL THEN
      RETURN v_cached;
    END IF;
  END IF;

  SELECT * INTO v_old
  FROM public.refunds
  WHERE id = p_refund_id
    AND agency_id = v_agency_id
  FOR UPDATE;

  IF NOT FOUND OR COALESCE(v_old.is_deleted, false) THEN
    RAISE EXCEPTION 'Refund record not found or already deleted';
  END IF;

  v_ref_no := COALESCE(v_old.refund_no, 'REF-' || UPPER(LEFT(v_old.id::text, 6)));
  v_party_id := COALESCE(v_old.party_id, v_old.client_id);
  v_vendor_id := v_old.vendor_id;

  IF v_vendor_id IS NULL AND v_old.booking_id IS NOT NULL THEN
    SELECT vendor_id INTO v_vendor_id
    FROM public.booking_invoices
    WHERE id = v_old.booking_id AND agency_id = v_agency_id;
  END IF;

  FOR v_je IN
    SELECT *
    FROM public.central_journal_entries
    WHERE agency_id = v_agency_id
      AND refund_id = v_old.id
      AND COALESCE(is_reversal, false) = false
      AND NOT EXISTS (
        SELECT 1 FROM public.central_journal_entries rev
        WHERE rev.reversed_entry_id = public.central_journal_entries.id
      )
  LOOP
    INSERT INTO public.central_journal_entries (
      agency_id, entry_group_id, entry_date, account_type, account_id, party_id,
      invoice_id, booking_id, refund_id, debit, credit, description,
      is_reversal, reversed_entry_id, created_by
    ) VALUES (
      v_agency_id, v_rev_group_id, v_old.refund_date, v_je.account_type, v_je.account_id, v_je.party_id,
      v_je.invoice_id, v_je.booking_id, v_old.id, v_je.credit, v_je.debit,
      'Reversal (Deleted) ' || COALESCE(v_je.description, v_ref_no) || ' — ' || v_reason,
      true, v_je.id, auth.uid()
    );
  END LOOP;

  FOR v_tx IN
    SELECT *
    FROM public.transactions
    WHERE agency_id = v_agency_id
      AND reversed_of IS NULL
      AND (
        (legacy_source IN ('refunds', 'refunds_vendor_receipt') AND legacy_id = v_old.id)
        OR (type = 'refund' AND v_old.refund_no IS NOT NULL AND reference_no = v_old.refund_no)
      )
    FOR UPDATE
  LOOP
    INSERT INTO public.transactions (
      agency_id, date, type, party_id, party_type, booking_id, account_id,
      debit, credit, method, reference_no, category, notes, reversed_of,
      legacy_source, legacy_id, created_by
    ) VALUES (
      v_agency_id, v_old.refund_date, 'adjustment', v_tx.party_id, v_tx.party_type,
      v_tx.booking_id, v_tx.account_id, v_tx.credit, v_tx.debit, v_tx.method,
      'DEL-' || COALESCE(v_tx.reference_no, v_ref_no),
      'Reversal', 'Deleted Refund (' || v_ref_no || '): ' || v_reason,
      v_tx.id, v_tx.legacy_source, v_old.id, auth.uid()
    )
    RETURNING id INTO v_rev_tx_id;

    UPDATE public.transactions
    SET reversed_of = v_rev_tx_id,
        notes = COALESCE(NULLIF(notes, '') || ' | ', '') || 'DELETED: ' || v_reason,
        updated_at = v_now
    WHERE id = v_tx.id
      AND agency_id = v_agency_id;
  END LOOP;

  UPDATE public.refunds
  SET
    is_deleted = true,
    deleted_at = v_now,
    deleted_by = auth.uid(),
    delete_reason = v_reason,
    updated_at = v_now
  WHERE id = v_old.id
    AND agency_id = v_agency_id;

  IF v_old.booking_id IS NOT NULL THEN
    v_new_status := public._recompute_booking_refund_status(v_old.booking_id, v_agency_id);
  END IF;

  IF v_party_id IS NOT NULL THEN
    PERFORM public.recalculate_party_balance(v_party_id, v_agency_id);
  END IF;
  IF v_vendor_id IS NOT NULL THEN
    PERFORM public.recalculate_party_balance(v_vendor_id, v_agency_id);
  END IF;

  v_result := jsonb_build_object(
    'success', true,
    'refund_id', v_old.id,
    'refund_no', v_ref_no,
    'booking_status', v_new_status
  );

  IF p_request_id IS NOT NULL AND to_regprocedure('public._idempotency_store(uuid,uuid,text,jsonb)') IS NOT NULL THEN
    PERFORM public._idempotency_store(v_agency_id, p_request_id, 'delete_refund', v_result);
  END IF;

  RETURN v_result;
END;
$function$;

-- 9. Update recalculate_party_balance to account for deductions, partial refunds, pending vs received vendor refunds, and soft deletes
CREATE OR REPLACE FUNCTION public.recalculate_party_balance(
  p_party_id UUID,
  p_agency_id UUID DEFAULT NULL::uuid
)
RETURNS NUMERIC
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_agency_id UUID;
  v_opening NUMERIC := 0;
  v_client_invoiced NUMERIC := 0;
  v_client_partial_reversed NUMERIC := 0;
  v_client_paid NUMERIC := 0;
  v_client_refunded NUMERIC := 0;
  v_vendor_invoiced NUMERIC := 0;
  v_vendor_paid NUMERIC := 0;
  v_vendor_refunded NUMERIC := 0;
  v_balance NUMERIC := 0;
BEGIN
  IF p_party_id IS NULL THEN
    RETURN 0;
  END IF;

  SELECT agency_id, COALESCE(opening_balance, 0)
  INTO v_agency_id, v_opening
  FROM public.parties
  WHERE id = p_party_id;

  IF v_agency_id IS NULL THEN
    RETURN 0;
  END IF;

  IF p_agency_id IS NOT NULL AND p_agency_id IS DISTINCT FROM v_agency_id THEN
    RAISE EXCEPTION '403 Forbidden: Party does not belong to target agency';
  END IF;

  SELECT COALESCE(SUM(client_amount), 0) INTO v_client_invoiced
  FROM public.booking_invoices bi
  WHERE bi.agency_id = v_agency_id
    AND bi.party_id = p_party_id
    AND COALESCE(bi.is_void, false) = false
    AND COALESCE(bi.payment_status, 'unpaid') NOT IN ('void', 'refunded', 'cancelled');

  -- Subtract reversed amounts from non-deleted refunds on active (partially refunded) bookings
  SELECT COALESCE(SUM(COALESCE(r.client_refund_amount, r.refund_amount, 0) + COALESCE(r.deductions, 0)), 0)
  INTO v_client_partial_reversed
  FROM public.refunds r
  JOIN public.booking_invoices bi ON bi.id = r.booking_id AND bi.agency_id = v_agency_id
  WHERE r.agency_id = v_agency_id
    AND COALESCE(r.is_deleted, false) = false
    AND LOWER(COALESCE(r.refund_type, 'refund')) <> 'void'
    AND bi.party_id = p_party_id
    AND COALESCE(bi.is_void, false) = false
    AND COALESCE(bi.payment_status, 'unpaid') NOT IN ('void', 'refunded', 'cancelled');

  SELECT COALESCE(SUM(amount), 0) INTO v_client_paid
  FROM public.payment_vouchers pv
  WHERE pv.agency_id = v_agency_id
    AND pv.party_id = p_party_id
    AND pv.direction = 'received'
    AND COALESCE(pv.is_void, false) = false;

  SELECT COALESCE(SUM(COALESCE(r.client_refund_amount, r.refund_amount, 0) + COALESCE(r.deductions, 0)), 0)
  INTO v_client_refunded
  FROM public.refunds r
  LEFT JOIN public.booking_invoices bi ON bi.id = r.booking_id AND bi.agency_id = v_agency_id
  WHERE r.agency_id = v_agency_id
    AND COALESCE(r.is_deleted, false) = false
    AND (r.party_id = p_party_id OR r.client_id = p_party_id OR bi.party_id = p_party_id);

  SELECT COALESCE(SUM(vendor_payable), 0) INTO v_vendor_invoiced
  FROM public.booking_invoices bi
  WHERE bi.agency_id = v_agency_id
    AND bi.vendor_id = p_party_id
    AND COALESCE(bi.is_void, false) = false
    AND COALESCE(bi.payment_status, 'unpaid') NOT IN ('void', 'refunded', 'cancelled');

  SELECT COALESCE(SUM(amount), 0) INTO v_vendor_paid
  FROM public.payment_vouchers pv
  WHERE pv.agency_id = v_agency_id
    AND pv.party_id = p_party_id
    AND pv.direction = 'paid'
    AND COALESCE(pv.is_void, false) = false;

  -- Only received vendor refunds offset the vendor claim; pending vendor refunds remain receivable
  SELECT COALESCE(SUM(COALESCE(r.vendor_refund_amount, 0)), 0) INTO v_vendor_refunded
  FROM public.refunds r
  LEFT JOIN public.booking_invoices bi ON bi.id = r.booking_id AND bi.agency_id = v_agency_id
  WHERE r.agency_id = v_agency_id
    AND COALESCE(r.is_deleted, false) = false
    AND COALESCE(r.vendor_refund_status, 'none') <> 'pending'
    AND NOT (COALESCE(r.pending_vendor_refund, false) = true AND COALESCE(r.vendor_refund_status, 'none') <> 'received')
    AND (
      r.vendor_id = p_party_id
      OR bi.vendor_id = p_party_id
      OR EXISTS (
        SELECT 1 FROM public.refund_void_records rvr
        WHERE rvr.agency_id = r.agency_id
          AND rvr.vendor_id = p_party_id
          AND (
            (r.booking_id IS NOT NULL AND rvr.invoice_id = r.booking_id)
            OR (r.refund_no IS NOT NULL AND rvr.record_no = r.refund_no)
          )
      )
    );

  v_balance := v_opening
    + ((v_client_invoiced - v_client_partial_reversed) - v_client_paid + v_client_refunded)
    - (v_vendor_invoiced - v_vendor_paid + v_vendor_refunded);

  UPDATE public.parties
  SET current_balance = v_balance,
      updated_at = now()
  WHERE id = p_party_id
    AND agency_id = v_agency_id;

  RETURN v_balance;
END;
$function$;

-- 10. Update get_agency_financial_summary to include refund Service Charge Income in Profit & adjust partial refunds
CREATE OR REPLACE FUNCTION public.get_agency_financial_summary(
  p_start_date DATE DEFAULT NULL,
  p_end_date DATE DEFAULT NULL,
  p_agency_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_agency_id UUID := public.assert_agency_scope(p_agency_id);
  v_today DATE := public.karachi_today();
  v_month_start DATE := COALESCE(p_start_date, date_trunc('month', v_today)::DATE);
  v_month_end DATE := COALESCE(p_end_date, v_today);
  v_has_bi BOOLEAN := false;

  v_cash_and_bank NUMERIC := 0;
  v_client_dues NUMERIC := 0;
  v_vendor_dues NUMERIC := 0;

  v_period_sales NUMERIC := 0;
  v_period_cost NUMERIC := 0;
  v_period_expenses NUMERIC := 0;
  v_period_service_charge NUMERIC := 0;
  v_period_profit NUMERIC := 0;

  v_all_sales NUMERIC := 0;
  v_all_cost NUMERIC := 0;
  v_all_expenses NUMERIC := 0;
  v_all_service_charge NUMERIC := 0;
  v_all_profit NUMERIC := 0;

  v_todays_bookings INT := 0;
  v_overdue_count INT := 0;
  v_overdue_amount NUMERIC := 0;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM public.booking_invoices WHERE agency_id = v_agency_id
  ) INTO v_has_bi;

  SELECT COALESCE(SUM(ab.current_balance), 0)
  INTO v_cash_and_bank
  FROM public.account_balances(v_agency_id) ab
  WHERE COALESCE(ab.active, true) = true;

  IF v_has_bi THEN
    WITH active_partial_rev AS (
      SELECT
        r.booking_id,
        SUM(COALESCE(r.client_refund_amount, r.refund_amount, 0) + COALESCE(r.deductions, 0)) AS reversed_amt
      FROM public.refunds r
      WHERE r.agency_id = v_agency_id
        AND COALESCE(r.is_deleted, false) = false
        AND LOWER(COALESCE(r.refund_type, 'refund')) <> 'void'
        AND r.booking_id IS NOT NULL
      GROUP BY r.booking_id
    ),
    inv_per_client AS (
      SELECT
        COALESCE(bi.party_id, bi.id) AS client_key,
        SUM(
          GREATEST(
            0,
            (COALESCE(bi.client_amount, 0) - COALESCE(apr.reversed_amt, 0))
            - (COALESCE(bi.paid_amount, 0) - COALESCE(apr.reversed_amt, 0))
          )
        ) AS net_due
      FROM public.booking_invoices bi
      LEFT JOIN active_partial_rev apr ON apr.booking_id = bi.id
      WHERE bi.agency_id = v_agency_id
        AND COALESCE(bi.is_void, false) = false
        AND COALESCE(bi.payment_status, 'unpaid') NOT IN ('void', 'refunded', 'cancelled')
      GROUP BY COALESCE(bi.party_id, bi.id)
    )
    SELECT COALESCE(SUM(GREATEST(0, net_due)), 0)
    INTO v_client_dues
    FROM inv_per_client;

    WITH vendor_costs AS (
      SELECT
        COALESCE(vendor_id, id) AS vendor_key,
        vendor_id,
        SUM(COALESCE(vendor_payable, 0)) AS total_cost
      FROM public.booking_invoices bi
      WHERE bi.agency_id = v_agency_id
        AND COALESCE(bi.is_void, false) = false
        AND COALESCE(bi.payment_status, 'unpaid') NOT IN ('void', 'refunded', 'cancelled')
        AND COALESCE(bi.vendor_payable, 0) > 0
      GROUP BY COALESCE(vendor_id, id), vendor_id
    ),
    vendor_paid AS (
      SELECT
        party_id,
        SUM(COALESCE(amount, 0)) AS total_paid
      FROM public.payment_vouchers pv
      WHERE pv.agency_id = v_agency_id
        AND pv.direction = 'paid'
        AND COALESCE(pv.is_void, false) = false
        AND pv.party_id IS NOT NULL
      GROUP BY party_id
    ),
    vendor_refunds AS (
      SELECT
        COALESCE(r.vendor_id, bi.vendor_id) AS party_id,
        SUM(COALESCE(r.vendor_refund_amount, 0)) AS total_refunded
      FROM public.refunds r
      JOIN public.booking_invoices bi ON bi.id = r.booking_id
      WHERE r.agency_id = v_agency_id
        AND COALESCE(r.is_deleted, false) = false
        AND COALESCE(r.vendor_refund_status, 'none') <> 'pending'
        AND NOT (COALESCE(r.pending_vendor_refund, false) = true AND COALESCE(r.vendor_refund_status, 'none') <> 'received')
        AND COALESCE(bi.is_void, false) = false
        AND COALESCE(r.vendor_id, bi.vendor_id) IS NOT NULL
      GROUP BY COALESCE(r.vendor_id, bi.vendor_id)
    )
    SELECT COALESCE(SUM(GREATEST(0, vc.total_cost - (COALESCE(vp.total_paid, 0) - COALESCE(vr.total_refunded, 0)))), 0)
    INTO v_vendor_dues
    FROM vendor_costs vc
    LEFT JOIN vendor_paid vp ON vp.party_id = vc.vendor_id
    LEFT JOIN vendor_refunds vr ON vr.party_id = vc.vendor_id;

    SELECT
      COALESCE(SUM(client_amount), 0),
      COALESCE(SUM(vendor_payable), 0)
    INTO v_period_sales, v_period_cost
    FROM public.booking_invoices bi
    WHERE bi.agency_id = v_agency_id
      AND COALESCE(bi.is_void, false) = false
      AND COALESCE(bi.payment_status, 'unpaid') NOT IN ('void', 'refunded', 'cancelled')
      AND bi.invoice_date >= v_month_start
      AND bi.invoice_date <= v_month_end;

    -- Subtract partial-refund sales returns & vendor recoveries on active (non-void) bookings in period
    SELECT
      v_period_sales - COALESCE(SUM(COALESCE(r.client_refund_amount, r.refund_amount, 0) + COALESCE(r.deductions, 0)), 0),
      v_period_cost - COALESCE(SUM(COALESCE(r.vendor_refund_amount, 0)), 0)
    INTO v_period_sales, v_period_cost
    FROM public.refunds r
    JOIN public.booking_invoices bi ON bi.id = r.booking_id AND bi.agency_id = v_agency_id
    WHERE r.agency_id = v_agency_id
      AND COALESCE(r.is_deleted, false) = false
      AND LOWER(COALESCE(r.refund_type, 'refund')) <> 'void'
      AND COALESCE(bi.is_void, false) = false
      AND COALESCE(bi.payment_status, 'unpaid') NOT IN ('void', 'refunded', 'cancelled')
      AND r.refund_date >= v_month_start
      AND r.refund_date <= v_month_end;

    SELECT
      COALESCE(SUM(client_amount), 0),
      COALESCE(SUM(vendor_payable), 0)
    INTO v_all_sales, v_all_cost
    FROM public.booking_invoices bi
    WHERE bi.agency_id = v_agency_id
      AND COALESCE(bi.is_void, false) = false
      AND COALESCE(bi.payment_status, 'unpaid') NOT IN ('void', 'refunded', 'cancelled');

    SELECT
      v_all_sales - COALESCE(SUM(COALESCE(r.client_refund_amount, r.refund_amount, 0) + COALESCE(r.deductions, 0)), 0),
      v_all_cost - COALESCE(SUM(COALESCE(r.vendor_refund_amount, 0)), 0)
    INTO v_all_sales, v_all_cost
    FROM public.refunds r
    JOIN public.booking_invoices bi ON bi.id = r.booking_id AND bi.agency_id = v_agency_id
    WHERE r.agency_id = v_agency_id
      AND COALESCE(r.is_deleted, false) = false
      AND LOWER(COALESCE(r.refund_type, 'refund')) <> 'void'
      AND COALESCE(bi.is_void, false) = false
      AND COALESCE(bi.payment_status, 'unpaid') NOT IN ('void', 'refunded', 'cancelled');

    SELECT COUNT(*)::INT
    INTO v_todays_bookings
    FROM public.booking_invoices bi
    WHERE bi.agency_id = v_agency_id
      AND COALESCE(bi.is_void, false) = false
      AND COALESCE(bi.payment_status, 'unpaid') NOT IN ('void', 'refunded', 'cancelled')
      AND (bi.created_at AT TIME ZONE 'Asia/Karachi')::DATE = v_today;

    SELECT
      COUNT(*)::INT,
      COALESCE(SUM(GREATEST(0, COALESCE(client_amount, 0) - COALESCE(paid_amount, 0))), 0)
    INTO v_overdue_count, v_overdue_amount
    FROM public.booking_invoices bi
    WHERE bi.agency_id = v_agency_id
      AND COALESCE(bi.is_void, false) = false
      AND COALESCE(bi.payment_status, 'unpaid') IN ('unpaid', 'partial', 'partially_refunded', 'pending')
      AND (COALESCE(client_amount, 0) - COALESCE(paid_amount, 0)) > 0
      AND COALESCE(
        bi.due_date,
        public.safe_parse_date(bi.more_details->>'remaining_due_date'),
        public.safe_parse_date(bi.more_details->>'due_date'),
        bi.invoice_date
      ) < v_today;

  ELSE
    SELECT COALESCE(SUM(GREATEST(0, COALESCE(selling_price, 0) - COALESCE(amount_paid, 0))), 0)
    INTO v_client_dues
    FROM public.clients
    WHERE agency_id = v_agency_id;

    SELECT COALESCE(SUM(GREATEST(0, COALESCE(payment_amount, 0) - COALESCE(amount_paid, 0))), 0)
    INTO v_vendor_dues
    FROM public.vendors
    WHERE agency_id = v_agency_id;

    SELECT
      COALESCE(SUM(selling_price), 0),
      COALESCE(SUM(purchasing_price), 0)
    INTO v_period_sales, v_period_cost
    FROM public.clients
    WHERE agency_id = v_agency_id
      AND COALESCE(flight_date, (created_at AT TIME ZONE 'Asia/Karachi')::DATE) BETWEEN v_month_start AND v_month_end;

    SELECT
      COALESCE(SUM(selling_price), 0),
      COALESCE(SUM(purchasing_price), 0)
    INTO v_all_sales, v_all_cost
    FROM public.clients
    WHERE agency_id = v_agency_id;

    SELECT COUNT(*)::INT
    INTO v_todays_bookings
    FROM public.clients
    WHERE agency_id = v_agency_id
      AND (created_at AT TIME ZONE 'Asia/Karachi')::DATE = v_today;

    SELECT
      COUNT(*)::INT,
      COALESCE(SUM(GREATEST(0, COALESCE(selling_price, 0) - COALESCE(amount_paid, 0))), 0)
    INTO v_overdue_count, v_overdue_amount
    FROM public.clients
    WHERE agency_id = v_agency_id
      AND COALESCE(selling_price, 0) - COALESCE(amount_paid, 0) > 0
      AND COALESCE(remaining_payment_date, flight_date, (created_at AT TIME ZONE 'Asia/Karachi')::DATE) < v_today;
  END IF;

  SELECT COALESCE(SUM(amount), 0)
  INTO v_period_expenses
  FROM public.expenses
  WHERE agency_id = v_agency_id
    AND COALESCE(expense_date, (created_at AT TIME ZONE 'Asia/Karachi')::DATE) BETWEEN v_month_start AND v_month_end;

  SELECT COALESCE(SUM(amount), 0)
  INTO v_all_expenses
  FROM public.expenses
  WHERE agency_id = v_agency_id;

  SELECT COALESCE(SUM(COALESCE(deductions, 0)), 0)
  INTO v_period_service_charge
  FROM public.refunds
  WHERE agency_id = v_agency_id
    AND COALESCE(is_deleted, false) = false
    AND COALESCE(refund_date, (created_at AT TIME ZONE 'Asia/Karachi')::DATE) BETWEEN v_month_start AND v_month_end;

  SELECT COALESCE(SUM(COALESCE(deductions, 0)), 0)
  INTO v_all_service_charge
  FROM public.refunds
  WHERE agency_id = v_agency_id
    AND COALESCE(is_deleted, false) = false;

  v_period_profit := (v_period_sales - v_period_cost) - v_period_expenses + v_period_service_charge;
  v_all_profit := (v_all_sales - v_all_cost) - v_all_expenses + v_all_service_charge;

  RETURN jsonb_build_object(
    'agency_id', v_agency_id,
    'as_of_date', v_today,
    'period_start', v_month_start,
    'period_end', v_month_end,
    'cash_and_bank', v_cash_and_bank,
    'client_dues', v_client_dues,
    'vendor_dues', v_vendor_dues,
    'period_sales', v_period_sales,
    'period_cost', v_period_cost,
    'period_expenses', v_period_expenses,
    'period_service_charge_income', v_period_service_charge,
    'period_profit', v_period_profit,
    'all_sales', v_all_sales,
    'all_cost', v_all_cost,
    'all_expenses', v_all_expenses,
    'all_service_charge_income', v_all_service_charge,
    'all_profit', v_all_profit,
    'todays_bookings', v_todays_bookings,
    'overdue_count', v_overdue_count,
    'overdue_amount', v_overdue_amount
  );
END;
$$;

-- 11. Grants & PostgREST schema reload
REVOKE ALL ON FUNCTION public._recompute_booking_refund_status(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._recompute_booking_refund_status(uuid, uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.record_refund(numeric, uuid, uuid, text, uuid, date, text, text, text, text, text, numeric, numeric, text, text, text, boolean, boolean, uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_refund(numeric, uuid, uuid, text, uuid, date, text, text, text, text, text, numeric, numeric, text, text, text, boolean, boolean, uuid, boolean) TO authenticated;

REVOKE ALL ON FUNCTION public.receive_vendor_refund_atomic(uuid, uuid, text, text, date, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.receive_vendor_refund_atomic(uuid, uuid, text, text, date, text, text, uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.edit_refund_atomic(uuid, text, numeric, numeric, numeric, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.edit_refund_atomic(uuid, text, numeric, numeric, numeric, text, text, uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.delete_refund_atomic(uuid, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_refund_atomic(uuid, text, uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';

