-- ==============================================================================
-- READ-ONLY VERIFY FOR 20261203170100_audit_fix_01_forms_and_banks.sql
-- ==============================================================================

SELECT
  'save_query_atomic_date_cast' AS check_name,
  CASE WHEN pg_catalog.pg_get_functiondef(p.oid) ILIKE '%::date%' THEN 'PASS' ELSE 'FAIL' END AS status
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname = 'save_query_atomic'

UNION ALL

SELECT
  'upsert_agency_bank_atomic_perm',
  CASE WHEN pg_catalog.pg_get_functiondef(p.oid) ILIKE '%assert_module_permission%' THEN 'PASS' ELSE 'FAIL' END
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname = 'upsert_agency_bank_atomic'

UNION ALL

SELECT
  'delete_agency_bank_atomic_safe',
  CASE WHEN pg_catalog.pg_get_functiondef(p.oid) ILIKE '%bank_action%'
        AND pg_catalog.pg_get_functiondef(p.oid) NOT ILIKE '%opening_balance = 0%'
       THEN 'PASS' ELSE 'FAIL' END
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname = 'delete_agency_bank_atomic'

UNION ALL

SELECT
  'queries_converted_invoice_id_col',
  CASE WHEN EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'queries' AND column_name = 'converted_invoice_id'
  ) THEN 'PASS' ELSE 'FAIL' END

UNION ALL

SELECT
  'quotations_converted_invoice_id_col',
  CASE WHEN EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'quotations' AND column_name = 'converted_invoice_id'
  ) THEN 'PASS' ELSE 'FAIL' END;

