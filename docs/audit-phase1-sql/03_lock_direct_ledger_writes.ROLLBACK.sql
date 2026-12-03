-- ==============================================================================
-- ROLLBACK FOR 20261203170300_audit_fix_03_lock_direct_ledger_writes.sql
-- Restores exact pre-change RLS policies and grants on central_journal_entries,
-- transactions, and agency_counters.
-- ==============================================================================

BEGIN;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.central_journal_entries TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.transactions TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.agency_counters TO authenticated;

DROP POLICY IF EXISTS "central_journal_entries_strict_insert" ON public.central_journal_entries;
CREATE POLICY "central_journal_entries_strict_insert"
  ON public.central_journal_entries FOR INSERT TO authenticated
  WITH CHECK ((agency_id = (SELECT public.current_user_agency_id())) OR (SELECT public.has_role((SELECT auth.uid()), 'super_admin'::public.app_role)));

DROP POLICY IF EXISTS "central_journal_entries_strict_update" ON public.central_journal_entries;
CREATE POLICY "central_journal_entries_strict_update"
  ON public.central_journal_entries FOR UPDATE TO authenticated
  USING ((agency_id = (SELECT public.current_user_agency_id())) OR (SELECT public.has_role((SELECT auth.uid()), 'super_admin'::public.app_role)))
  WITH CHECK ((agency_id = (SELECT public.current_user_agency_id())) OR (SELECT public.has_role((SELECT auth.uid()), 'super_admin'::public.app_role)));

DROP POLICY IF EXISTS "central_journal_entries_strict_delete" ON public.central_journal_entries;
CREATE POLICY "central_journal_entries_strict_delete"
  ON public.central_journal_entries FOR DELETE TO authenticated
  USING ((agency_id = (SELECT public.current_user_agency_id())) OR (SELECT public.has_role((SELECT auth.uid()), 'super_admin'::public.app_role)));

DROP POLICY IF EXISTS "transactions_strict_insert" ON public.transactions;
CREATE POLICY "transactions_strict_insert"
  ON public.transactions FOR INSERT TO authenticated
  WITH CHECK ((agency_id = (SELECT public.current_user_agency_id())) OR (SELECT public.has_role((SELECT auth.uid()), 'super_admin'::public.app_role)));

DROP POLICY IF EXISTS "transactions_strict_update" ON public.transactions;
CREATE POLICY "transactions_strict_update"
  ON public.transactions FOR UPDATE TO authenticated
  USING ((agency_id = (SELECT public.current_user_agency_id())) OR (SELECT public.has_role((SELECT auth.uid()), 'super_admin'::public.app_role)))
  WITH CHECK ((agency_id = (SELECT public.current_user_agency_id())) OR (SELECT public.has_role((SELECT auth.uid()), 'super_admin'::public.app_role)));

DROP POLICY IF EXISTS "transactions_strict_delete" ON public.transactions;
CREATE POLICY "transactions_strict_delete"
  ON public.transactions FOR DELETE TO authenticated
  USING ((agency_id = (SELECT public.current_user_agency_id())) OR (SELECT public.has_role((SELECT auth.uid()), 'super_admin'::public.app_role)));

DROP POLICY IF EXISTS "agency_counters_strict_insert" ON public.agency_counters;
CREATE POLICY "agency_counters_strict_insert"
  ON public.agency_counters FOR INSERT TO authenticated
  WITH CHECK ((agency_id = (SELECT public.current_user_agency_id())) OR (SELECT public.has_role((SELECT auth.uid()), 'super_admin'::public.app_role)));

DROP POLICY IF EXISTS "agency_counters_strict_update" ON public.agency_counters;
CREATE POLICY "agency_counters_strict_update"
  ON public.agency_counters FOR UPDATE TO authenticated
  USING ((agency_id = (SELECT public.current_user_agency_id())) OR (SELECT public.has_role((SELECT auth.uid()), 'super_admin'::public.app_role)))
  WITH CHECK ((agency_id = (SELECT public.current_user_agency_id())) OR (SELECT public.has_role((SELECT auth.uid()), 'super_admin'::public.app_role)));

DROP POLICY IF EXISTS "agency_counters_strict_delete" ON public.agency_counters;
CREATE POLICY "agency_counters_strict_delete"
  ON public.agency_counters FOR DELETE TO authenticated
  USING ((agency_id = (SELECT public.current_user_agency_id())) OR (SELECT public.has_role((SELECT auth.uid()), 'super_admin'::public.app_role)));

NOTIFY pgrst, 'reload schema';

COMMIT;

