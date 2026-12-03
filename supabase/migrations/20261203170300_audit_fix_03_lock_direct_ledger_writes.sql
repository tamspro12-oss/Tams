-- ==============================================================================
-- TAMS PRO — AUDIT FIX 03: LOCK DIRECT CLIENT WRITES ON LEDGER & COUNTERS
-- File: supabase/migrations/20261203170300_audit_fix_03_lock_direct_ledger_writes.sql
--
-- PLAIN-LANGUAGE SUMMARY OF CHANGES (BACKWARD COMPATIBLE WITH RPCs):
--   Removes direct INSERT, UPDATE, and DELETE permissions and RLS policies
--   for authenticated/anon users on:
--     - public.central_journal_entries
--     - public.transactions
--     - public.agency_counters
--   SELECT policies remain intact. All SECURITY DEFINER RPCs continue to
--   write to these tables normally.
-- ==============================================================================

BEGIN;

DROP POLICY IF EXISTS "central_journal_entries_strict_insert" ON public.central_journal_entries;
DROP POLICY IF EXISTS "central_journal_entries_strict_update" ON public.central_journal_entries;
DROP POLICY IF EXISTS "central_journal_entries_strict_delete" ON public.central_journal_entries;

DROP POLICY IF EXISTS "transactions_strict_insert" ON public.transactions;
DROP POLICY IF EXISTS "transactions_strict_update" ON public.transactions;
DROP POLICY IF EXISTS "transactions_strict_delete" ON public.transactions;

DROP POLICY IF EXISTS "agency_counters_strict_insert" ON public.agency_counters;
DROP POLICY IF EXISTS "agency_counters_strict_update" ON public.agency_counters;
DROP POLICY IF EXISTS "agency_counters_strict_delete" ON public.agency_counters;

REVOKE INSERT, UPDATE, DELETE ON TABLE public.central_journal_entries FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.transactions FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.agency_counters FROM PUBLIC, anon, authenticated;

GRANT SELECT ON TABLE public.central_journal_entries TO authenticated;
GRANT SELECT ON TABLE public.transactions TO authenticated;
GRANT SELECT ON TABLE public.agency_counters TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;

