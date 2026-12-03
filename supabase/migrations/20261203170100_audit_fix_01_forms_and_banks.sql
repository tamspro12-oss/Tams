-- ==============================================================================
-- TAMS PRO — AUDIT FIX 01: FORMS, BANK SAFETY & CONVERSION LINKAGE
-- File: supabase/migrations/20261203170100_audit_fix_01_forms_and_banks.sql
--
-- PLAIN-LANGUAGE SUMMARY OF CHANGES (100% ADDITIVE & BACKWARD COMPATIBLE):
--   1. Fixes public.save_query_atomic so due_date TEXT is safely cast to ::date
--      (empty string stays NULL), fixing SQLSTATE 42804 on every query save/edit.
--   2. Adds module permission check to public.upsert_agency_bank_atomic and
--      allows clearing optional fields (account_title, account_number, branch_name)
--      when empty string '' is passed, while preserving old values on NULL.
--   3. Hardens public.delete_agency_bank_atomic: adds module permission check,
--      checks all referencing tables (transactions, central_journal_entries,
--      payment_vouchers, refunds, expenses, payment histories, cash_bank_entries)
--      BEFORE deleting, deactivates the bank instead of deleting if any reference
--      exists, and NEVER zeroes accounts.opening_balance.
--   4. Adds nullable converted_invoice_id UUID columns on public.queries and
--      public.quotations referencing public.booking_invoices(id) ON DELETE SET NULL
--      (existing converted_booking_id columns and FKs are left untouched).
--
-- ZERO EXISTING DATA ROWS ARE MODIFIED.
-- ==============================================================================

BEGIN;

-- 1. Fix save_query_atomic (exact live 3-arg signature)
CREATE OR REPLACE FUNCTION public.save_query_atomic(
  p_query_data jsonb,
  p_id uuid DEFAULT NULL::uuid,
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
  v_cname TEXT := NULLIF(TRIM(COALESCE(p_query_data->>'client_name', '')), '');
  v_qtext TEXT := NULLIF(TRIM(COALESCE(p_query_data->>'query_text', '')), '');
  v_due_date DATE := NULLIF(TRIM(COALESCE(p_query_data->>'due_date', '')), '')::date;
  v_row public.queries%ROWTYPE;
  v_result JSONB;
BEGIN
  PERFORM public.assert_module_permission(ARRAY['queries'], 'write');

  v_cached := public._idempotency_check(v_agency_id, p_request_id);
  IF v_cached IS NOT NULL THEN
    RETURN v_cached;
  END IF;

  IF v_cname IS NULL THEN
    RAISE EXCEPTION 'Client name is required';
  END IF;
  IF v_qtext IS NULL THEN
    RAISE EXCEPTION 'Query details are required';
  END IF;

  IF p_id IS NULL THEN
    INSERT INTO public.queries (
      agency_id, client_name, contact_number, priority, query_text,
      status, assigned_to, due_date, notes
    ) VALUES (
      v_agency_id,
      v_cname,
      NULLIF(p_query_data->>'contact_number', ''),
      COALESCE(NULLIF(p_query_data->>'priority', ''), 'medium'),
      v_qtext,
      COALESCE(NULLIF(p_query_data->>'status', ''), 'pending'),
      NULLIF(p_query_data->>'assigned_to', ''),
      v_due_date,
      NULLIF(p_query_data->>'notes', '')
    )
    RETURNING * INTO v_row;
  ELSE
    SELECT * INTO v_row FROM public.queries WHERE id = p_id AND agency_id = v_agency_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION '403 Forbidden: Query not found in your active agency';
    END IF;

    UPDATE public.queries
    SET client_name = v_cname,
        contact_number = NULLIF(p_query_data->>'contact_number', ''),
        priority = COALESCE(NULLIF(p_query_data->>'priority', ''), priority),
        query_text = v_qtext,
        status = COALESCE(NULLIF(p_query_data->>'status', ''), status),
        assigned_to = NULLIF(p_query_data->>'assigned_to', ''),
        due_date = v_due_date,
        notes = NULLIF(p_query_data->>'notes', ''),
        updated_at = NOW()
    WHERE id = p_id AND agency_id = v_agency_id
    RETURNING * INTO v_row;
  END IF;

  v_result := jsonb_build_object(
    'success', true,
    'query', to_jsonb(v_row),
    'id', v_row.id
  );

  PERFORM public._idempotency_store(v_agency_id, p_request_id, 'save_query', v_result);
  RETURN v_result;
END;
$function$;

-- 2. Harden upsert_agency_bank_atomic (exact live 8-arg signature)
CREATE OR REPLACE FUNCTION public.upsert_agency_bank_atomic(
  p_id uuid DEFAULT NULL::uuid,
  p_bank_name text DEFAULT NULL::text,
  p_account_title text DEFAULT NULL::text,
  p_account_number text DEFAULT NULL::text,
  p_branch_name text DEFAULT NULL::text,
  p_opening_balance numeric DEFAULT 0,
  p_is_active boolean DEFAULT true,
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
  v_bank_name TEXT := NULLIF(TRIM(COALESCE(p_bank_name, '')), '');
  v_acc_no TEXT := NULLIF(TRIM(COALESCE(p_account_number, '')), '');
  v_acc_title TEXT := NULLIF(TRIM(COALESCE(p_account_title, '')), '');
  v_branch TEXT := NULLIF(TRIM(COALESCE(p_branch_name, '')), '');
  v_bal NUMERIC := COALESCE(p_opening_balance, 0);
  v_active BOOLEAN := COALESCE(p_is_active, true);
  v_old public.agency_banks%ROWTYPE;
  v_saved public.agency_banks%ROWTYPE;
  v_old_acc_name TEXT;
  v_new_acc_name TEXT;
  v_acc_id UUID;
  v_result JSONB;
BEGIN
  PERFORM public.assert_module_permission(ARRAY['settings', 'payments', 'expenses', 'invoices', 'bookings'], 'write');

  v_cached := public._idempotency_check(v_agency_id, p_request_id);
  IF v_cached IS NOT NULL THEN
    RETURN v_cached;
  END IF;

  IF v_bal < 0 THEN
    RAISE EXCEPTION 'Opening balance cannot be negative';
  END IF;

  IF p_id IS NULL THEN
    IF v_bank_name IS NULL THEN
      RAISE EXCEPTION 'Bank name is required';
    END IF;

    INSERT INTO public.agency_banks (
      agency_id, bank_name, account_title, account_number, branch_name, opening_balance, is_active
    ) VALUES (
      v_agency_id, v_bank_name, v_acc_title, v_acc_no, v_branch, v_bal, v_active
    )
    RETURNING * INTO v_saved;

    v_new_acc_name := CASE WHEN v_acc_no IS NOT NULL THEN v_bank_name || ' (' || v_acc_no || ')' ELSE v_bank_name END;

    SELECT id INTO v_acc_id
    FROM public.accounts
    WHERE agency_id = v_agency_id
      AND type = 'bank'
      AND (name = v_new_acc_name OR name = v_bank_name)
    LIMIT 1
    FOR UPDATE;

    IF v_acc_id IS NOT NULL THEN
      UPDATE public.accounts
      SET name = v_new_acc_name,
          opening_balance = v_bal,
          active = v_active,
          updated_at = NOW()
      WHERE id = v_acc_id AND agency_id = v_agency_id;
    ELSE
      INSERT INTO public.accounts (
        agency_id, type, name, opening_balance, active
      ) VALUES (
        v_agency_id, 'bank', v_new_acc_name, v_bal, v_active
      )
      RETURNING id INTO v_acc_id;
    END IF;
  ELSE
    SELECT * INTO v_old
    FROM public.agency_banks
    WHERE id = p_id AND agency_id = v_agency_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION '403 Forbidden: Bank account not found in your active agency';
    END IF;

    v_bank_name := COALESCE(v_bank_name, v_old.bank_name);
    -- Preserve old value if NULL is passed (legacy callers); allow '' to clear to NULL
    v_acc_no := CASE WHEN p_account_number IS NULL THEN v_old.account_number ELSE NULLIF(TRIM(p_account_number), '') END;
    v_acc_title := CASE WHEN p_account_title IS NULL THEN v_old.account_title ELSE NULLIF(TRIM(p_account_title), '') END;
    v_branch := CASE WHEN p_branch_name IS NULL THEN v_old.branch_name ELSE NULLIF(TRIM(p_branch_name), '') END;

    UPDATE public.agency_banks
    SET bank_name = v_bank_name,
        account_title = v_acc_title,
        account_number = v_acc_no,
        branch_name = v_branch,
        opening_balance = v_bal,
        is_active = v_active,
        updated_at = NOW()
    WHERE id = p_id AND agency_id = v_agency_id
    RETURNING * INTO v_saved;

    v_old_acc_name := CASE WHEN NULLIF(TRIM(COALESCE(v_old.account_number, '')), '') IS NOT NULL
                           THEN v_old.bank_name || ' (' || TRIM(v_old.account_number) || ')'
                           ELSE v_old.bank_name END;
    v_new_acc_name := CASE WHEN NULLIF(TRIM(COALESCE(v_saved.account_number, '')), '') IS NOT NULL
                           THEN v_saved.bank_name || ' (' || TRIM(v_saved.account_number) || ')'
                           ELSE v_saved.bank_name END;

    SELECT id INTO v_acc_id
    FROM public.accounts
    WHERE agency_id = v_agency_id
      AND type = 'bank'
      AND (name = v_old_acc_name OR name = v_old.bank_name OR name = v_new_acc_name)
    LIMIT 1
    FOR UPDATE;

    IF v_acc_id IS NOT NULL THEN
      UPDATE public.accounts
      SET name = v_new_acc_name,
          opening_balance = v_bal,
          active = v_active,
          updated_at = NOW()
      WHERE id = v_acc_id AND agency_id = v_agency_id;
    ELSE
      INSERT INTO public.accounts (
        agency_id, type, name, opening_balance, active
      ) VALUES (
        v_agency_id, 'bank', v_new_acc_name, v_bal, v_active
      )
      RETURNING id INTO v_acc_id;
    END IF;
  END IF;

  v_result := jsonb_build_object(
    'success', true,
    'bank', to_jsonb(v_saved),
    'account_id', v_acc_id
  );

  PERFORM public._idempotency_store(v_agency_id, p_request_id, 'upsert_agency_bank', v_result);
  RETURN v_result;
END;
$function$;

-- 3. Harden delete_agency_bank_atomic (exact live 1-arg signature)
CREATE OR REPLACE FUNCTION public.delete_agency_bank_atomic(p_bank_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_agency_id UUID := public.assert_agency_scope(NULL);
  v_bank public.agency_banks%ROWTYPE;
  v_full_name TEXT;
  v_acc_id UUID;
  v_bank_action TEXT := 'deleted';
  v_account_action TEXT := 'none';
  v_has_refs BOOLEAN := false;
BEGIN
  PERFORM public.assert_module_permission(ARRAY['settings', 'payments', 'expenses', 'invoices', 'bookings'], 'delete');

  SELECT * INTO v_bank
  FROM public.agency_banks
  WHERE id = p_bank_id AND agency_id = v_agency_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION '403 Forbidden: Bank account not found in your active agency';
  END IF;

  v_full_name := CASE WHEN NULLIF(TRIM(COALESCE(v_bank.account_number, '')), '') IS NOT NULL
                      THEN v_bank.bank_name || ' (' || TRIM(v_bank.account_number) || ')'
                      ELSE v_bank.bank_name END;

  SELECT id INTO v_acc_id
  FROM public.accounts
  WHERE agency_id = v_agency_id
    AND type = 'bank'
    AND (name = v_full_name OR name = v_bank.bank_name)
  LIMIT 1
  FOR UPDATE;

  v_has_refs := (
    (v_acc_id IS NOT NULL AND (
      EXISTS (SELECT 1 FROM public.transactions WHERE agency_id = v_agency_id AND account_id = v_acc_id)
      OR EXISTS (SELECT 1 FROM public.central_journal_entries WHERE agency_id = v_agency_id AND account_id = v_acc_id)
      OR EXISTS (SELECT 1 FROM public.payment_vouchers WHERE agency_id = v_agency_id AND account_id = v_acc_id)
      OR EXISTS (SELECT 1 FROM public.refunds WHERE agency_id = v_agency_id AND account_id = v_acc_id)
    ))
    OR EXISTS (SELECT 1 FROM public.payment_vouchers WHERE agency_id = v_agency_id AND bank_name IN (v_bank.bank_name, v_full_name))
    OR EXISTS (SELECT 1 FROM public.expenses WHERE agency_id = v_agency_id AND bank_name IN (v_bank.bank_name, v_full_name))
    OR EXISTS (SELECT 1 FROM public.refunds WHERE agency_id = v_agency_id AND bank_name IN (v_bank.bank_name, v_full_name))
    OR EXISTS (SELECT 1 FROM public.client_payment_history WHERE agency_id = v_agency_id AND bank_name IN (v_bank.bank_name, v_full_name))
    OR EXISTS (SELECT 1 FROM public.vendor_payment_history WHERE agency_id = v_agency_id AND bank_name IN (v_bank.bank_name, v_full_name))
    OR EXISTS (SELECT 1 FROM public.cash_bank_entries WHERE agency_id = v_agency_id AND bank_name IN (v_bank.bank_name, v_full_name))
  );

  IF v_has_refs THEN
    UPDATE public.agency_banks
    SET is_active = false,
        updated_at = NOW()
    WHERE id = p_bank_id AND agency_id = v_agency_id;
    v_bank_action := 'deactivated';

    IF v_acc_id IS NOT NULL THEN
      -- Never zero opening_balance so historical bank ledger balances remain intact
      UPDATE public.accounts
      SET active = false,
          updated_at = NOW()
      WHERE id = v_acc_id AND agency_id = v_agency_id;
      v_account_action := 'deactivated';
    END IF;
  ELSE
    DELETE FROM public.agency_banks
    WHERE id = p_bank_id AND agency_id = v_agency_id;
    v_bank_action := 'deleted';

    IF v_acc_id IS NOT NULL THEN
      DELETE FROM public.accounts
      WHERE id = v_acc_id AND agency_id = v_agency_id;
      v_account_action := 'deleted';
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'deleted_bank_id', p_bank_id,
    'bank_action', v_bank_action,
    'account_id', v_acc_id,
    'account_action', v_account_action
  );
END;
$function$;

-- 4. Additive invoice conversion link columns (leaving legacy converted_booking_id untouched)
ALTER TABLE public.queries
  ADD COLUMN IF NOT EXISTS converted_invoice_id UUID REFERENCES public.booking_invoices(id) ON DELETE SET NULL;

ALTER TABLE public.quotations
  ADD COLUMN IF NOT EXISTS converted_invoice_id UUID REFERENCES public.booking_invoices(id) ON DELETE SET NULL;

NOTIFY pgrst, 'reload schema';

COMMIT;

