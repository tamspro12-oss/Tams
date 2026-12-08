-- ==============================================================================
-- TAMS PRO — EXPENSE EDIT ATOMIC RPC & AUDIT TRAIL
-- File: supabase/migrations/20261207120000_expense_edit_atomic_and_refund_sync.sql
--
-- SAFE & ADDITIVE ONLY (NO DROP TABLE / DROP COLUMN):
--   1. Adds audit metadata columns (is_edited, edit_count, last_edited_at,
--      last_edited_by) to public.expenses.
--   2. Widens document_edit_history.document_type CHECK constraint to allow
--      'expense' alongside 'booking_invoice', 'payment_voucher', 'refund'.
--   3. Creates public.edit_expense_atomic(...) using forward-only double-entry
--      reversals on central_journal_entries & transactions, strict agency
--      isolation, module permission checks, idempotency, and audit logging.
-- ==============================================================================

BEGIN;

-- 1. Add edit audit columns & updated_at to public.expenses
ALTER TABLE public.expenses
  ADD COLUMN IF NOT EXISTS is_edited BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS edit_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_edited_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_edited_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT now();

-- 2. Safely widen document_edit_history.document_type CHECK constraint to include 'expense'
DO $$
DECLARE
  v_conname TEXT;
BEGIN
  FOR v_conname IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'document_edit_history'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%document_type%'
  LOOP
    EXECUTE format('ALTER TABLE public.document_edit_history DROP CONSTRAINT IF EXISTS %I', v_conname);
  END LOOP;

  ALTER TABLE public.document_edit_history
    ADD CONSTRAINT document_edit_history_document_type_check
    CHECK (document_type IN ('booking_invoice', 'payment_voucher', 'refund', 'expense'));
END $$;

-- 3. Forward-only atomic expense edit RPC
CREATE OR REPLACE FUNCTION public.edit_expense_atomic(
  p_expense_id UUID,
  p_reason TEXT,
  p_expense_date DATE DEFAULT NULL,
  p_expense_type TEXT DEFAULT NULL,
  p_amount NUMERIC DEFAULT NULL,
  p_payment_mode TEXT DEFAULT NULL,
  p_account_id UUID DEFAULT NULL,
  p_bank_name TEXT DEFAULT NULL,
  p_notes TEXT DEFAULT NULL,
  p_is_recurring BOOLEAN DEFAULT NULL,
  p_recurring_frequency TEXT DEFAULT NULL,
  p_request_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_agency_id UUID := public.assert_agency_scope(NULL);
  v_cached JSONB;
  v_now TIMESTAMPTZ := now();
  v_reason TEXT := NULLIF(TRIM(COALESCE(p_reason, '')), '');
  v_old public.expenses%ROWTYPE;
  v_old_amount NUMERIC;
  v_new_amount NUMERIC;
  v_old_date DATE;
  v_new_date DATE;
  v_old_type TEXT;
  v_new_type TEXT;
  v_old_mode TEXT;
  v_new_mode TEXT;
  v_new_bank_name TEXT;
  v_old_account_id UUID;
  v_new_account_id UUID;
  v_old_acc_name TEXT;
  v_new_acc_name TEXT;
  v_new_notes TEXT;
  v_new_is_recurring BOOLEAN;
  v_new_freq TEXT;
  v_ref_no TEXT;
  v_old_diff JSONB := '{}'::jsonb;
  v_new_diff JSONB := '{}'::jsonb;
  v_changed_fields TEXT[] := ARRAY[]::TEXT[];
  v_affects_ledger BOOLEAN := false;
  v_rev_group_id UUID := gen_random_uuid();
  v_new_group_id UUID := gen_random_uuid();
  v_orig_tx public.transactions%ROWTYPE;
  v_has_orig_tx BOOLEAN := false;
  v_rev_tx_id UUID;
  v_editor_name TEXT;
  v_result JSONB;
BEGIN
  PERFORM public.assert_module_permission(ARRAY['expenses'], 'write');

  IF NOT public.agency_license_ok(v_agency_id) THEN
    RAISE EXCEPTION 'Trial or license has expired. Please renew your plan to edit expenses.';
  END IF;

  IF p_request_id IS NOT NULL AND to_regprocedure('public._idempotency_check(uuid,uuid)') IS NOT NULL THEN
    v_cached := public._idempotency_check(v_agency_id, p_request_id);
    IF v_cached IS NOT NULL THEN
      RETURN v_cached;
    END IF;
  END IF;

  IF v_reason IS NULL THEN
    RAISE EXCEPTION 'Edit reason is required.';
  END IF;

  SELECT * INTO v_old
  FROM public.expenses
  WHERE id = p_expense_id
    AND agency_id = v_agency_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION '403 Forbidden: Expense not found in your active agency.';
  END IF;

  v_ref_no := COALESCE(
    NULLIF(TRIM(COALESCE(v_old.reference_number, '')), ''),
    'EXP-' || UPPER(SUBSTRING(v_old.id::TEXT, 1, 6))
  );

  v_old_amount := COALESCE(v_old.amount, 0);
  v_new_amount := COALESCE(p_amount, v_old_amount);
  IF v_new_amount <= 0 THEN
    RAISE EXCEPTION 'Expense amount must be greater than zero.';
  END IF;

  v_old_date := COALESCE(v_old.expense_date, (v_old.created_at AT TIME ZONE 'Asia/Karachi')::DATE);
  v_new_date := COALESCE(p_expense_date, v_old_date);

  v_old_type := COALESCE(NULLIF(TRIM(v_old.expense_type), ''), 'General Expense');
  v_new_type := COALESCE(NULLIF(TRIM(COALESCE(p_expense_type, '')), ''), v_old_type);

  v_old_mode := LOWER(COALESCE(v_old.payment_mode, 'cash'));
  v_new_mode := LOWER(COALESCE(NULLIF(TRIM(COALESCE(p_payment_mode, '')), ''), v_old_mode));
  IF v_new_mode NOT IN ('cash', 'bank') THEN
    RAISE EXCEPTION 'Invalid payment mode: %', v_new_mode;
  END IF;

  IF v_new_mode = 'cash' THEN
    v_new_bank_name := NULL;
  ELSIF p_bank_name IS NOT NULL THEN
    v_new_bank_name := NULLIF(TRIM(p_bank_name), '');
  ELSE
    v_new_bank_name := v_old.bank_name;
  END IF;

  v_old_account_id := public.resolve_agency_account(v_agency_id, NULL, v_old_mode, v_old.bank_name);
  IF p_account_id IS NOT NULL THEN
    v_new_account_id := public.resolve_agency_account(v_agency_id, p_account_id, v_new_mode, v_new_bank_name);
  ELSIF v_new_mode IS DISTINCT FROM v_old_mode OR v_new_bank_name IS DISTINCT FROM v_old.bank_name THEN
    v_new_account_id := public.resolve_agency_account(v_agency_id, NULL, v_new_mode, v_new_bank_name);
  ELSE
    v_new_account_id := v_old_account_id;
  END IF;

  v_new_notes := CASE WHEN p_notes IS NOT NULL THEN NULLIF(TRIM(p_notes), '') ELSE v_old.notes END;
  v_new_is_recurring := COALESCE(p_is_recurring, COALESCE(v_old.is_recurring, false));
  v_new_freq := CASE
    WHEN NOT v_new_is_recurring THEN NULL
    WHEN p_recurring_frequency IS NOT NULL THEN NULLIF(LOWER(TRIM(p_recurring_frequency)), '')
    ELSE COALESCE(NULLIF(LOWER(TRIM(COALESCE(v_old.recurring_frequency, ''))), ''), 'monthly')
  END;

  IF v_old_account_id IS NOT NULL THEN
    SELECT name INTO v_old_acc_name FROM public.accounts WHERE id = v_old_account_id AND agency_id = v_agency_id;
  END IF;
  IF v_new_account_id IS NOT NULL THEN
    SELECT name INTO v_new_acc_name FROM public.accounts WHERE id = v_new_account_id AND agency_id = v_agency_id;
  END IF;

  IF v_new_date IS DISTINCT FROM v_old_date THEN
    v_old_diff := v_old_diff || jsonb_build_object('expense_date', v_old_date);
    v_new_diff := v_new_diff || jsonb_build_object('expense_date', v_new_date);
    v_changed_fields := array_append(v_changed_fields, 'expense_date');
    v_affects_ledger := true;
  END IF;

  IF v_new_type IS DISTINCT FROM v_old_type THEN
    v_old_diff := v_old_diff || jsonb_build_object('expense_type', v_old_type);
    v_new_diff := v_new_diff || jsonb_build_object('expense_type', v_new_type);
    v_changed_fields := array_append(v_changed_fields, 'expense_type');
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

  IF v_new_account_id IS DISTINCT FROM v_old_account_id THEN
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

  IF v_new_is_recurring IS DISTINCT FROM COALESCE(v_old.is_recurring, false) THEN
    v_old_diff := v_old_diff || jsonb_build_object('is_recurring', COALESCE(v_old.is_recurring, false));
    v_new_diff := v_new_diff || jsonb_build_object('is_recurring', v_new_is_recurring);
    v_changed_fields := array_append(v_changed_fields, 'is_recurring');
  END IF;

  IF v_new_freq IS DISTINCT FROM v_old.recurring_frequency THEN
    v_old_diff := v_old_diff || jsonb_build_object('recurring_frequency', v_old.recurring_frequency);
    v_new_diff := v_new_diff || jsonb_build_object('recurring_frequency', v_new_freq);
    v_changed_fields := array_append(v_changed_fields, 'recurring_frequency');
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
      'expense_id', v_old.id,
      'reference_no', v_ref_no
    );
    IF p_request_id IS NOT NULL AND to_regprocedure('public._idempotency_store(uuid,uuid,text,jsonb)') IS NOT NULL THEN
      PERFORM public._idempotency_store(v_agency_id, p_request_id, 'edit_expense', v_result);
    END IF;
    RETURN v_result;
  END IF;

  -- Forward-only double-entry reversal + repost when amount/mode/account/date changed
  IF v_affects_ledger THEN
    INSERT INTO public.central_journal_entries (
      agency_id, entry_group_id, entry_date, account_type, debit, credit, description, is_reversal, created_by
    ) VALUES (
      v_agency_id, v_rev_group_id, v_old_date, 'expense',
      0, v_old_amount,
      'Reversal (Edit) Operating Expense: ' || v_old_type || ' (' || v_ref_no || ') — ' || v_reason,
      true, auth.uid()
    );

    INSERT INTO public.central_journal_entries (
      agency_id, entry_group_id, entry_date, account_type, account_id, debit, credit, description, is_reversal, created_by
    ) VALUES (
      v_agency_id, v_rev_group_id, v_old_date, 'cash_bank', v_old_account_id,
      v_old_amount, 0,
      'Reversal (Edit) Expense Paid (' || v_ref_no || ')',
      true, auth.uid()
    );

    INSERT INTO public.central_journal_entries (
      agency_id, entry_group_id, entry_date, account_type, debit, credit, description, is_reversal, created_by
    ) VALUES (
      v_agency_id, v_new_group_id, v_new_date, 'expense',
      v_new_amount, 0,
      'Edited Operating Expense: ' || v_new_type || ' (' || v_ref_no || ')',
      false, auth.uid()
    );

    INSERT INTO public.central_journal_entries (
      agency_id, entry_group_id, entry_date, account_type, account_id, debit, credit, description, is_reversal, created_by
    ) VALUES (
      v_agency_id, v_new_group_id, v_new_date, 'cash_bank', v_new_account_id,
      0, v_new_amount,
      'Edited Expense Paid (' || v_ref_no || ')',
      false, auth.uid()
    );

    -- Reverse original transaction row and post corrected transaction row
    SELECT t.* INTO v_orig_tx
    FROM public.transactions t
    WHERE t.agency_id = v_agency_id
      AND t.reversed_of IS NULL
      AND (
        (t.legacy_source = 'expenses' AND t.legacy_id = v_old.id)
        OR (
          t.type = 'expense'
          AND v_old.reference_number IS NOT NULL
          AND t.reference_no = v_old.reference_number
        )
      )
    ORDER BY
      CASE WHEN t.legacy_source = 'expenses' AND t.legacy_id = v_old.id THEN 0 ELSE 1 END,
      t.created_at DESC
    LIMIT 1
    FOR UPDATE;

    v_has_orig_tx := FOUND;

    IF v_has_orig_tx THEN
      INSERT INTO public.transactions (
        agency_id, date, type, account_id, debit, credit, method, reference_no, category, notes,
        reversed_of, legacy_source, legacy_id, created_by
      ) VALUES (
        v_agency_id, v_old_date, 'adjustment', v_orig_tx.account_id,
        v_orig_tx.credit, v_orig_tx.debit, v_orig_tx.method,
        'REV-' || COALESCE(v_orig_tx.reference_no, v_ref_no),
        'Reversal', 'Edit Reversal (' || v_ref_no || '): ' || v_reason,
        v_orig_tx.id, 'expenses', v_old.id, auth.uid()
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
      agency_id, date, type, account_id, debit, credit, method, reference_no, category, notes,
      legacy_source, legacy_id, created_by
    ) VALUES (
      v_agency_id, v_new_date, 'expense', v_new_account_id,
      0, v_new_amount, v_new_mode, v_ref_no, v_new_type, v_new_notes,
      'expenses', v_old.id, auth.uid()
    );
  END IF;

  UPDATE public.expenses
  SET
    expense_date = v_new_date,
    expense_type = v_new_type,
    amount = v_new_amount,
    payment_mode = v_new_mode,
    bank_name = v_new_bank_name,
    notes = v_new_notes,
    is_recurring = v_new_is_recurring,
    recurring_frequency = v_new_freq,
    is_edited = true,
    edit_count = COALESCE(edit_count, 0) + 1,
    last_edited_at = v_now,
    last_edited_by = auth.uid(),
    updated_at = v_now
  WHERE id = v_old.id
    AND agency_id = v_agency_id;

  v_editor_name := public._resolve_editor_name(auth.uid());

  INSERT INTO public.document_edit_history (
    agency_id, document_type, document_id, document_no,
    edited_by, edited_by_name, edited_at, reason,
    old_values, new_values, changed_fields, affected_ledger, reversal_group_id
  ) VALUES (
    v_agency_id, 'expense', v_old.id, v_ref_no,
    auth.uid(), v_editor_name, v_now, v_reason,
    v_old_diff, v_new_diff, v_changed_fields, v_affects_ledger,
    CASE WHEN v_affects_ledger THEN v_rev_group_id ELSE NULL END
  );

  v_result := jsonb_build_object(
    'success', true,
    'expense_id', v_old.id,
    'reference_no', v_ref_no,
    'affected_ledger', v_affects_ledger,
    'changed_fields', v_changed_fields,
    'edit_count', COALESCE(v_old.edit_count, 0) + 1
  );

  IF p_request_id IS NOT NULL AND to_regprocedure('public._idempotency_store(uuid,uuid,text,jsonb)') IS NOT NULL THEN
    PERFORM public._idempotency_store(v_agency_id, p_request_id, 'edit_expense', v_result);
  END IF;

  RETURN v_result;
END;
$function$;

REVOKE ALL ON FUNCTION public.edit_expense_atomic(UUID, TEXT, DATE, TEXT, NUMERIC, TEXT, UUID, TEXT, TEXT, BOOLEAN, TEXT, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.edit_expense_atomic(UUID, TEXT, DATE, TEXT, NUMERIC, TEXT, UUID, TEXT, TEXT, BOOLEAN, TEXT, UUID) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
