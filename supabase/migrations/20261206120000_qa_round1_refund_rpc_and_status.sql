-- ============================================================================
-- QA Round 1 — Fix #1: Refunds / Voids RPC signature (p_request_id) &
-- booking_invoices_payment_status_check constraint ('refunded', 'void', etc.)
-- ============================================================================

-- 1. Allow 'refunded', 'void', 'pending', 'cancelled' alongside unpaid/partial/paid
ALTER TABLE public.booking_invoices
  DROP CONSTRAINT IF EXISTS booking_invoices_payment_status_check;

ALTER TABLE public.booking_invoices
  ADD CONSTRAINT booking_invoices_payment_status_check
  CHECK (payment_status IN ('unpaid', 'pending', 'partial', 'paid', 'void', 'refunded', 'cancelled'));

-- 2. Drop all existing overloads of public.record_refund so PostgREST has zero ambiguity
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

-- 3. Recreate public.record_refund with exact 19-arg signature including p_request_id
CREATE OR REPLACE FUNCTION public.record_refund(
  p_amount numeric DEFAULT 0,
  p_account_id uuid DEFAULT NULL::uuid,
  p_party_id uuid DEFAULT NULL::uuid,
  p_party_type text DEFAULT 'client'::text,
  p_booking_id uuid DEFAULT NULL::uuid,
  p_date date DEFAULT CURRENT_DATE,
  p_method text DEFAULT 'cash'::text,
  p_reference_no text DEFAULT NULL::text,
  p_reason text DEFAULT NULL::text,
  p_notes text DEFAULT NULL::text,
  p_action_type text DEFAULT 'refund'::text,
  p_vendor_refund_amount numeric DEFAULT 0,
  p_deductions numeric DEFAULT 0,
  p_bank_name text DEFAULT NULL::text,
  p_party_name text DEFAULT NULL::text,
  p_invoice_search text DEFAULT NULL::text,
  p_void_invoice boolean DEFAULT NULL::boolean,
  p_is_manual boolean DEFAULT false,
  p_request_id uuid DEFAULT NULL::uuid
)
RETURNS jsonb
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
  v_should_void BOOLEAN;
  v_was_voided BOOLEAN := false;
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

  -- Backward-compatible Void Charges guard: in Void mode, p_amount from older clients
  -- represents Void Charges (retained/deducted fee), NEVER cash paid out to the client.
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

  -- Full refund (cash + deductions >= invoice client_amount) voids/marks invoice as refunded
  -- even if legacy frontend sends p_void_invoice = false.
  v_should_void := COALESCE(p_void_invoice, false)
    OR v_action = 'void'
    OR (v_has_inv AND COALESCE(v_inv.client_amount, 0) > 0 AND (v_cash_refund + v_deductions) >= COALESCE(v_inv.client_amount, 0));

  INSERT INTO public.refunds (
    agency_id, client_id, booking_id, party_id, account_id, refund_no,
    refund_date, refund_amount, client_refund_amount, vendor_refund_amount,
    deductions, refund_type, payment_mode, bank_name, reason, notes,
    party_name, invoice_search, created_by
  ) VALUES (
    v_agency_id, v_party_id, p_booking_id, v_party_id, v_acc_id, v_ref_no,
    v_rdate, v_cash_refund, v_cash_refund, v_vendor_refund,
    v_deductions, v_action, COALESCE(p_method, 'cash'), p_bank_name,
    p_reason, p_notes, p_party_name, p_invoice_search, auth.uid()
  )
  RETURNING id INTO v_ref_id;

  IF v_has_inv AND v_inv.id IS NOT NULL AND v_should_void THEN
    UPDATE public.booking_invoices
    SET is_void = true,
        payment_status = CASE WHEN v_action = 'void' THEN 'void' ELSE 'refunded' END,
        void_reason = COALESCE(p_reason, 'Voided / Refunded via ' || v_ref_no),
        voided_at = COALESCE(voided_at, now()),
        voided_by = COALESCE(voided_by, auth.uid()),
        updated_at = now()
    WHERE id = v_inv.id AND agency_id = v_agency_id;

    INSERT INTO public.refund_void_records (
      agency_id, record_no, action_type, invoice_id, party_id, vendor_id,
      client_refund_amount, vendor_refund_amount, reason, payment_mode, account_id, created_by
    ) VALUES (
      v_agency_id, v_ref_no, v_action, v_inv.id, v_party_id, v_vendor_id,
      v_cash_refund, v_vendor_refund, COALESCE(p_reason, 'Refund/Void'), COALESCE(p_method, 'cash'), v_acc_id, auth.uid()
    );

    -- Reverse original invoice central_journal_entries once when transitioning to void/refunded
    IF NOT v_was_voided THEN
      IF COALESCE(v_inv.client_amount, 0) > 0 THEN
        INSERT INTO public.central_journal_entries (
          agency_id, entry_group_id, entry_date, account_type, party_id, invoice_id, booking_id, refund_id,
          debit, credit, description, is_reversal, created_by
        ) VALUES (
          v_agency_id, v_rev_group_id, v_rdate, 'receivable', v_inv.party_id, v_inv.id, v_inv.id, v_ref_id,
          0, v_inv.client_amount, 'Reversal (Void/Full Refund) Invoice ' || COALESCE(v_inv.invoice_no, '') || ' (' || v_ref_no || ')', true, auth.uid()
        );

        INSERT INTO public.central_journal_entries (
          agency_id, entry_group_id, entry_date, account_type, invoice_id, booking_id, refund_id,
          debit, credit, description, is_reversal, created_by
        ) VALUES (
          v_agency_id, v_rev_group_id, v_rdate, 'revenue', v_inv.id, v_inv.id, v_ref_id,
          v_inv.client_amount, 0, 'Reversal (Void/Full Refund) Sales Revenue: ' || COALESCE(v_inv.invoice_no, '') || ' (' || v_ref_no || ')', true, auth.uid()
        );
      END IF;

      IF COALESCE(v_inv.vendor_payable, 0) > 0 THEN
        INSERT INTO public.central_journal_entries (
          agency_id, entry_group_id, entry_date, account_type, invoice_id, booking_id, refund_id,
          debit, credit, description, is_reversal, created_by
        ) VALUES (
          v_agency_id, v_rev_group_id, v_rdate, 'expense', v_inv.id, v_inv.id, v_ref_id,
          0, v_inv.vendor_payable, 'Reversal (Void/Full Refund) Cost of Service: ' || COALESCE(v_inv.invoice_no, '') || ' (' || v_ref_no || ')', true, auth.uid()
        );

        INSERT INTO public.central_journal_entries (
          agency_id, entry_group_id, entry_date, account_type, party_id, invoice_id, booking_id, refund_id,
          debit, credit, description, is_reversal, created_by
        ) VALUES (
          v_agency_id, v_rev_group_id, v_rdate, 'payable', v_inv.vendor_id, v_inv.id, v_inv.id, v_ref_id,
          v_inv.vendor_payable, 0, 'Reversal (Void/Full Refund) Vendor Payable: ' || COALESCE(v_inv.invoice_no, '') || ' (' || v_ref_no || ')', true, auth.uid()
        );
      END IF;
    END IF;
  END IF;

  IF v_cash_refund > 0 THEN
    IF v_has_inv AND v_should_void AND NOT v_was_voided THEN
      -- Revenue was reversed above; cash refund clears the client's credit/advance balance
      INSERT INTO public.central_journal_entries (
        agency_id, entry_group_id, entry_date, account_type, party_id, invoice_id, booking_id, refund_id,
        debit, credit, description, created_by
      ) VALUES (
        v_agency_id, v_group_id, v_rdate, 'receivable', v_party_id, p_booking_id, p_booking_id, v_ref_id,
        v_cash_refund, 0, 'Refund Paid to Client: ' || v_ref_no || COALESCE(' (' || p_reason || ')', ''), auth.uid()
      );
    ELSE
      INSERT INTO public.central_journal_entries (
        agency_id, entry_group_id, entry_date, account_type, party_id, invoice_id, booking_id, refund_id,
        debit, credit, description, created_by
      ) VALUES (
        v_agency_id, v_group_id, v_rdate, 'revenue', v_party_id, p_booking_id, p_booking_id, v_ref_id,
        v_cash_refund, 0, 'Refund / Void: ' || v_ref_no || COALESCE(' (' || p_reason || ')', ''), auth.uid()
      );
    END IF;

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

  -- Vendor refund journal legs
  IF v_vendor_refund > 0 THEN
    IF v_has_inv AND v_should_void AND NOT v_was_voided THEN
      v_vendor_acc_id := COALESCE(v_acc_id, public.resolve_agency_account(v_agency_id, p_account_id, p_method, p_bank_name));
      INSERT INTO public.central_journal_entries (
        agency_id, entry_group_id, entry_date, account_type, account_id, invoice_id, booking_id, refund_id,
        debit, credit, description, created_by
      ) VALUES (
        v_agency_id, v_group_id, v_rdate, 'cash_bank', v_vendor_acc_id, p_booking_id, p_booking_id, v_ref_id,
        v_vendor_refund, 0, 'Vendor Refund Received (' || v_ref_no || ')', auth.uid()
      );
      INSERT INTO public.central_journal_entries (
        agency_id, entry_group_id, entry_date, account_type, party_id, invoice_id, booking_id, refund_id,
        debit, credit, description, created_by
      ) VALUES (
        v_agency_id, v_group_id, v_rdate, 'payable', v_vendor_id, p_booking_id, p_booking_id, v_ref_id,
        0, v_vendor_refund, 'Vendor Refund Offset (' || v_ref_no || ')', auth.uid()
      );
    ELSE
      INSERT INTO public.central_journal_entries (
        agency_id, entry_group_id, entry_date, account_type, party_id, invoice_id, booking_id, refund_id,
        debit, credit, description, created_by
      ) VALUES (
        v_agency_id, v_group_id, v_rdate, 'payable', v_vendor_id, p_booking_id, p_booking_id, v_ref_id,
        v_vendor_refund, 0, 'Vendor Refund Claimed (' || v_ref_no || ')', auth.uid()
      );
      INSERT INTO public.central_journal_entries (
        agency_id, entry_group_id, entry_date, account_type, invoice_id, booking_id, refund_id,
        debit, credit, description, created_by
      ) VALUES (
        v_agency_id, v_group_id, v_rdate, 'expense', p_booking_id, p_booking_id, v_ref_id,
        0, v_vendor_refund, 'Vendor Refund Cost Reduction (' || v_ref_no || ')', auth.uid()
      );
    END IF;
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
    'voided_invoice', v_should_void
  );

  IF p_request_id IS NOT NULL AND to_regprocedure('public._idempotency_store(uuid,uuid,text,jsonb)') IS NOT NULL THEN
    PERFORM public._idempotency_store(v_agency_id, p_request_id, 'record_refund', v_result);
  END IF;

  RETURN v_result;
END;
$function$;

REVOKE ALL ON FUNCTION public.record_refund(numeric, uuid, uuid, text, uuid, date, text, text, text, text, text, numeric, numeric, text, text, text, boolean, boolean, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_refund(numeric, uuid, uuid, text, uuid, date, text, text, text, text, text, numeric, numeric, text, text, text, boolean, boolean, uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';

