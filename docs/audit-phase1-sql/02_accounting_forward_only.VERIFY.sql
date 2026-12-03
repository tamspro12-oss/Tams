-- ==============================================================================
-- READ-ONLY VERIFY FOR 20261203170200_audit_fix_02_accounting_forward_only.sql
-- ==============================================================================

SELECT
  'save_booking_invoice_atomic_unassigned_payable' AS check_name,
  CASE WHEN pg_catalog.pg_get_functiondef(p.oid) ILIKE '%Accrued Vendor Cost (Unassigned)%' THEN 'PASS' ELSE 'FAIL' END AS status
FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname = 'save_booking_invoice_atomic'

UNION ALL

SELECT
  'edit_booking_invoice_atomic_unassigned_payable',
  CASE WHEN pg_catalog.pg_get_functiondef(p.oid) ILIKE '%Accrued Vendor Cost (Unassigned)%' THEN 'PASS' ELSE 'FAIL' END
FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname = 'edit_booking_invoice_atomic'

UNION ALL

SELECT
  'save_payment_voucher_atomic_payments_perm_and_adj',
  CASE WHEN pg_catalog.pg_get_functiondef(p.oid) ILIKE '%''payments''%'
        AND pg_catalog.pg_get_functiondef(p.oid) ILIKE '%Client Adjustment%' THEN 'PASS' ELSE 'FAIL' END
FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname = 'save_payment_voucher_atomic'

UNION ALL

SELECT
  'edit_payment_voucher_atomic_adj_legs',
  CASE WHEN pg_catalog.pg_get_functiondef(p.oid) ILIKE '%Client Adjustment%' THEN 'PASS' ELSE 'FAIL' END
FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname = 'edit_payment_voucher_atomic'

UNION ALL

SELECT
  'record_refund_18_arg_and_fixes',
  CASE WHEN pg_catalog.pg_get_functiondef(p.oid) ILIKE '%Vendor Refund%'
        AND pg_catalog.pg_get_functiondef(p.oid) ILIKE '%Reversal (Void/Full Refund)%' THEN 'PASS' ELSE 'FAIL' END
FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname = 'record_refund'

UNION ALL

SELECT
  'edit_refund_atomic_vendor_legs',
  CASE WHEN pg_catalog.pg_get_functiondef(p.oid) ILIKE '%Edited Vendor Refund%' THEN 'PASS' ELSE 'FAIL' END
FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname = 'edit_refund_atomic'

UNION ALL

SELECT
  'recalculate_party_balance_client_refund',
  CASE WHEN pg_catalog.pg_get_functiondef(p.oid) ILIKE '%v_client_refunded%' THEN 'PASS' ELSE 'FAIL' END
FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname = 'recalculate_party_balance'

UNION ALL

SELECT
  'reverse_transaction_restricted',
  CASE WHEN pg_catalog.pg_get_functiondef(p.oid) ILIKE '%cannot be reversed from the ledger%' THEN 'PASS' ELSE 'FAIL' END
FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname = 'reverse_transaction';

