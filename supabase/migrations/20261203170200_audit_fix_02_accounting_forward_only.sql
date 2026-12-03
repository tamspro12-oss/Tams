-- ==============================================================================
-- TAMS PRO — AUDIT FIX 02: ACCOUNTING & DOUBLE-ENTRY FIXES (FORWARD-ONLY)
-- File: supabase/migrations/20261203170200_audit_fix_02_accounting_forward_only.sql
--
-- PLAIN-LANGUAGE SUMMARY OF CHANGES (100% ADDITIVE, ZERO EXISTING ROWS CHANGED):
--   1. save_booking_invoice_atomic & edit_booking_invoice_atomic: when
--      vendor_payable > 0 and vendor_id IS NULL, posts the offsetting CREDIT
--      to 'payable' (party_id = NULL) so central_journal_entries always balances.
--   2. save_payment_voucher_atomic: adds 'payments' to assert_module_permission,
--      and posts balanced offsetting legs ('expense'/'income') for adjustment
--      vouchers (is_adjustment = true). edit_payment_voucher_atomic: same
--      balanced adjustment legs on edit.
--   3. record_refund (exact 18-arg live signature):
--      - Full refund (cash + deductions >= client_amount) voids/marks invoice
--        as 'refunded' even if live frontend passes p_void_invoice = false.
--      - Void mode treats p_amount as deductions (Void Charges) when
--        p_deductions = 0, never posting Void Charges as cash paid out.
--      - Voiding reverses the original invoice's central_journal_entries.
--      - Vendor refund legs are posted to central_journal_entries.
--   4. edit_refund_atomic: avoids re-posting unchanged client refund entries
--      when only vendor_refund_amount changes, and posts balanced vendor
--      refund reversal/new journal legs.
--   5. recalculate_party_balance: matches src/lib/partyLedger.ts refund formula.
--   6. reverse_transaction: restricts reversals to manual/transfer transactions
--      (blocks linked invoices/vouchers/expenses/refunds) and posts reversing
--      central_journal_entries for transfer reversals.
-- ==============================================================================

BEGIN;

-- 1. save_booking_invoice_atomic (exact live 25-arg signature)
CREATE OR REPLACE FUNCTION public.save_booking_invoice_atomic(
  p_invoice_no text DEFAULT NULL::text,
  p_service text DEFAULT 'Ticket'::text,
  p_party_id uuid DEFAULT NULL::uuid,
  p_vendor_id uuid DEFAULT NULL::uuid,
  p_client_amount numeric DEFAULT 0,
  p_vendor_payable numeric DEFAULT 0,
  p_amount_paid numeric DEFAULT 0,
  p_payment_mode text DEFAULT 'cash'::text,
  p_account_id uuid DEFAULT NULL::uuid,
  p_invoice_date date DEFAULT CURRENT_DATE,
  p_due_date date DEFAULT NULL::date,
  p_pnr text DEFAULT NULL::text,
  p_ticket_no text DEFAULT NULL::text,
  p_passport_no text DEFAULT NULL::text,
  p_passengers jsonb DEFAULT '[]'::jsonb,
  p_currency text DEFAULT 'PKR'::text,
  p_sar_rate numeric DEFAULT NULL::numeric,
  p_sar_amount numeric DEFAULT NULL::numeric,
  p_commission numeric DEFAULT 0,
  p_wht numeric DEFAULT 0,
  p_more_details jsonb DEFAULT '{}'::jsonb,
  p_notes text DEFAULT NULL::text,
  p_is_manual boolean DEFAULT false,
  p_request_id uuid DEFAULT NULL::uuid,
  p_vendor_amount_paid numeric DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_agency_id UUID := public.assert_agency_scope(NULL);
  v_cached JSONB;
  v_invoice_id UUID;
  v_group_id UUID := gen_random_uuid();
  v_client_amt NUMERIC := COALESCE(p_client_amount, 0);
  v_vendor_amt NUMERIC := COALESCE(p_vendor_payable, 0);
  v_paid_amt NUMERIC := GREATEST(0, COALESCE(p_amount_paid, 0));
  v_vendor_paid_amt NUMERIC := COALESCE(p_vendor_amount_paid, 0);
  v_profit NUMERIC;
  v_inv_no TEXT := NULLIF(TRIM(COALESCE(p_invoice_no, '')), '');
  v_acc_id UUID;
  v_voucher_id UUID;
  v_v_no TEXT;
  v_vendor_voucher_res JSONB;
  v_vendor_voucher_id UUID;
  v_vendor_v_no TEXT;
  v_vendor_ref TEXT;
  v_vendor_bank_name TEXT;
  v_party_name TEXT := 'Client';
  v_vendor_name TEXT := 'Vendor';
  v_status TEXT := 'unpaid';
  v_inv_date DATE := COALESCE(p_invoice_date, public.karachi_today());
  v_due_date DATE := COALESCE(p_due_date, NULLIF(p_more_details->>'due_date', '')::date, v_inv_date);
  v_result JSONB;
BEGIN
  PERFORM public.assert_module_permission(ARRAY['bookings', 'invoices'], 'write');

  IF NOT public.agency_license_ok(v_agency_id) THEN
    RAISE EXCEPTION 'Trial or license has expired. Please renew your plan to create new invoices. Reading and exporting remain available.';
  END IF;

  v_cached := public._idempotency_check(v_agency_id, p_request_id);
  IF v_cached IS NOT NULL THEN
    RETURN v_cached;
  END IF;

  IF v_client_amt < 0 OR v_vendor_amt < 0 OR COALESCE(p_amount_paid, 0) < 0 OR v_vendor_paid_amt < 0 THEN
    RAISE EXCEPTION 'Amounts cannot be negative';
  END IF;

  IF v_paid_amt > v_client_amt THEN
    RAISE EXCEPTION 'Amount paid cannot exceed total amount';
  END IF;

  IF v_vendor_paid_amt > 0 AND p_vendor_id IS NULL THEN
    RAISE EXCEPTION 'Please select a vendor when amount paid to vendor is greater than zero';
  END IF;

  IF v_vendor_paid_amt > v_vendor_amt THEN
    RAISE EXCEPTION 'Amount paid to vendor cannot exceed purchasing cost';
  END IF;

  IF p_party_id IS NOT NULL THEN
    SELECT name INTO v_party_name
    FROM public.parties
    WHERE id = p_party_id AND agency_id = v_agency_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION '403 Forbidden: Selected client does not belong to your agency';
    END IF;
  END IF;

  IF p_vendor_id IS NOT NULL THEN
    SELECT name INTO v_vendor_name
    FROM public.parties
    WHERE id = p_vendor_id AND agency_id = v_agency_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION '403 Forbidden: Selected vendor does not belong to your agency';
    END IF;
  END IF;

  IF COALESCE(p_is_manual, false) THEN
    IF v_inv_no IS NULL OR v_inv_no ~* '^(__AUTO__|preview|auto-generated)$' THEN
      RAISE EXCEPTION 'Please enter a valid custom invoice number';
    END IF;
    IF public.is_document_number_taken(v_agency_id, 'invoice', v_inv_no, NULL) THEN
      RAISE EXCEPTION 'Invoice number % already exists. Please use Auto or choose another number.', v_inv_no;
    END IF;
  ELSE
    v_inv_no := public.next_unused_agency_number(v_agency_id, 'invoice');
  END IF;

  v_profit := v_client_amt - v_vendor_amt;

  IF v_paid_amt >= v_client_amt AND v_client_amt > 0 THEN
    v_status := 'paid';
  ELSIF v_paid_amt > 0 THEN
    v_status := 'partial';
  ELSE
    v_status := 'unpaid';
  END IF;

  INSERT INTO public.booking_invoices (
    agency_id, invoice_no, invoice_date, due_date, service, party_id, vendor_id,
    client_amount, vendor_payable, profit, paid_amount, payment_status,
    pnr, ticket_no, passport_no, passengers, currency, sar_rate, sar_amount,
    commission, wht, more_details, notes, is_void, created_by
  )
  VALUES (
    v_agency_id, v_inv_no, v_inv_date, v_due_date, COALESCE(NULLIF(TRIM(p_service), ''), 'Ticket'), p_party_id, p_vendor_id,
    v_client_amt, v_vendor_amt, v_profit, v_paid_amt, v_status,
    NULLIF(TRIM(COALESCE(p_pnr, '')), ''),
    NULLIF(TRIM(COALESCE(p_ticket_no, '')), ''),
    NULLIF(TRIM(COALESCE(p_passport_no, '')), ''),
    COALESCE(p_passengers, '[]'::jsonb), COALESCE(NULLIF(TRIM(p_currency), ''), 'PKR'),
    p_sar_rate, p_sar_amount, COALESCE(p_commission, 0), COALESCE(p_wht, 0),
    COALESCE(p_more_details, '{}'::jsonb), p_notes, false, auth.uid()
  )
  RETURNING id INTO v_invoice_id;

  IF v_client_amt > 0 THEN
    INSERT INTO public.central_journal_entries (
      agency_id, entry_group_id, entry_date, account_type, party_id, invoice_id, booking_id, debit, credit, description, created_by
    ) VALUES (
      v_agency_id, v_group_id, v_inv_date, 'receivable', p_party_id, v_invoice_id, v_invoice_id,
      v_client_amt, 0, 'Booking Invoice ' || v_inv_no || ' (' || COALESCE(v_party_name, 'Client') || ')', auth.uid()
    );

    INSERT INTO public.central_journal_entries (
      agency_id, entry_group_id, entry_date, account_type, invoice_id, booking_id, debit, credit, description, created_by
    ) VALUES (
      v_agency_id, v_group_id, v_inv_date, 'revenue', v_invoice_id, v_invoice_id,
      0, v_client_amt, 'Sales Revenue: ' || COALESCE(p_service, 'Booking') || ' (' || v_inv_no || ')', auth.uid()
    );
  END IF;

  IF v_vendor_amt > 0 THEN
    INSERT INTO public.central_journal_entries (
      agency_id, entry_group_id, entry_date, account_type, invoice_id, booking_id, debit, credit, description, created_by
    ) VALUES (
      v_agency_id, v_group_id, v_inv_date, 'expense', v_invoice_id, v_invoice_id,
      v_vendor_amt, 0, 'Cost of Service: ' || COALESCE(p_service, 'Booking') || ' (' || v_inv_no || ')', auth.uid()
    );

    IF p_vendor_id IS NOT NULL THEN
      INSERT INTO public.central_journal_entries (
        agency_id, entry_group_id, entry_date, account_type, party_id, invoice_id, booking_id, debit, credit, description, created_by
      ) VALUES (
        v_agency_id, v_group_id, v_inv_date, 'payable', p_vendor_id, v_invoice_id, v_invoice_id,
        0, v_vendor_amt, 'Vendor Payable: ' || v_inv_no || ' (' || COALESCE(v_vendor_name, 'Vendor') || ')', auth.uid()
      );
    ELSE
      INSERT INTO public.central_journal_entries (
        agency_id, entry_group_id, entry_date, account_type, party_id, invoice_id, booking_id, debit, credit, description, created_by
      ) VALUES (
        v_agency_id, v_group_id, v_inv_date, 'payable', NULL, v_invoice_id, v_invoice_id,
        0, v_vendor_amt, 'Accrued Vendor Cost (Unassigned): ' || v_inv_no, auth.uid()
      );
    END IF;
  END IF;

  IF v_paid_amt > 0 THEN
    v_acc_id := public.resolve_agency_account(v_agency_id, p_account_id, p_payment_mode, NULLIF(p_more_details->>'selected_bank', ''));
    v_v_no := public.next_unused_agency_number(v_agency_id, 'voucher_crv');

    INSERT INTO public.payment_vouchers (
      agency_id, voucher_no, voucher_date, direction, payment_mode, account_id,
      party_id, amount, is_adjustment, adjustment_reason, bank_name, reference_no, notes, is_void, created_by
    ) VALUES (
      v_agency_id, v_v_no, v_inv_date, 'received', LOWER(COALESCE(p_payment_mode, 'cash')), v_acc_id,
      p_party_id, v_paid_amt, false, NULL, NULLIF(p_more_details->>'selected_bank', ''), 'AT-BOOKING-' || v_inv_no,
      'Initial payment at booking for ' || v_inv_no, false, auth.uid()
    )
    RETURNING id INTO v_voucher_id;

    INSERT INTO public.invoice_allocations (
      agency_id, voucher_id, invoice_id, allocated_amount
    ) VALUES (
      v_agency_id, v_voucher_id, v_invoice_id, v_paid_amt
    );

    INSERT INTO public.central_journal_entries (
      agency_id, entry_group_id, entry_date, account_type, account_id, invoice_id, booking_id, voucher_id, debit, credit, description, created_by
    ) VALUES (
      v_agency_id, v_group_id, v_inv_date, 'cash_bank', v_acc_id, v_invoice_id, v_invoice_id, v_voucher_id,
      v_paid_amt, 0, 'Receipt ' || v_v_no || ' for ' || v_inv_no, auth.uid()
    );

    INSERT INTO public.central_journal_entries (
      agency_id, entry_group_id, entry_date, account_type, party_id, invoice_id, booking_id, voucher_id, debit, credit, description, created_by
    ) VALUES (
      v_agency_id, v_group_id, v_inv_date, 'receivable', p_party_id, v_invoice_id, v_invoice_id, v_voucher_id,
      0, v_paid_amt, 'Initial payment reduction for ' || v_inv_no, auth.uid()
    );

    INSERT INTO public.transactions (
      agency_id, date, type, party_id, party_type, booking_id, account_id,
      debit, credit, method, reference_no, category, notes, created_by
    ) VALUES (
      v_agency_id, v_inv_date, 'payment_in', p_party_id, 'client', v_invoice_id, v_acc_id,
      v_paid_amt, 0, LOWER(COALESCE(p_payment_mode, 'cash')), v_v_no, 'Booking Receipt',
      'Initial payment for ' || v_inv_no, auth.uid()
    );
  END IF;

  IF v_vendor_paid_amt > 0 THEN
    v_vendor_ref := 'AT-VENDOR-BOOKING-' || v_inv_no;
    v_vendor_bank_name := CASE
      WHEN LOWER(COALESCE(p_payment_mode, 'cash')) = 'cash' THEN NULL
      ELSE NULLIF(TRIM(COALESCE(p_more_details->>'selected_bank', '')), '')
    END;

    SELECT pv.id, pv.voucher_no
    INTO v_vendor_voucher_id, v_vendor_v_no
    FROM public.payment_vouchers pv
    WHERE pv.agency_id = v_agency_id
      AND pv.reference_no = v_vendor_ref
      AND pv.direction = 'paid'
      AND COALESCE(pv.is_void, false) = false
    LIMIT 1;

    IF v_vendor_voucher_id IS NULL THEN
      v_vendor_voucher_res := public.save_payment_voucher_atomic(
        p_direction => 'paid',
        p_amount => v_vendor_paid_amt,
        p_payment_mode => LOWER(COALESCE(p_payment_mode, 'cash')),
        p_account_id => p_account_id,
        p_party_id => p_vendor_id,
        p_voucher_no => NULL,
        p_voucher_date => v_inv_date,
        p_reference_no => v_vendor_ref,
        p_is_adjustment => false,
        p_adjustment_reason => NULL,
        p_bank_name => v_vendor_bank_name,
        p_invoice_id => v_invoice_id,
        p_notes => 'Initial payment to vendor at booking for ' || v_inv_no,
        p_is_manual => false,
        p_request_id => NULL
      );

      v_vendor_voucher_id := (v_vendor_voucher_res->>'voucher_id')::UUID;
      v_vendor_v_no := v_vendor_voucher_res->>'voucher_no';
    END IF;
  END IF;

  IF p_party_id IS NOT NULL THEN
    PERFORM public.recalculate_party_balance(p_party_id, v_agency_id);
  END IF;
  IF p_vendor_id IS NOT NULL THEN
    PERFORM public.recalculate_party_balance(p_vendor_id, v_agency_id);
  END IF;

  v_result := jsonb_build_object(
    'success', true,
    'id', v_invoice_id,
    'invoice_id', v_invoice_id,
    'invoice_no', v_inv_no,
    'voucher_id', v_voucher_id,
    'voucher_no', v_v_no,
    'vendor_voucher_id', v_vendor_voucher_id,
    'vendor_voucher_no', v_vendor_v_no,
    'profit', v_profit,
    'payment_status', v_status
  );

  PERFORM public._idempotency_store(v_agency_id, p_request_id, 'save_booking_invoice', v_result);
  RETURN v_result;
END;
$function$;

-- 2. edit_booking_invoice_atomic (exact live 12-arg signature)
CREATE OR REPLACE FUNCTION public.edit_booking_invoice_atomic(
  p_invoice_id uuid,
  p_reason text,
  p_client_amount numeric DEFAULT NULL::numeric,
  p_vendor_payable numeric DEFAULT NULL::numeric,
  p_due_date date DEFAULT NULL::date,
  p_pnr text DEFAULT NULL::text,
  p_ticket_no text DEFAULT NULL::text,
  p_passport_no text DEFAULT NULL::text,
  p_passengers jsonb DEFAULT NULL::jsonb,
  p_more_details jsonb DEFAULT NULL::jsonb,
  p_notes text DEFAULT NULL::text,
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
  v_old public.booking_invoices%ROWTYPE;
  v_reason TEXT := TRIM(COALESCE(p_reason, ''));
  v_editor_name TEXT;

  v_old_client_amt NUMERIC;
  v_old_vendor_amt NUMERIC;
  v_new_client_amt NUMERIC;
  v_new_vendor_amt NUMERIC;
  v_paid_amt NUMERIC;
  v_new_profit NUMERIC;
  v_new_status TEXT;

  v_new_due_date DATE;
  v_new_pnr TEXT;
  v_new_ticket_no TEXT;
  v_new_passport_no TEXT;
  v_new_passengers JSONB;
  v_new_more_details JSONB;
  v_new_notes TEXT;

  v_old_diff JSONB := '{}'::jsonb;
  v_new_diff JSONB := '{}'::jsonb;
  v_changed_fields TEXT[] := '{}'::text[];
  v_affects_ledger BOOLEAN := false;

  v_rev_group_id UUID := gen_random_uuid();
  v_new_group_id UUID := gen_random_uuid();
  v_party_name TEXT := 'Client';
  v_vendor_name TEXT := 'Vendor';
  v_now TIMESTAMPTZ := now();
  v_result JSONB;
BEGIN
  PERFORM public.assert_module_permission(ARRAY['bookings', 'invoices'], 'write');

  IF NOT public.agency_license_ok(v_agency_id) THEN
    RAISE EXCEPTION 'Trial or license has expired. Please renew your plan to edit invoices. Viewing and exporting remain available.';
  END IF;

  v_cached := public._idempotency_check(v_agency_id, p_request_id);
  IF v_cached IS NOT NULL THEN
    RETURN v_cached;
  END IF;

  IF v_reason = '' THEN
    RAISE EXCEPTION 'Edit reason is required';
  END IF;

  SELECT * INTO v_old
  FROM public.booking_invoices
  WHERE id = p_invoice_id
    AND agency_id = v_agency_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION '403 Forbidden: Booking invoice not found in your active agency';
  END IF;

  IF COALESCE(v_old.is_void, false) = true
     OR LOWER(COALESCE(v_old.payment_status, 'unpaid')) IN ('void', 'refunded', 'cancelled') THEN
    RAISE EXCEPTION 'Voided or refunded invoices cannot be edited';
  END IF;

  v_old_client_amt := COALESCE(v_old.client_amount, 0);
  v_old_vendor_amt := COALESCE(v_old.vendor_payable, 0);
  v_paid_amt := GREATEST(0, COALESCE(v_old.paid_amount, 0));

  v_new_client_amt := COALESCE(p_client_amount, v_old_client_amt);
  v_new_vendor_amt := COALESCE(p_vendor_payable, v_old_vendor_amt);

  IF v_new_client_amt <= 0 THEN
    RAISE EXCEPTION 'Total amount must be greater than zero';
  END IF;

  IF v_new_vendor_amt < 0 THEN
    RAISE EXCEPTION 'Amounts cannot be negative';
  END IF;

  IF v_new_client_amt < v_paid_amt THEN
    RAISE EXCEPTION 'Total amount (PKR %) cannot be less than the amount already paid (PKR %). Edit linked payment vouchers first.',
      v_new_client_amt, v_paid_amt;
  END IF;

  v_new_due_date := COALESCE(p_due_date, v_old.due_date);
  v_new_pnr := CASE WHEN p_pnr IS NOT NULL THEN NULLIF(TRIM(p_pnr), '') ELSE v_old.pnr END;
  v_new_ticket_no := CASE WHEN p_ticket_no IS NOT NULL THEN NULLIF(TRIM(p_ticket_no), '') ELSE v_old.ticket_no END;
  v_new_passport_no := CASE WHEN p_passport_no IS NOT NULL THEN NULLIF(TRIM(p_passport_no), '') ELSE v_old.passport_no END;
  v_new_passengers := COALESCE(p_passengers, COALESCE(v_old.passengers, '[]'::jsonb));
  v_new_more_details := COALESCE(p_more_details, COALESCE(v_old.more_details, '{}'::jsonb));
  v_new_notes := CASE WHEN p_notes IS NOT NULL THEN NULLIF(TRIM(p_notes), '') ELSE v_old.notes END;

  IF v_new_client_amt IS DISTINCT FROM v_old_client_amt THEN
    v_old_diff := v_old_diff || jsonb_build_object('client_amount', v_old_client_amt);
    v_new_diff := v_new_diff || jsonb_build_object('client_amount', v_new_client_amt);
    v_changed_fields := array_append(v_changed_fields, 'client_amount');
    v_affects_ledger := true;
  END IF;

  IF v_new_vendor_amt IS DISTINCT FROM v_old_vendor_amt THEN
    v_old_diff := v_old_diff || jsonb_build_object('vendor_payable', v_old_vendor_amt);
    v_new_diff := v_new_diff || jsonb_build_object('vendor_payable', v_new_vendor_amt);
    v_changed_fields := array_append(v_changed_fields, 'vendor_payable');
    v_affects_ledger := true;
  END IF;

  IF v_new_due_date IS DISTINCT FROM v_old.due_date THEN
    v_old_diff := v_old_diff || jsonb_build_object('due_date', v_old.due_date);
    v_new_diff := v_new_diff || jsonb_build_object('due_date', v_new_due_date);
    v_changed_fields := array_append(v_changed_fields, 'due_date');
  END IF;

  IF v_new_pnr IS DISTINCT FROM v_old.pnr THEN
    v_old_diff := v_old_diff || jsonb_build_object('pnr', v_old.pnr);
    v_new_diff := v_new_diff || jsonb_build_object('pnr', v_new_pnr);
    v_changed_fields := array_append(v_changed_fields, 'pnr');
  END IF;

  IF v_new_ticket_no IS DISTINCT FROM v_old.ticket_no THEN
    v_old_diff := v_old_diff || jsonb_build_object('ticket_no', v_old.ticket_no);
    v_new_diff := v_new_diff || jsonb_build_object('ticket_no', v_new_ticket_no);
    v_changed_fields := array_append(v_changed_fields, 'ticket_no');
  END IF;

  IF v_new_passport_no IS DISTINCT FROM v_old.passport_no THEN
    v_old_diff := v_old_diff || jsonb_build_object('passport_no', v_old.passport_no);
    v_new_diff := v_new_diff || jsonb_build_object('passport_no', v_new_passport_no);
    v_changed_fields := array_append(v_changed_fields, 'passport_no');
  END IF;

  IF v_new_passengers IS DISTINCT FROM COALESCE(v_old.passengers, '[]'::jsonb) THEN
    v_old_diff := v_old_diff || jsonb_build_object('passengers', COALESCE(v_old.passengers, '[]'::jsonb));
    v_new_diff := v_new_diff || jsonb_build_object('passengers', v_new_passengers);
    v_changed_fields := array_append(v_changed_fields, 'passengers');
  END IF;

  IF v_new_more_details IS DISTINCT FROM COALESCE(v_old.more_details, '{}'::jsonb) THEN
    v_old_diff := v_old_diff || jsonb_build_object('more_details', COALESCE(v_old.more_details, '{}'::jsonb));
    v_new_diff := v_new_diff || jsonb_build_object('more_details', v_new_more_details);
    v_changed_fields := array_append(v_changed_fields, 'more_details');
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
      'invoice_id', v_old.id,
      'invoice_no', v_old.invoice_no
    );
    PERFORM public._idempotency_store(v_agency_id, p_request_id, 'edit_booking_invoice', v_result);
    RETURN v_result;
  END IF;

  v_new_profit := v_new_client_amt - v_new_vendor_amt;
  IF v_paid_amt >= v_new_client_amt AND v_new_client_amt > 0 THEN
    v_new_status := 'paid';
  ELSIF v_paid_amt > 0 THEN
    v_new_status := 'partial';
  ELSE
    v_new_status := 'unpaid';
  END IF;

  IF v_old.party_id IS NOT NULL THEN
    SELECT COALESCE(name, 'Client') INTO v_party_name
    FROM public.parties
    WHERE id = v_old.party_id AND agency_id = v_agency_id;
  END IF;

  IF v_old.vendor_id IS NOT NULL THEN
    SELECT COALESCE(name, 'Vendor') INTO v_vendor_name
    FROM public.parties
    WHERE id = v_old.vendor_id AND agency_id = v_agency_id;
  END IF;

  IF v_affects_ledger THEN
    IF v_old_client_amt > 0 THEN
      INSERT INTO public.central_journal_entries (
        agency_id, entry_group_id, entry_date, account_type, party_id,
        invoice_id, booking_id, debit, credit, description, is_reversal, created_by
      ) VALUES (
        v_agency_id, v_rev_group_id, v_old.invoice_date, 'receivable', v_old.party_id,
        v_old.id, v_old.id, 0, v_old_client_amt,
        'Reversal (Edit) Invoice ' || v_old.invoice_no || ' (' || COALESCE(v_party_name, 'Client') || ') — ' || v_reason,
        true, auth.uid()
      );

      INSERT INTO public.central_journal_entries (
        agency_id, entry_group_id, entry_date, account_type,
        invoice_id, booking_id, debit, credit, description, is_reversal, created_by
      ) VALUES (
        v_agency_id, v_rev_group_id, v_old.invoice_date, 'revenue',
        v_old.id, v_old.id, v_old_client_amt, 0,
        'Reversal (Edit) Sales Revenue: ' || COALESCE(v_old.service, 'Booking') || ' (' || v_old.invoice_no || ')',
        true, auth.uid()
      );
    END IF;

    IF v_old_vendor_amt > 0 THEN
      INSERT INTO public.central_journal_entries (
        agency_id, entry_group_id, entry_date, account_type,
        invoice_id, booking_id, debit, credit, description, is_reversal, created_by
      ) VALUES (
        v_agency_id, v_rev_group_id, v_old.invoice_date, 'expense',
        v_old.id, v_old.id, 0, v_old_vendor_amt,
        'Reversal (Edit) Cost of Service: ' || COALESCE(v_old.service, 'Booking') || ' (' || v_old.invoice_no || ')',
        true, auth.uid()
      );

      IF v_old.vendor_id IS NOT NULL THEN
        INSERT INTO public.central_journal_entries (
          agency_id, entry_group_id, entry_date, account_type, party_id,
          invoice_id, booking_id, debit, credit, description, is_reversal, created_by
        ) VALUES (
          v_agency_id, v_rev_group_id, v_old.invoice_date, 'payable', v_old.vendor_id,
          v_old.id, v_old.id, v_old_vendor_amt, 0,
          'Reversal (Edit) Vendor Payable: ' || v_old.invoice_no || ' (' || COALESCE(v_vendor_name, 'Vendor') || ')',
          true, auth.uid()
        );
      ELSE
        INSERT INTO public.central_journal_entries (
          agency_id, entry_group_id, entry_date, account_type, party_id,
          invoice_id, booking_id, debit, credit, description, is_reversal, created_by
        ) VALUES (
          v_agency_id, v_rev_group_id, v_old.invoice_date, 'payable', NULL,
          v_old.id, v_old.id, v_old_vendor_amt, 0,
          'Reversal (Edit) Accrued Vendor Cost (Unassigned): ' || v_old.invoice_no,
          true, auth.uid()
        );
      END IF;
    END IF;

    IF v_new_client_amt > 0 THEN
      INSERT INTO public.central_journal_entries (
        agency_id, entry_group_id, entry_date, account_type, party_id,
        invoice_id, booking_id, debit, credit, description, is_reversal, created_by
      ) VALUES (
        v_agency_id, v_new_group_id, v_old.invoice_date, 'receivable', v_old.party_id,
        v_old.id, v_old.id, v_new_client_amt, 0,
        'Edited Booking Invoice ' || v_old.invoice_no || ' (' || COALESCE(v_party_name, 'Client') || ')',
        false, auth.uid()
      );

      INSERT INTO public.central_journal_entries (
        agency_id, entry_group_id, entry_date, account_type,
        invoice_id, booking_id, debit, credit, description, is_reversal, created_by
      ) VALUES (
        v_agency_id, v_new_group_id, v_old.invoice_date, 'revenue',
        v_old.id, v_old.id, 0, v_new_client_amt,
        'Edited Sales Revenue: ' || COALESCE(v_old.service, 'Booking') || ' (' || v_old.invoice_no || ')',
        false, auth.uid()
      );
    END IF;

    IF v_new_vendor_amt > 0 THEN
      INSERT INTO public.central_journal_entries (
        agency_id, entry_group_id, entry_date, account_type,
        invoice_id, booking_id, debit, credit, description, is_reversal, created_by
      ) VALUES (
        v_agency_id, v_new_group_id, v_old.invoice_date, 'expense',
        v_old.id, v_old.id, v_new_vendor_amt, 0,
        'Edited Cost of Service: ' || COALESCE(v_old.service, 'Booking') || ' (' || v_old.invoice_no || ')',
        false, auth.uid()
      );

      IF v_old.vendor_id IS NOT NULL THEN
        INSERT INTO public.central_journal_entries (
          agency_id, entry_group_id, entry_date, account_type, party_id,
          invoice_id, booking_id, debit, credit, description, is_reversal, created_by
        ) VALUES (
          v_agency_id, v_new_group_id, v_old.invoice_date, 'payable', v_old.vendor_id,
          v_old.id, v_old.id, 0, v_new_vendor_amt,
          'Edited Vendor Payable: ' || v_old.invoice_no || ' (' || COALESCE(v_vendor_name, 'Vendor') || ')',
          false, auth.uid()
        );
      ELSE
        INSERT INTO public.central_journal_entries (
          agency_id, entry_group_id, entry_date, account_type, party_id,
          invoice_id, booking_id, debit, credit, description, is_reversal, created_by
        ) VALUES (
          v_agency_id, v_new_group_id, v_old.invoice_date, 'payable', NULL,
          v_old.id, v_old.id, 0, v_new_vendor_amt,
          'Edited Accrued Vendor Cost (Unassigned): ' || v_old.invoice_no,
          false, auth.uid()
        );
      END IF;
    END IF;
  END IF;

  UPDATE public.booking_invoices
  SET client_amount = v_new_client_amt,
      vendor_payable = v_new_vendor_amt,
      profit = v_new_profit,
      payment_status = v_new_status,
      due_date = v_new_due_date,
      pnr = v_new_pnr,
      ticket_no = v_new_ticket_no,
      passport_no = v_new_passport_no,
      passengers = v_new_passengers,
      more_details = v_new_more_details,
      notes = v_new_notes,
      is_edited = true,
      edit_count = COALESCE(edit_count, 0) + 1,
      last_edited_at = v_now,
      last_edited_by = auth.uid(),
      updated_at = v_now
  WHERE id = v_old.id
    AND agency_id = v_agency_id;

  IF v_affects_ledger THEN
    IF v_old.party_id IS NOT NULL THEN
      PERFORM public.recalculate_party_balance(v_old.party_id, v_agency_id);
    END IF;
    IF v_old.vendor_id IS NOT NULL THEN
      PERFORM public.recalculate_party_balance(v_old.vendor_id, v_agency_id);
    END IF;
  END IF;

  v_editor_name := public._resolve_editor_name(auth.uid());

  INSERT INTO public.document_edit_history (
    agency_id, document_type, document_id, document_no,
    edited_by, edited_by_name, edited_at, reason,
    old_values, new_values, changed_fields, affected_ledger, reversal_group_id
  ) VALUES (
    v_agency_id, 'booking_invoice', v_old.id, v_old.invoice_no,
    auth.uid(), v_editor_name, v_now, v_reason,
    v_old_diff, v_new_diff, v_changed_fields, v_affects_ledger,
    CASE WHEN v_affects_ledger THEN v_rev_group_id ELSE NULL END
  );

  v_result := jsonb_build_object(
    'success', true,
    'no_changes', false,
    'invoice_id', v_old.id,
    'invoice_no', v_old.invoice_no,
    'client_amount', v_new_client_amt,
    'vendor_payable', v_new_vendor_amt,
    'paid_amount', v_paid_amt,
    'remaining_amount', GREATEST(0, v_new_client_amt - v_paid_amt),
    'profit', v_new_profit,
    'payment_status', v_new_status,
    'affected_ledger', v_affects_ledger,
    'changed_fields', v_changed_fields,
    'last_edited_at', v_now
  );

  PERFORM public._idempotency_store(v_agency_id, p_request_id, 'edit_booking_invoice', v_result);
  RETURN v_result;
END;
$function$;

-- 3. save_payment_voucher_atomic (exact live 15-arg signature)
CREATE OR REPLACE FUNCTION public.save_payment_voucher_atomic(
  p_direction text,
  p_amount numeric,
  p_payment_mode text DEFAULT 'cash'::text,
  p_account_id uuid DEFAULT NULL::uuid,
  p_party_id uuid DEFAULT NULL::uuid,
  p_voucher_no text DEFAULT NULL::text,
  p_voucher_date date DEFAULT CURRENT_DATE,
  p_reference_no text DEFAULT NULL::text,
  p_is_adjustment boolean DEFAULT false,
  p_adjustment_reason text DEFAULT NULL::text,
  p_bank_name text DEFAULT NULL::text,
  p_invoice_id uuid DEFAULT NULL::uuid,
  p_notes text DEFAULT NULL::text,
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
  v_voucher_id UUID;
  v_group_id UUID := gen_random_uuid();
  v_v_no TEXT := NULLIF(TRIM(COALESCE(p_voucher_no, '')), '');
  v_acc_id UUID;
  v_rem_amount NUMERIC := p_amount;
  v_inv RECORD;
  v_alloc_amt NUMERIC;
  v_new_paid NUMERIC;
  v_party_name TEXT := 'Party';
  v_vdate DATE := COALESCE(p_voucher_date, public.karachi_today());
  v_ctype TEXT;
  v_result JSONB;
BEGIN
  PERFORM public.assert_module_permission(ARRAY['bookings', 'invoices', 'clients', 'vendors', 'payments'], 'write');

  IF NOT public.agency_license_ok(v_agency_id) THEN
    RAISE EXCEPTION 'Trial or license has expired. Please renew your plan to create new payment vouchers. Reading and exporting remain available.';
  END IF;

  v_cached := public._idempotency_check(v_agency_id, p_request_id);
  IF v_cached IS NOT NULL THEN
    RETURN v_cached;
  END IF;

  IF p_direction NOT IN ('received', 'paid') THEN
    RAISE EXCEPTION 'Invalid voucher direction: %', p_direction;
  END IF;

  IF COALESCE(p_amount, 0) <= 0 THEN
    RAISE EXCEPTION 'Voucher amount must be greater than zero';
  END IF;

  IF p_party_id IS NOT NULL THEN
    SELECT name INTO v_party_name
    FROM public.parties
    WHERE id = p_party_id AND agency_id = v_agency_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION '403 Forbidden: Party does not belong to your active agency';
    END IF;
  END IF;

  IF NOT COALESCE(p_is_adjustment, false) THEN
    v_acc_id := public.resolve_agency_account(v_agency_id, p_account_id, p_payment_mode, p_bank_name);
  ELSE
    v_acc_id := p_account_id;
  END IF;

  v_ctype := CASE WHEN p_direction = 'received' THEN 'voucher_crv' ELSE 'voucher_cpv' END;

  IF COALESCE(p_is_manual, false) THEN
    IF v_v_no IS NULL OR v_v_no ~* '^(__AUTO__|preview|auto-generated)$' THEN
      RAISE EXCEPTION 'Please enter a valid custom voucher number';
    END IF;
    IF public.is_document_number_taken(v_agency_id, v_ctype, v_v_no, NULL) THEN
      RAISE EXCEPTION 'Voucher number % already exists. Please use Auto or choose another number.', v_v_no;
    END IF;
  ELSE
    v_v_no := public.next_unused_agency_number(v_agency_id, v_ctype);
  END IF;

  INSERT INTO public.payment_vouchers (
    agency_id, voucher_no, voucher_date, direction, payment_mode, account_id,
    party_id, amount, is_adjustment, adjustment_reason, bank_name, reference_no, notes, is_void, created_by
  ) VALUES (
    v_agency_id, v_v_no, v_vdate, p_direction, LOWER(COALESCE(p_payment_mode, 'cash')), v_acc_id,
    p_party_id, p_amount, COALESCE(p_is_adjustment, false), p_adjustment_reason, p_bank_name, p_reference_no, p_notes, false, auth.uid()
  )
  RETURNING id INTO v_voucher_id;

  IF p_direction = 'received' THEN
    IF NOT COALESCE(p_is_adjustment, false) THEN
      INSERT INTO public.central_journal_entries (
        agency_id, entry_group_id, entry_date, account_type, account_id, voucher_id, debit, credit, description, created_by
      ) VALUES (
        v_agency_id, v_group_id, v_vdate, 'cash_bank', v_acc_id, v_voucher_id,
        p_amount, 0, 'Receipt Voucher ' || v_v_no || ' (' || COALESCE(v_party_name, 'Party') || ')', auth.uid()
      );

      INSERT INTO public.transactions (
        agency_id, date, type, party_id, party_type, booking_id, account_id,
        debit, credit, method, reference_no, category, notes, created_by
      ) VALUES (
        v_agency_id, v_vdate, 'payment_in', p_party_id, 'client', p_invoice_id, v_acc_id,
        p_amount, 0, LOWER(COALESCE(p_payment_mode, 'cash')), COALESCE(p_reference_no, v_v_no), 'Receipt Voucher', p_notes, auth.uid()
      );
    ELSE
      INSERT INTO public.central_journal_entries (
        agency_id, entry_group_id, entry_date, account_type, voucher_id, debit, credit, description, created_by
      ) VALUES (
        v_agency_id, v_group_id, v_vdate, 'expense', v_voucher_id,
        p_amount, 0, 'Client Adjustment ' || v_v_no || COALESCE(' — ' || NULLIF(TRIM(COALESCE(p_adjustment_reason, '')), ''), ''), auth.uid()
      );
    END IF;

    INSERT INTO public.central_journal_entries (
      agency_id, entry_group_id, entry_date, account_type, party_id, voucher_id, debit, credit, description, created_by
    ) VALUES (
      v_agency_id, v_group_id, v_vdate, 'receivable', p_party_id, v_voucher_id,
      0, p_amount, 'Payment from ' || COALESCE(v_party_name, 'Party') || ' (' || v_v_no || ')', auth.uid()
    );

    IF p_party_id IS NOT NULL OR p_invoice_id IS NOT NULL THEN
      FOR v_inv IN
        SELECT id, client_amount, paid_amount
        FROM public.booking_invoices
        WHERE agency_id = v_agency_id
          AND COALESCE(is_void, false) = false
          AND payment_status IN ('unpaid', 'partial')
          AND (
            id = p_invoice_id
            OR (p_party_id IS NOT NULL AND party_id = p_party_id)
          )
        ORDER BY CASE WHEN id = p_invoice_id THEN 0 ELSE 1 END, invoice_date ASC, created_at ASC
      LOOP
        EXIT WHEN v_rem_amount <= 0;
        v_alloc_amt := LEAST(v_rem_amount, GREATEST(0, COALESCE(v_inv.client_amount, 0) - COALESCE(v_inv.paid_amount, 0)));
        IF v_alloc_amt > 0 THEN
          v_new_paid := COALESCE(v_inv.paid_amount, 0) + v_alloc_amt;
          UPDATE public.booking_invoices
          SET paid_amount = v_new_paid,
              payment_status = CASE WHEN v_new_paid >= client_amount THEN 'paid' ELSE 'partial' END,
              updated_at = now()
          WHERE id = v_inv.id;

          INSERT INTO public.invoice_allocations (
            agency_id, voucher_id, invoice_id, allocated_amount
          ) VALUES (
            v_agency_id, v_voucher_id, v_inv.id, v_alloc_amt
          );

          v_rem_amount := v_rem_amount - v_alloc_amt;
        END IF;
      END LOOP;
    END IF;
  ELSE
    INSERT INTO public.central_journal_entries (
      agency_id, entry_group_id, entry_date, account_type, party_id, voucher_id, debit, credit, description, created_by
    ) VALUES (
      v_agency_id, v_group_id, v_vdate, 'payable', p_party_id, v_voucher_id,
      p_amount, 0, 'Payment to ' || COALESCE(v_party_name, 'Vendor') || ' (' || v_v_no || ')', auth.uid()
    );

    IF NOT COALESCE(p_is_adjustment, false) THEN
      INSERT INTO public.central_journal_entries (
        agency_id, entry_group_id, entry_date, account_type, account_id, voucher_id, debit, credit, description, created_by
      ) VALUES (
        v_agency_id, v_group_id, v_vdate, 'cash_bank', v_acc_id, v_voucher_id,
        0, p_amount, 'Payment Voucher ' || v_v_no, auth.uid()
      );

      INSERT INTO public.transactions (
        agency_id, date, type, party_id, party_type, booking_id, account_id,
        debit, credit, method, reference_no, category, notes, created_by
      ) VALUES (
        v_agency_id, v_vdate, 'payment_out', p_party_id, 'vendor', p_invoice_id, v_acc_id,
        0, p_amount, LOWER(COALESCE(p_payment_mode, 'cash')), COALESCE(p_reference_no, v_v_no), 'Vendor Payout', p_notes, auth.uid()
      );
    ELSE
      INSERT INTO public.central_journal_entries (
        agency_id, entry_group_id, entry_date, account_type, voucher_id, debit, credit, description, created_by
      ) VALUES (
        v_agency_id, v_group_id, v_vdate, 'income', v_voucher_id,
        0, p_amount, 'Vendor Adjustment ' || v_v_no || COALESCE(' — ' || NULLIF(TRIM(COALESCE(p_adjustment_reason, '')), ''), ''), auth.uid()
      );
    END IF;
  END IF;

  IF p_party_id IS NOT NULL THEN
    PERFORM public.recalculate_party_balance(p_party_id, v_agency_id);
  END IF;

  v_result := jsonb_build_object(
    'success', true,
    'id', v_voucher_id,
    'voucher_id', v_voucher_id,
    'voucher_no', v_v_no,
    'amount', p_amount,
    'direction', p_direction,
    'account_id', v_acc_id
  );

  PERFORM public._idempotency_store(v_agency_id, p_request_id, 'save_payment_voucher', v_result);
  RETURN v_result;
END;
$function$;

-- 4. edit_payment_voucher_atomic (exact live 9-arg signature)
CREATE OR REPLACE FUNCTION public.edit_payment_voucher_atomic(
  p_voucher_id uuid,
  p_reason text,
  p_amount numeric DEFAULT NULL::numeric,
  p_payment_mode text DEFAULT NULL::text,
  p_account_id uuid DEFAULT NULL::uuid,
  p_bank_name text DEFAULT NULL::text,
  p_reference_no text DEFAULT NULL::text,
  p_notes text DEFAULT NULL::text,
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
  v_old public.payment_vouchers%ROWTYPE;
  v_reason TEXT := TRIM(COALESCE(p_reason, ''));
  v_editor_name TEXT;

  v_old_mode TEXT;
  v_new_mode TEXT;
  v_old_amount NUMERIC;
  v_new_amount NUMERIC;
  v_new_bank_name TEXT;
  v_new_account_id UUID;
  v_old_acc_name TEXT;
  v_new_acc_name TEXT;
  v_new_ref_no TEXT;
  v_new_notes TEXT;

  v_old_diff JSONB := '{}'::jsonb;
  v_new_diff JSONB := '{}'::jsonb;
  v_changed_fields TEXT[] := '{}'::text[];
  v_affects_ledger BOOLEAN := false;

  v_rev_group_id UUID := gen_random_uuid();
  v_new_group_id UUID := gen_random_uuid();
  v_party_name TEXT := 'Party';

  v_alloc RECORD;
  v_alloc_count INT := 0;
  v_total_capacity NUMERIC := 0;
  v_rem_to_alloc NUMERIC;
  v_new_alloc NUMERIC;
  v_new_paid NUMERIC;
  v_new_inv_status TEXT;
  v_first_linked_invoice_id UUID := NULL;
  v_linked_invoice_ids UUID[] := '{}'::uuid[];
  v_updated_invoice_ids UUID[] := '{}'::uuid[];

  v_orig_tx public.transactions%ROWTYPE;
  v_has_orig_tx BOOLEAN := false;
  v_rev_tx_id UUID;
  v_now TIMESTAMPTZ := now();
  v_result JSONB;
BEGIN
  PERFORM public.assert_module_permission(ARRAY['bookings', 'invoices', 'clients', 'vendors', 'payments'], 'write');

  IF NOT public.agency_license_ok(v_agency_id) THEN
    RAISE EXCEPTION 'Trial or license has expired. Please renew your plan to edit payment vouchers. Viewing and exporting remain available.';
  END IF;

  v_cached := public._idempotency_check(v_agency_id, p_request_id);
  IF v_cached IS NOT NULL THEN
    RETURN v_cached;
  END IF;

  IF v_reason = '' THEN
    RAISE EXCEPTION 'Edit reason is required';
  END IF;

  SELECT * INTO v_old
  FROM public.payment_vouchers
  WHERE id = p_voucher_id
    AND agency_id = v_agency_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION '403 Forbidden: Payment voucher not found in your active agency';
  END IF;

  IF COALESCE(v_old.is_void, false) = true THEN
    RAISE EXCEPTION 'Voided payment vouchers cannot be edited';
  END IF;

  v_old_amount := COALESCE(v_old.amount, 0);
  v_new_amount := COALESCE(p_amount, v_old_amount);

  IF v_new_amount <= 0 THEN
    RAISE EXCEPTION 'Voucher amount must be greater than zero';
  END IF;

  v_old_mode := LOWER(COALESCE(v_old.payment_mode, 'cash'));
  v_new_mode := LOWER(COALESCE(NULLIF(TRIM(COALESCE(p_payment_mode, '')), ''), v_old_mode));

  IF v_new_mode NOT IN ('cash', 'bank', 'transfer') THEN
    RAISE EXCEPTION 'Invalid payment mode: %', v_new_mode;
  END IF;

  IF v_new_mode = 'cash' THEN
    v_new_bank_name := NULL;
  ELSIF p_bank_name IS NOT NULL THEN
    v_new_bank_name := NULLIF(TRIM(p_bank_name), '');
  ELSE
    v_new_bank_name := v_old.bank_name;
  END IF;

  IF NOT COALESCE(v_old.is_adjustment, false) THEN
    IF p_account_id IS NOT NULL THEN
      v_new_account_id := public.resolve_agency_account(v_agency_id, p_account_id, v_new_mode, v_new_bank_name);
    ELSIF v_new_mode IS DISTINCT FROM v_old_mode OR v_new_bank_name IS DISTINCT FROM v_old.bank_name OR v_old.account_id IS NULL THEN
      v_new_account_id := public.resolve_agency_account(v_agency_id, NULL, v_new_mode, v_new_bank_name);
    ELSE
      v_new_account_id := v_old.account_id;
    END IF;
  ELSE
    v_new_account_id := v_old.account_id;
  END IF;

  v_new_ref_no := CASE WHEN p_reference_no IS NOT NULL THEN NULLIF(TRIM(p_reference_no), '') ELSE v_old.reference_no END;
  v_new_notes := CASE WHEN p_notes IS NOT NULL THEN NULLIF(TRIM(p_notes), '') ELSE v_old.notes END;

  IF v_old.account_id IS NOT NULL THEN
    SELECT name INTO v_old_acc_name FROM public.accounts WHERE id = v_old.account_id AND agency_id = v_agency_id;
  END IF;
  IF v_new_account_id IS NOT NULL THEN
    SELECT name INTO v_new_acc_name FROM public.accounts WHERE id = v_new_account_id AND agency_id = v_agency_id;
  END IF;

  IF v_new_amount IS DISTINCT FROM v_old_amount THEN
    v_old_diff := v_old_diff || jsonb_build_object('amount', v_old_amount);
    v_new_diff := v_new_diff || jsonb_build_object('amount', v_new_amount);
    v_changed_fields := array_append(v_changed_fields, 'amount');
    v_affects_ledger := true;
  END IF;

  IF v_new_mode IS DISTINCT FROM v_old_mode THEN
    v_old_diff := v_old_diff || jsonb_build_object('payment_mode', v_old_mode);
    v_new_diff := v_new_diff || jsonb_build_object('payment_mode', v_new_mode);
    v_changed_fields := array_append(v_changed_fields, 'payment_mode');
    v_affects_ledger := true;
  END IF;

  IF v_new_account_id IS DISTINCT FROM v_old.account_id THEN
    v_old_diff := v_old_diff || jsonb_build_object('account_name', COALESCE(v_old_acc_name, v_old_mode));
    v_new_diff := v_new_diff || jsonb_build_object('account_name', COALESCE(v_new_acc_name, v_new_mode));
    v_changed_fields := array_append(v_changed_fields, 'account_id');
    v_affects_ledger := true;
  END IF;

  IF v_new_bank_name IS DISTINCT FROM v_old.bank_name THEN
    v_old_diff := v_old_diff || jsonb_build_object('bank_name', v_old.bank_name);
    v_new_diff := v_new_diff || jsonb_build_object('bank_name', v_new_bank_name);
    v_changed_fields := array_append(v_changed_fields, 'bank_name');
  END IF;

  IF v_new_ref_no IS DISTINCT FROM v_old.reference_no THEN
    v_old_diff := v_old_diff || jsonb_build_object('reference_no', v_old.reference_no);
    v_new_diff := v_new_diff || jsonb_build_object('reference_no', v_new_ref_no);
    v_changed_fields := array_append(v_changed_fields, 'reference_no');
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
      'voucher_id', v_old.id,
      'voucher_no', v_old.voucher_no
    );
    PERFORM public._idempotency_store(v_agency_id, p_request_id, 'edit_payment_voucher', v_result);
    RETURN v_result;
  END IF;

  IF v_old.party_id IS NOT NULL THEN
    SELECT COALESCE(name, 'Party') INTO v_party_name
    FROM public.parties
    WHERE id = v_old.party_id AND agency_id = v_agency_id;
  END IF;

  SELECT ia.invoice_id
  INTO v_first_linked_invoice_id
  FROM public.invoice_allocations ia
  WHERE ia.agency_id = v_agency_id
    AND ia.voucher_id = v_old.id
  ORDER BY ia.created_at ASC
  LIMIT 1;

  IF v_old.direction = 'received' AND (v_new_amount IS DISTINCT FROM v_old_amount) THEN
    FOR v_alloc IN
      SELECT
        ia.id AS alloc_id,
        ia.invoice_id,
        ia.allocated_amount,
        bi.client_amount,
        bi.paid_amount,
        bi.is_void,
        bi.payment_status,
        bi.invoice_date,
        bi.created_at
      FROM public.invoice_allocations ia
      JOIN public.booking_invoices bi
        ON bi.id = ia.invoice_id AND bi.agency_id = v_agency_id
      WHERE ia.agency_id = v_agency_id
        AND ia.voucher_id = v_old.id
      ORDER BY bi.invoice_date ASC, bi.created_at ASC, ia.created_at ASC
      FOR UPDATE OF bi
    LOOP
      v_alloc_count := v_alloc_count + 1;
      v_linked_invoice_ids := array_append(v_linked_invoice_ids, v_alloc.invoice_id);
      IF COALESCE(v_alloc.is_void, false) = true
         OR LOWER(COALESCE(v_alloc.payment_status, '')) IN ('void', 'refunded', 'cancelled') THEN
        RAISE EXCEPTION 'Cannot change amount on a voucher linked to a voided invoice';
      END IF;
      v_total_capacity := v_total_capacity + GREATEST(
        0,
        COALESCE(v_alloc.client_amount, 0) - GREATEST(0, COALESCE(v_alloc.paid_amount, 0) - COALESCE(v_alloc.allocated_amount, 0))
      );
    END LOOP;

    IF v_alloc_count > 0 THEN
      IF v_new_amount > v_total_capacity THEN
        RAISE EXCEPTION 'Edited voucher amount (PKR %) exceeds the unpaid total of the linked invoice(s) (PKR %).',
          v_new_amount, v_total_capacity;
      END IF;

      FOR v_alloc IN
        SELECT ia.invoice_id, ia.allocated_amount
        FROM public.invoice_allocations ia
        WHERE ia.agency_id = v_agency_id AND ia.voucher_id = v_old.id
      LOOP
        UPDATE public.booking_invoices
        SET paid_amount = GREATEST(0, COALESCE(paid_amount, 0) - COALESCE(v_alloc.allocated_amount, 0)),
            updated_at = v_now
        WHERE id = v_alloc.invoice_id AND agency_id = v_agency_id;
      END LOOP;

      DELETE FROM public.invoice_allocations
      WHERE agency_id = v_agency_id AND voucher_id = v_old.id;

      v_rem_to_alloc := v_new_amount;
      FOR v_alloc IN
        SELECT bi.id, bi.client_amount, bi.paid_amount
        FROM public.booking_invoices bi
        WHERE bi.agency_id = v_agency_id
          AND bi.id = ANY(v_linked_invoice_ids)
          AND COALESCE(bi.is_void, false) = false
          AND COALESCE(bi.payment_status, 'unpaid') NOT IN ('void', 'refunded', 'cancelled')
        ORDER BY CASE WHEN bi.id = v_first_linked_invoice_id THEN 0 ELSE 1 END, bi.invoice_date ASC, bi.created_at ASC
      LOOP
        IF v_rem_to_alloc > 0 THEN
          v_new_alloc := LEAST(
            v_rem_to_alloc,
            GREATEST(0, COALESCE(v_alloc.client_amount, 0) - COALESCE(v_alloc.paid_amount, 0))
          );
        ELSE
          v_new_alloc := 0;
        END IF;

        v_new_paid := COALESCE(v_alloc.paid_amount, 0) + v_new_alloc;
        v_new_inv_status := CASE
          WHEN v_new_paid >= COALESCE(v_alloc.client_amount, 0) AND COALESCE(v_alloc.client_amount, 0) > 0 THEN 'paid'
          WHEN v_new_paid > 0 THEN 'partial'
          ELSE 'unpaid'
        END;

        UPDATE public.booking_invoices
        SET paid_amount = v_new_paid,
            payment_status = v_new_inv_status,
            updated_at = v_now
        WHERE id = v_alloc.id AND agency_id = v_agency_id;

        IF v_new_alloc > 0 THEN
          INSERT INTO public.invoice_allocations (
            agency_id, voucher_id, invoice_id, allocated_amount
          ) VALUES (
            v_agency_id, v_old.id, v_alloc.id, v_new_alloc
          );
          v_rem_to_alloc := v_rem_to_alloc - v_new_alloc;
        END IF;

        v_updated_invoice_ids := array_append(v_updated_invoice_ids, v_alloc.id);
      END LOOP;
    END IF;
  END IF;

  IF v_affects_ledger THEN
    IF v_old.direction = 'received' THEN
      IF NOT COALESCE(v_old.is_adjustment, false) THEN
        INSERT INTO public.central_journal_entries (
          agency_id, entry_group_id, entry_date, account_type, account_id, voucher_id,
          debit, credit, description, is_reversal, created_by
        ) VALUES (
          v_agency_id, v_rev_group_id, v_old.voucher_date, 'cash_bank', v_old.account_id, v_old.id,
          0, v_old_amount,
          'Reversal (Edit) Receipt Voucher ' || v_old.voucher_no || ' — ' || v_reason,
          true, auth.uid()
        );
      ELSE
        INSERT INTO public.central_journal_entries (
          agency_id, entry_group_id, entry_date, account_type, voucher_id,
          debit, credit, description, is_reversal, created_by
        ) VALUES (
          v_agency_id, v_rev_group_id, v_old.voucher_date, 'expense', v_old.id,
          0, v_old_amount,
          'Reversal (Edit) Client Adjustment ' || v_old.voucher_no || ' — ' || v_reason,
          true, auth.uid()
        );
      END IF;

      INSERT INTO public.central_journal_entries (
        agency_id, entry_group_id, entry_date, account_type, party_id, voucher_id,
        debit, credit, description, is_reversal, created_by
      ) VALUES (
        v_agency_id, v_rev_group_id, v_old.voucher_date, 'receivable', v_old.party_id, v_old.id,
        v_old_amount, 0,
        'Reversal (Edit) Payment from ' || COALESCE(v_party_name, 'Party') || ' (' || v_old.voucher_no || ')',
        true, auth.uid()
      );

      IF NOT COALESCE(v_old.is_adjustment, false) THEN
        INSERT INTO public.central_journal_entries (
          agency_id, entry_group_id, entry_date, account_type, account_id, voucher_id,
          debit, credit, description, is_reversal, created_by
        ) VALUES (
          v_agency_id, v_new_group_id, v_old.voucher_date, 'cash_bank', v_new_account_id, v_old.id,
          v_new_amount, 0,
          'Edited Receipt Voucher ' || v_old.voucher_no || ' (' || COALESCE(v_party_name, 'Party') || ')',
          false, auth.uid()
        );
      ELSE
        INSERT INTO public.central_journal_entries (
          agency_id, entry_group_id, entry_date, account_type, voucher_id,
          debit, credit, description, is_reversal, created_by
        ) VALUES (
          v_agency_id, v_new_group_id, v_old.voucher_date, 'expense', v_old.id,
          v_new_amount, 0,
          'Edited Client Adjustment ' || v_old.voucher_no,
          false, auth.uid()
        );
      END IF;

      INSERT INTO public.central_journal_entries (
        agency_id, entry_group_id, entry_date, account_type, party_id, voucher_id,
        debit, credit, description, is_reversal, created_by
      ) VALUES (
        v_agency_id, v_new_group_id, v_old.voucher_date, 'receivable', v_old.party_id, v_old.id,
        0, v_new_amount,
        'Edited Payment from ' || COALESCE(v_party_name, 'Party') || ' (' || v_old.voucher_no || ')',
        false, auth.uid()
      );
    ELSE
      INSERT INTO public.central_journal_entries (
        agency_id, entry_group_id, entry_date, account_type, party_id, voucher_id,
        debit, credit, description, is_reversal, created_by
      ) VALUES (
        v_agency_id, v_rev_group_id, v_old.voucher_date, 'payable', v_old.party_id, v_old.id,
        0, v_old_amount,
        'Reversal (Edit) Payment to ' || COALESCE(v_party_name, 'Vendor') || ' (' || v_old.voucher_no || ') — ' || v_reason,
        true, auth.uid()
      );

      IF NOT COALESCE(v_old.is_adjustment, false) THEN
        INSERT INTO public.central_journal_entries (
          agency_id, entry_group_id, entry_date, account_type, account_id, voucher_id,
          debit, credit, description, is_reversal, created_by
        ) VALUES (
          v_agency_id, v_rev_group_id, v_old.voucher_date, 'cash_bank', v_old.account_id, v_old.id,
          v_old_amount, 0,
          'Reversal (Edit) Payment Voucher ' || v_old.voucher_no,
          true, auth.uid()
        );
      ELSE
        INSERT INTO public.central_journal_entries (
          agency_id, entry_group_id, entry_date, account_type, voucher_id,
          debit, credit, description, is_reversal, created_by
        ) VALUES (
          v_agency_id, v_rev_group_id, v_old.voucher_date, 'income', v_old.id,
          v_old_amount, 0,
          'Reversal (Edit) Vendor Adjustment ' || v_old.voucher_no || ' — ' || v_reason,
          true, auth.uid()
        );
      END IF;

      INSERT INTO public.central_journal_entries (
        agency_id, entry_group_id, entry_date, account_type, party_id, voucher_id,
        debit, credit, description, is_reversal, created_by
      ) VALUES (
        v_agency_id, v_new_group_id, v_old.voucher_date, 'payable', v_old.party_id, v_old.id,
        v_new_amount, 0,
        'Edited Payment to ' || COALESCE(v_party_name, 'Vendor') || ' (' || v_old.voucher_no || ')',
        false, auth.uid()
      );

      IF NOT COALESCE(v_old.is_adjustment, false) THEN
        INSERT INTO public.central_journal_entries (
          agency_id, entry_group_id, entry_date, account_type, account_id, voucher_id,
          debit, credit, description, is_reversal, created_by
        ) VALUES (
          v_agency_id, v_new_group_id, v_old.voucher_date, 'cash_bank', v_new_account_id, v_old.id,
          0, v_new_amount,
          'Edited Payment Voucher ' || v_old.voucher_no,
          false, auth.uid()
        );
      ELSE
        INSERT INTO public.central_journal_entries (
          agency_id, entry_group_id, entry_date, account_type, voucher_id,
          debit, credit, description, is_reversal, created_by
        ) VALUES (
          v_agency_id, v_new_group_id, v_old.voucher_date, 'income', v_old.id,
          0, v_new_amount,
          'Edited Vendor Adjustment ' || v_old.voucher_no,
          false, auth.uid()
        );
      END IF;
    END IF;

    IF NOT COALESCE(v_old.is_adjustment, false) THEN
      SELECT t.* INTO v_orig_tx
      FROM public.transactions t
      WHERE t.agency_id = v_agency_id
        AND t.reversed_of IS NULL
        AND (
          (t.legacy_source = 'payment_vouchers' AND t.legacy_id = v_old.id)
          OR (
            t.type = (CASE WHEN v_old.direction = 'received' THEN 'payment_in' ELSE 'payment_out' END)
            AND (
              t.reference_no = v_old.voucher_no
              OR (v_old.reference_no IS NOT NULL AND t.reference_no = v_old.reference_no)
            )
          )
        )
      ORDER BY
        CASE WHEN t.legacy_source = 'payment_vouchers' AND t.legacy_id = v_old.id THEN 0 ELSE 1 END,
        CASE WHEN t.party_id IS NOT DISTINCT FROM v_old.party_id THEN 0 ELSE 1 END,
        CASE WHEN t.account_id IS NOT DISTINCT FROM v_old.account_id THEN 0 ELSE 1 END,
        t.created_at DESC
      LIMIT 1
      FOR UPDATE;

      v_has_orig_tx := FOUND;

      IF v_has_orig_tx THEN
        INSERT INTO public.transactions (
          agency_id, date, type, party_id, party_type, booking_id, account_id,
          debit, credit, method, reference_no, category, notes, reversed_of,
          legacy_source, legacy_id, created_by
        ) VALUES (
          v_agency_id, v_old.voucher_date, 'adjustment', v_orig_tx.party_id, v_orig_tx.party_type,
          v_orig_tx.booking_id, v_orig_tx.account_id, v_orig_tx.credit, v_orig_tx.debit, v_orig_tx.method,
          'REV-' || COALESCE(v_orig_tx.reference_no, v_old.voucher_no),
          'Reversal', 'Edit Reversal (' || v_old.voucher_no || '): ' || v_reason,
          v_orig_tx.id, 'payment_vouchers', v_old.id, auth.uid()
        )
        RETURNING id INTO v_rev_tx_id;

        UPDATE public.transactions
        SET reversed_of = v_rev_tx_id,
            notes = COALESCE(NULLIF(notes, '') || ' | ', '') || 'REVERSED ON EDIT: ' || v_reason,
            updated_at = v_now
        WHERE id = v_orig_tx.id
          AND agency_id = v_agency_id;
      END IF;

      INSERT INTO public.transactions (
        agency_id, date, type, party_id, party_type, booking_id, account_id,
        debit, credit, method, reference_no, category, notes,
        legacy_source, legacy_id, created_by
      ) VALUES (
        v_agency_id,
        v_old.voucher_date,
        CASE WHEN v_old.direction = 'received' THEN 'payment_in' ELSE 'payment_out' END,
        v_old.party_id,
        CASE WHEN v_old.direction = 'received' THEN 'client' ELSE 'vendor' END,
        COALESCE(v_first_linked_invoice_id, CASE WHEN v_has_orig_tx THEN v_orig_tx.booking_id ELSE NULL END),
        v_new_account_id,
        CASE WHEN v_old.direction = 'received' THEN v_new_amount ELSE 0 END,
        CASE WHEN v_old.direction = 'paid' THEN v_new_amount ELSE 0 END,
        v_new_mode,
        COALESCE(v_new_ref_no, v_old.voucher_no),
        CASE WHEN v_old.direction = 'received' THEN 'Receipt Voucher' ELSE 'Vendor Payout' END,
        v_new_notes,
        'payment_vouchers',
        v_old.id,
        auth.uid()
      );
    END IF;
  ELSIF NOT COALESCE(v_old.is_adjustment, false) THEN
    UPDATE public.transactions
    SET reference_no = COALESCE(v_new_ref_no, v_old.voucher_no),
        notes = v_new_notes,
        updated_at = v_now
    WHERE agency_id = v_agency_id
      AND reversed_of IS NULL
      AND (
        (legacy_source = 'payment_vouchers' AND legacy_id = v_old.id)
        OR (
          type = (CASE WHEN v_old.direction = 'received' THEN 'payment_in' ELSE 'payment_out' END)
          AND (reference_no = v_old.voucher_no OR (v_old.reference_no IS NOT NULL AND reference_no = v_old.reference_no))
        )
      );
  END IF;

  UPDATE public.payment_vouchers
  SET amount = v_new_amount,
      payment_mode = v_new_mode,
      account_id = v_new_account_id,
      bank_name = v_new_bank_name,
      reference_no = v_new_ref_no,
      notes = v_new_notes,
      is_edited = true,
      edit_count = COALESCE(edit_count, 0) + 1,
      last_edited_at = v_now,
      last_edited_by = auth.uid(),
      updated_at = v_now
  WHERE id = v_old.id
    AND agency_id = v_agency_id;

  IF v_affects_ledger AND v_old.party_id IS NOT NULL THEN
    PERFORM public.recalculate_party_balance(v_old.party_id, v_agency_id);
  END IF;

  v_editor_name := public._resolve_editor_name(auth.uid());

  INSERT INTO public.document_edit_history (
    agency_id, document_type, document_id, document_no,
    edited_by, edited_by_name, edited_at, reason,
    old_values, new_values, changed_fields, affected_ledger, reversal_group_id
  ) VALUES (
    v_agency_id, 'payment_voucher', v_old.id, v_old.voucher_no,
    auth.uid(), v_editor_name, v_now, v_reason,
    v_old_diff, v_new_diff, v_changed_fields, v_affects_ledger,
    CASE WHEN v_affects_ledger THEN v_rev_group_id ELSE NULL END
  );

  v_result := jsonb_build_object(
    'success', true,
    'no_changes', false,
    'voucher_id', v_old.id,
    'voucher_no', v_old.voucher_no,
    'amount', v_new_amount,
    'payment_mode', v_new_mode,
    'account_id', v_new_account_id,
    'affected_ledger', v_affects_ledger,
    'updated_invoice_ids', v_updated_invoice_ids,
    'changed_fields', v_changed_fields,
    'last_edited_at', v_now
  );

  PERFORM public._idempotency_store(v_agency_id, p_request_id, 'edit_payment_voucher', v_result);
  RETURN v_result;
END;
$function$;

-- 5. record_refund (exact live 18-arg signature — NO overload ambiguity)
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
  p_is_manual boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_agency_id UUID := public.assert_agency_scope(NULL);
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
BEGIN
  PERFORM public.assert_module_permission(ARRAY['bookings', 'invoices', 'clients'], 'write');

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

  RETURN jsonb_build_object(
    'success', true,
    'refund_id', v_ref_id,
    'refund_no', v_ref_no,
    'voided_invoice', v_should_void
  );
END;
$function$;

-- 6. edit_refund_atomic (exact live 8-arg signature)
CREATE OR REPLACE FUNCTION public.edit_refund_atomic(
  p_refund_id uuid,
  p_reason text,
  p_refund_amount numeric DEFAULT NULL::numeric,
  p_vendor_refund_amount numeric DEFAULT NULL::numeric,
  p_deductions numeric DEFAULT NULL::numeric,
  p_refund_reason text DEFAULT NULL::text,
  p_notes text DEFAULT NULL::text,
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
  v_inv_is_void BOOLEAN := false;

  v_old_diff JSONB := '{}'::jsonb;
  v_new_diff JSONB := '{}'::jsonb;
  v_changed_fields TEXT[] := '{}'::text[];
  v_affects_ledger BOOLEAN := false;

  v_rev_group_id UUID := gen_random_uuid();
  v_new_group_id UUID := gen_random_uuid();
  v_orig_tx public.transactions%ROWTYPE;
  v_has_orig_tx BOOLEAN := false;
  v_rev_tx_id UUID;
  v_ref_no TEXT;
  v_now TIMESTAMPTZ := now();
  v_result JSONB;
BEGIN
  PERFORM public.assert_module_permission(ARRAY['bookings', 'invoices', 'clients'], 'write');

  IF NOT public.agency_license_ok(v_agency_id) THEN
    RAISE EXCEPTION 'Trial or license has expired. Please renew your plan to edit refunds. Viewing and exporting remain available.';
  END IF;

  v_cached := public._idempotency_check(v_agency_id, p_request_id);
  IF v_cached IS NOT NULL THEN
    RETURN v_cached;
  END IF;

  IF v_reason = '' THEN
    RAISE EXCEPTION 'Edit reason is required';
  END IF;

  SELECT * INTO v_old
  FROM public.refunds
  WHERE id = p_refund_id
    AND agency_id = v_agency_id
  FOR UPDATE;

  IF NOT FOUND THEN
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

  IF v_old.booking_id IS NOT NULL THEN
    SELECT * INTO v_inv
    FROM public.booking_invoices
    WHERE id = v_old.booking_id
      AND agency_id = v_agency_id;

    IF FOUND THEN
      v_has_inv := true;
      v_inv_is_void := COALESCE(v_inv.is_void, false);
      v_vendor_id := v_inv.vendor_id;
      IF COALESCE(v_inv.client_amount, 0) > 0
         AND v_new_client_amt > COALESCE(v_inv.client_amount, 0)
         AND v_new_client_amt > v_old_client_amt THEN
        RAISE EXCEPTION 'Refund amount (PKR %) cannot exceed the original invoice total (PKR %).',
          v_new_client_amt, v_inv.client_amount;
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
    PERFORM public._idempotency_store(v_agency_id, p_request_id, 'edit_refund', v_result);
    RETURN v_result;
  END IF;

  v_party_id := COALESCE(v_old.party_id, v_old.client_id);
  v_ref_no := COALESCE(v_old.refund_no, 'REF-' || UPPER(LEFT(v_old.id::text, 6)));

  IF v_old.account_id IS NOT NULL THEN
    v_acc_id := v_old.account_id;
  ELSIF v_old_client_amt > 0 OR v_new_client_amt > 0 THEN
    v_acc_id := public.resolve_agency_account(v_agency_id, NULL, COALESCE(v_old.payment_mode, 'cash'), v_old.bank_name);
  ELSE
    v_acc_id := NULL;
  END IF;

  IF v_affects_ledger THEN
    -- Only reverse & repost client refund entries if client refund amount actually changed
    IF v_old_client_amt IS DISTINCT FROM v_new_client_amt THEN
      IF v_old_client_amt > 0 THEN
        INSERT INTO public.central_journal_entries (
          agency_id, entry_group_id, entry_date, account_type, party_id,
          invoice_id, booking_id, refund_id, debit, credit, description, is_reversal, created_by
        ) VALUES (
          v_agency_id, v_rev_group_id, v_old.refund_date,
          CASE WHEN v_has_inv AND v_inv_is_void THEN 'receivable' ELSE 'revenue' END,
          v_party_id, v_old.booking_id, v_old.booking_id, v_old.id, 0, v_old_client_amt,
          'Reversal (Edit) Refund / Void: ' || v_ref_no || ' — ' || v_reason,
          true, auth.uid()
        );

        INSERT INTO public.central_journal_entries (
          agency_id, entry_group_id, entry_date, account_type, account_id,
          invoice_id, booking_id, refund_id, debit, credit, description, is_reversal, created_by
        ) VALUES (
          v_agency_id, v_rev_group_id, v_old.refund_date, 'cash_bank', v_acc_id,
          v_old.booking_id, v_old.booking_id, v_old.id, v_old_client_amt, 0,
          'Reversal (Edit) Refund Paid Out (' || v_ref_no || ')',
          true, auth.uid()
        );
      END IF;

      IF v_new_client_amt > 0 THEN
        INSERT INTO public.central_journal_entries (
          agency_id, entry_group_id, entry_date, account_type, party_id,
          invoice_id, booking_id, refund_id, debit, credit, description, is_reversal, created_by
        ) VALUES (
          v_agency_id, v_new_group_id, v_old.refund_date,
          CASE WHEN v_has_inv AND v_inv_is_void THEN 'receivable' ELSE 'revenue' END,
          v_party_id, v_old.booking_id, v_old.booking_id, v_old.id, v_new_client_amt, 0,
          'Edited Refund / Void: ' || v_ref_no || COALESCE(' (' || v_new_refund_reason || ')', ''),
          false, auth.uid()
        );

        INSERT INTO public.central_journal_entries (
          agency_id, entry_group_id, entry_date, account_type, account_id,
          invoice_id, booking_id, refund_id, debit, credit, description, is_reversal, created_by
        ) VALUES (
          v_agency_id, v_new_group_id, v_old.refund_date, 'cash_bank', v_acc_id,
          v_old.booking_id, v_old.booking_id, v_old.id, 0, v_new_client_amt,
          'Edited Refund Paid Out (' || v_ref_no || ')',
          false, auth.uid()
        );
      END IF;

      SELECT t.* INTO v_orig_tx
      FROM public.transactions t
      WHERE t.agency_id = v_agency_id
        AND t.reversed_of IS NULL
        AND (
          (t.legacy_source = 'refunds' AND t.legacy_id = v_old.id)
          OR (
            t.type = 'refund'
            AND (
              (v_old.refund_no IS NOT NULL AND t.reference_no = v_old.refund_no)
              OR (v_old.booking_id IS NOT NULL AND t.booking_id = v_old.booking_id AND COALESCE(t.credit, 0) = v_old_client_amt)
            )
          )
        )
      ORDER BY
        CASE WHEN t.legacy_source = 'refunds' AND t.legacy_id = v_old.id THEN 0 ELSE 1 END,
        t.created_at DESC
      LIMIT 1
      FOR UPDATE;

      v_has_orig_tx := FOUND;

      IF v_has_orig_tx THEN
        INSERT INTO public.transactions (
          agency_id, date, type, party_id, party_type, booking_id, account_id,
          debit, credit, method, reference_no, category, notes, reversed_of,
          legacy_source, legacy_id, created_by
        ) VALUES (
          v_agency_id, v_old.refund_date, 'adjustment', v_orig_tx.party_id, v_orig_tx.party_type,
          v_orig_tx.booking_id, v_orig_tx.account_id, v_orig_tx.credit, v_orig_tx.debit, v_orig_tx.method,
          'REV-' || COALESCE(v_orig_tx.reference_no, v_ref_no),
          'Reversal', 'Edit Reversal (' || v_ref_no || '): ' || v_reason,
          v_orig_tx.id, 'refunds', v_old.id, auth.uid()
        )
        RETURNING id INTO v_rev_tx_id;

        UPDATE public.transactions
        SET reversed_of = v_rev_tx_id,
            notes = COALESCE(NULLIF(notes, '') || ' | ', '') || 'REVERSED ON EDIT: ' || v_reason,
            updated_at = v_now
        WHERE id = v_orig_tx.id
          AND agency_id = v_agency_id;
      END IF;

      IF v_new_client_amt > 0 THEN
        INSERT INTO public.transactions (
          agency_id, date, type, party_id, party_type, booking_id, account_id,
          debit, credit, method, reference_no, category, notes,
          legacy_source, legacy_id, created_by
        ) VALUES (
          v_agency_id,
          v_old.refund_date,
          'refund',
          v_party_id,
          'client',
          v_old.booking_id,
          v_acc_id,
          0,
          v_new_client_amt,
          LOWER(COALESCE(v_old.payment_mode, 'cash')),
          v_ref_no,
          'Refund',
          COALESCE(v_new_notes, v_new_refund_reason),
          'refunds',
          v_old.id,
          auth.uid()
        );
      END IF;
    END IF;

    -- Balanced vendor refund journal correction when vendor_refund_amount changes
    IF v_old_vendor_amt IS DISTINCT FROM v_new_vendor_amt THEN
      v_vendor_acc_id := COALESCE(v_acc_id, public.resolve_agency_account(v_agency_id, NULL, COALESCE(v_old.payment_mode, 'cash'), v_old.bank_name));

      IF v_old_vendor_amt > 0 THEN
        IF v_has_inv AND v_inv_is_void THEN
          INSERT INTO public.central_journal_entries (
            agency_id, entry_group_id, entry_date, account_type, account_id,
            invoice_id, booking_id, refund_id, debit, credit, description, is_reversal, created_by
          ) VALUES (
            v_agency_id, v_rev_group_id, v_old.refund_date, 'cash_bank', v_vendor_acc_id,
            v_old.booking_id, v_old.booking_id, v_old.id, 0, v_old_vendor_amt,
            'Reversal (Edit) Vendor Refund Received (' || v_ref_no || ') — ' || v_reason, true, auth.uid()
          );
          INSERT INTO public.central_journal_entries (
            agency_id, entry_group_id, entry_date, account_type, party_id,
            invoice_id, booking_id, refund_id, debit, credit, description, is_reversal, created_by
          ) VALUES (
            v_agency_id, v_rev_group_id, v_old.refund_date, 'payable', v_vendor_id,
            v_old.booking_id, v_old.booking_id, v_old.id, v_old_vendor_amt, 0,
            'Reversal (Edit) Vendor Refund Offset (' || v_ref_no || ')', true, auth.uid()
          );
        ELSE
          INSERT INTO public.central_journal_entries (
            agency_id, entry_group_id, entry_date, account_type, party_id,
            invoice_id, booking_id, refund_id, debit, credit, description, is_reversal, created_by
          ) VALUES (
            v_agency_id, v_rev_group_id, v_old.refund_date, 'payable', v_vendor_id,
            v_old.booking_id, v_old.booking_id, v_old.id, 0, v_old_vendor_amt,
            'Reversal (Edit) Vendor Refund Claimed (' || v_ref_no || ') — ' || v_reason, true, auth.uid()
          );
          INSERT INTO public.central_journal_entries (
            agency_id, entry_group_id, entry_date, account_type,
            invoice_id, booking_id, refund_id, debit, credit, description, is_reversal, created_by
          ) VALUES (
            v_agency_id, v_rev_group_id, v_old.refund_date, 'expense',
            v_old.booking_id, v_old.booking_id, v_old.id, v_old_vendor_amt, 0,
            'Reversal (Edit) Vendor Refund Cost Reduction (' || v_ref_no || ')', true, auth.uid()
          );
        END IF;
      END IF;

      IF v_new_vendor_amt > 0 THEN
        IF v_has_inv AND v_inv_is_void THEN
          INSERT INTO public.central_journal_entries (
            agency_id, entry_group_id, entry_date, account_type, account_id,
            invoice_id, booking_id, refund_id, debit, credit, description, is_reversal, created_by
          ) VALUES (
            v_agency_id, v_new_group_id, v_old.refund_date, 'cash_bank', v_vendor_acc_id,
            v_old.booking_id, v_old.booking_id, v_old.id, v_new_vendor_amt, 0,
            'Edited Vendor Refund Received (' || v_ref_no || ')', false, auth.uid()
          );
          INSERT INTO public.central_journal_entries (
            agency_id, entry_group_id, entry_date, account_type, party_id,
            invoice_id, booking_id, refund_id, debit, credit, description, is_reversal, created_by
          ) VALUES (
            v_agency_id, v_new_group_id, v_old.refund_date, 'payable', v_vendor_id,
            v_old.booking_id, v_old.booking_id, v_old.id, 0, v_new_vendor_amt,
            'Edited Vendor Refund Offset (' || v_ref_no || ')', false, auth.uid()
          );
        ELSE
          INSERT INTO public.central_journal_entries (
            agency_id, entry_group_id, entry_date, account_type, party_id,
            invoice_id, booking_id, refund_id, debit, credit, description, is_reversal, created_by
          ) VALUES (
            v_agency_id, v_new_group_id, v_old.refund_date, 'payable', v_vendor_id,
            v_old.booking_id, v_old.booking_id, v_old.id, v_new_vendor_amt, 0,
            'Edited Vendor Refund Claimed (' || v_ref_no || ')', false, auth.uid()
          );
          INSERT INTO public.central_journal_entries (
            agency_id, entry_group_id, entry_date, account_type,
            invoice_id, booking_id, refund_id, debit, credit, description, is_reversal, created_by
          ) VALUES (
            v_agency_id, v_new_group_id, v_old.refund_date, 'expense',
            v_old.booking_id, v_old.booking_id, v_old.id, 0, v_new_vendor_amt,
            'Edited Vendor Refund Cost Reduction (' || v_ref_no || ')', false, auth.uid()
          );
        END IF;
      END IF;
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
      is_edited = true,
      edit_count = COALESCE(edit_count, 0) + 1,
      last_edited_at = v_now,
      last_edited_by = auth.uid(),
      updated_at = v_now
  WHERE id = v_old.id
    AND agency_id = v_agency_id;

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
    'affected_ledger', v_affects_ledger,
    'changed_fields', v_changed_fields,
    'last_edited_at', v_now
  );

  PERFORM public._idempotency_store(v_agency_id, p_request_id, 'edit_refund', v_result);
  RETURN v_result;
END;
$function$;

-- 7. recalculate_party_balance (exact live 2-arg signature — matches partyLedger.ts)
CREATE OR REPLACE FUNCTION public.recalculate_party_balance(
  p_party_id uuid,
  p_agency_id uuid DEFAULT NULL::uuid
)
RETURNS numeric
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_agency_id UUID;
  v_opening NUMERIC := 0;
  v_client_invoiced NUMERIC := 0;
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

  SELECT COALESCE(SUM(amount), 0) INTO v_client_paid
  FROM public.payment_vouchers pv
  WHERE pv.agency_id = v_agency_id
    AND pv.party_id = p_party_id
    AND pv.direction = 'received'
    AND COALESCE(pv.is_void, false) = false;

  SELECT COALESCE(SUM(COALESCE(r.client_refund_amount, r.refund_amount, 0)), 0) INTO v_client_refunded
  FROM public.refunds r
  LEFT JOIN public.booking_invoices bi ON bi.id = r.booking_id AND bi.agency_id = v_agency_id
  WHERE r.agency_id = v_agency_id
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

  SELECT COALESCE(SUM(COALESCE(r.vendor_refund_amount, 0)), 0) INTO v_vendor_refunded
  FROM public.refunds r
  LEFT JOIN public.booking_invoices bi ON bi.id = r.booking_id AND bi.agency_id = v_agency_id
  WHERE r.agency_id = v_agency_id
    AND (
      bi.vendor_id = p_party_id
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
    + (v_client_invoiced - v_client_paid + v_client_refunded)
    - (v_vendor_invoiced - v_vendor_paid + v_vendor_refunded);

  UPDATE public.parties
  SET current_balance = v_balance,
      updated_at = now()
  WHERE id = p_party_id AND agency_id = v_agency_id;

  RETURN v_balance;
END;
$function$;

-- 8. reverse_transaction (exact live 2-arg signature — manual/transfer only)
CREATE OR REPLACE FUNCTION public.reverse_transaction(
  p_transaction_id uuid,
  p_reason text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_agency_id UUID := public.assert_agency_scope(NULL);
  v_orig public.transactions%ROWTYPE;
  v_pair public.transactions%ROWTYPE;
  v_rev_id UUID;
  v_pair_rev_id UUID;
  v_rev_group_id UUID := gen_random_uuid();
  v_reason TEXT := COALESCE(NULLIF(TRIM(COALESCE(p_reason, '')), ''), 'Voided by user');
BEGIN
  PERFORM public.assert_module_permission(ARRAY['bookings', 'invoices', 'expenses'], 'delete');

  SELECT * INTO v_orig
  FROM public.transactions
  WHERE id = p_transaction_id AND agency_id = v_agency_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION '403 Forbidden: Transaction not found in your active agency';
  END IF;

  IF v_orig.reversed_of IS NOT NULL OR EXISTS (
    SELECT 1 FROM public.transactions WHERE agency_id = v_agency_id AND reversed_of = v_orig.id
  ) THEN
    RAISE EXCEPTION 'Transaction is already reversed';
  END IF;

  IF v_orig.legacy_source IN ('payment_vouchers', 'booking_invoices', 'expenses', 'refunds')
     OR v_orig.booking_id IS NOT NULL
     OR v_orig.type IN ('expense', 'refund')
     OR (
       v_orig.reference_no IS NOT NULL AND (
         EXISTS (
           SELECT 1 FROM public.payment_vouchers pv
           WHERE pv.agency_id = v_agency_id
             AND (pv.voucher_no = v_orig.reference_no OR pv.reference_no = v_orig.reference_no)
         )
         OR EXISTS (
           SELECT 1 FROM public.expenses e
           WHERE e.agency_id = v_agency_id AND e.reference_number = v_orig.reference_no
         )
         OR EXISTS (
           SELECT 1 FROM public.refunds r
           WHERE r.agency_id = v_agency_id AND r.refund_no = v_orig.reference_no
         )
       )
     ) THEN
    RAISE EXCEPTION 'Linked invoice, payment voucher, expense, or refund transactions cannot be reversed from the ledger. Please edit the document or record a refund/void in Sales & Expenses.';
  END IF;

  INSERT INTO public.transactions (
    agency_id, date, type, party_id, party_type, booking_id, account_id,
    debit, credit, method, reference_no, category, notes, reversed_of, created_by
  ) VALUES (
    v_agency_id, public.karachi_today(), 'adjustment', v_orig.party_id, v_orig.party_type,
    v_orig.booking_id, v_orig.account_id, v_orig.credit, v_orig.debit, v_orig.method,
    CASE WHEN v_orig.reference_no IS NOT NULL THEN 'REV-' || v_orig.reference_no ELSE NULL END,
    'Reversal', 'Reversal: ' || v_reason, v_orig.id, auth.uid()
  )
  RETURNING id INTO v_rev_id;

  UPDATE public.transactions
  SET reversed_of = v_rev_id,
      notes = COALESCE(NULLIF(notes, '') || ' | ', '') || 'REVERSED: ' || v_reason,
      updated_at = now()
  WHERE id = v_orig.id AND agency_id = v_agency_id;

  IF v_orig.type = 'transfer' AND v_orig.reference_no IS NOT NULL THEN
    INSERT INTO public.central_journal_entries (
      agency_id, entry_group_id, entry_date, account_type, account_id,
      debit, credit, description, is_reversal, created_by
    ) VALUES (
      v_agency_id, v_rev_group_id, public.karachi_today(), 'cash_bank', v_orig.account_id,
      v_orig.credit, v_orig.debit, 'Reversal Transfer (' || v_orig.reference_no || '): ' || v_reason, true, auth.uid()
    );

    SELECT * INTO v_pair
    FROM public.transactions
    WHERE agency_id = v_agency_id
      AND type = 'transfer'
      AND reference_no = v_orig.reference_no
      AND id <> v_orig.id
      AND reversed_of IS NULL
    LIMIT 1
    FOR UPDATE;

    IF FOUND THEN
      INSERT INTO public.transactions (
        agency_id, date, type, party_id, party_type, booking_id, account_id,
        debit, credit, method, reference_no, category, notes, reversed_of, created_by
      ) VALUES (
        v_agency_id, public.karachi_today(), 'adjustment', v_pair.party_id, v_pair.party_type,
        v_pair.booking_id, v_pair.account_id, v_pair.credit, v_pair.debit, v_pair.method,
        'REV-' || v_pair.reference_no, 'Reversal', 'Reversal (paired transfer): ' || v_reason, v_pair.id, auth.uid()
      )
      RETURNING id INTO v_pair_rev_id;

      UPDATE public.transactions
      SET reversed_of = v_pair_rev_id,
          notes = COALESCE(NULLIF(notes, '') || ' | ', '') || 'REVERSED: ' || v_reason,
          updated_at = now()
      WHERE id = v_pair.id AND agency_id = v_agency_id;

      INSERT INTO public.central_journal_entries (
        agency_id, entry_group_id, entry_date, account_type, account_id,
        debit, credit, description, is_reversal, created_by
      ) VALUES (
        v_agency_id, v_rev_group_id, public.karachi_today(), 'cash_bank', v_pair.account_id,
        v_pair.credit, v_pair.debit, 'Reversal Paired Transfer (' || v_pair.reference_no || '): ' || v_reason, true, auth.uid()
      );
    END IF;
  END IF;

  IF v_orig.party_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.parties WHERE id = v_orig.party_id AND agency_id = v_agency_id
  ) THEN
    PERFORM public.recalculate_party_balance(v_orig.party_id, v_agency_id);
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'reversed_transaction_id', v_orig.id,
    'reversal_transaction_id', v_rev_id
  );
END;
$function$;

NOTIFY pgrst, 'reload schema';

COMMIT;

