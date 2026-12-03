-- ==============================================================================
-- READ-ONLY VERIFY FOR 20261203170300_audit_fix_03_lock_direct_ledger_writes.sql
-- ==============================================================================

SELECT
  t.table_name,
  has_table_privilege('authenticated', 'public.' || t.table_name, 'SELECT') AS auth_can_select,
  has_table_privilege('authenticated', 'public.' || t.table_name, 'INSERT') AS auth_can_insert,
  has_table_privilege('authenticated', 'public.' || t.table_name, 'UPDATE') AS auth_can_update,
  has_table_privilege('authenticated', 'public.' || t.table_name, 'DELETE') AS auth_can_delete,
  (SELECT string_agg(p.cmd, ', ' ORDER BY p.cmd) FROM pg_catalog.pg_policies p WHERE p.schemaname = 'public' AND p.tablename = t.table_name) AS active_policies
FROM (VALUES ('central_journal_entries'), ('transactions'), ('agency_counters')) AS t(table_name);

