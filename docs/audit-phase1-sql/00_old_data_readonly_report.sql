-- ==============================================================================
-- TAMS PRO — READ-ONLY OLD-DATA DIAGNOSTIC REPORT (ZERO WRITES)
-- File: docs/audit-phase1-sql/00_old_data_readonly_report.sql
--
-- Checks historical production data for:
--   1. Agencies whose central_journal_entries SUM(debit) <> SUM(credit)
--   2. Orphan agencies with zero profiles, sub_users, invoices, or parties
--   3. Booking invoices with a full refund in refunds that are still not voided
--   4. Parties whose stored parties.current_balance differs from the
--      reconciled ledger formula (opening + client net + client_refunds - vendor net)
-- ==============================================================================

WITH unbalanced_journals AS (
  SELECT
    agency_id,
    COUNT(*) AS line_count,
    ROUND(SUM(COALESCE(debit, 0))::numeric, 2) AS total_dr,
    ROUND(SUM(COALESCE(credit, 0))::numeric, 2) AS total_cr,
    ROUND((SUM(COALESCE(debit, 0)) - SUM(COALESCE(credit, 0)))::numeric, 2) AS diff
  FROM public.central_journal_entries
  GROUP BY agency_id
  HAVING ABS(SUM(COALESCE(debit, 0)) - SUM(COALESCE(credit, 0))) > 0.01
),
orphan_agencies AS (
  SELECT a.id AS agency_id, a.name, a.created_at
  FROM public.agencies a
  WHERE NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.agency_id = a.id)
    AND NOT EXISTS (SELECT 1 FROM public.sub_users s WHERE s.agency_id = a.id)
    AND NOT EXISTS (SELECT 1 FROM public.booking_invoices bi WHERE bi.agency_id = a.id)
    AND NOT EXISTS (SELECT 1 FROM public.parties pt WHERE pt.agency_id = a.id)
),
unvoided_full_refunds AS (
  SELECT
    r.agency_id,
    r.id AS refund_id,
    r.booking_id AS invoice_id,
    bi.invoice_no,
    bi.client_amount,
    COALESCE(r.client_refund_amount, r.refund_amount, 0) AS client_refund,
    COALESCE(r.deductions, 0) AS deductions,
    bi.payment_status,
    bi.is_void
  FROM public.refunds r
  JOIN public.booking_invoices bi ON bi.id = r.booking_id AND bi.agency_id = r.agency_id
  WHERE COALESCE(bi.is_void, false) = false
    AND COALESCE(bi.client_amount, 0) > 0
    AND (COALESCE(r.client_refund_amount, r.refund_amount, 0) + COALESCE(r.deductions, 0)) >= COALESCE(bi.client_amount, 0)
),
expected_party_balances AS (
  SELECT
    p.id AS party_id,
    p.agency_id,
    p.name,
    COALESCE(p.current_balance, 0) AS stored_balance,
    (
      COALESCE(p.opening_balance, 0)
      + (
        COALESCE((SELECT SUM(bi.client_amount) FROM public.booking_invoices bi
          WHERE bi.agency_id = p.agency_id AND bi.party_id = p.id
            AND COALESCE(bi.is_void, false) = false
            AND COALESCE(bi.payment_status, 'unpaid') NOT IN ('void', 'refunded', 'cancelled')), 0)
        - COALESCE((SELECT SUM(pv.amount) FROM public.payment_vouchers pv
          WHERE pv.agency_id = p.agency_id AND pv.party_id = p.id
            AND pv.direction = 'received' AND COALESCE(pv.is_void, false) = false), 0)
        + COALESCE((SELECT SUM(COALESCE(r.client_refund_amount, r.refund_amount, 0)) FROM public.refunds r
          LEFT JOIN public.booking_invoices bi ON bi.id = r.booking_id AND bi.agency_id = r.agency_id
          WHERE r.agency_id = p.agency_id AND (r.party_id = p.id OR r.client_id = p.id OR bi.party_id = p.id)), 0)
      )
      - (
        COALESCE((SELECT SUM(bi.vendor_payable) FROM public.booking_invoices bi
          WHERE bi.agency_id = p.agency_id AND bi.vendor_id = p.id
            AND COALESCE(bi.is_void, false) = false
            AND COALESCE(bi.payment_status, 'unpaid') NOT IN ('void', 'refunded', 'cancelled')), 0)
        - COALESCE((SELECT SUM(pv.amount) FROM public.payment_vouchers pv
          WHERE pv.agency_id = p.agency_id AND pv.party_id = p.id
            AND pv.direction = 'paid' AND COALESCE(pv.is_void, false) = false), 0)
        + COALESCE((SELECT SUM(COALESCE(r.vendor_refund_amount, 0)) FROM public.refunds r
          LEFT JOIN public.booking_invoices bi ON bi.id = r.booking_id AND bi.agency_id = r.agency_id
          WHERE r.agency_id = p.agency_id
            AND (bi.vendor_id = p.id OR EXISTS (
              SELECT 1 FROM public.refund_void_records rvr
              WHERE rvr.agency_id = r.agency_id AND rvr.vendor_id = p.id
                AND ((r.booking_id IS NOT NULL AND rvr.invoice_id = r.booking_id) OR (r.refund_no IS NOT NULL AND rvr.record_no = r.refund_no))
            ))), 0)
      )
    ) AS expected_balance
  FROM public.parties p
)
SELECT 'unbalanced_journal_agency' AS report_section, agency_id::text AS agency_id,
       'lines=' || line_count || ', dr=' || total_dr || ', cr=' || total_cr || ', diff=' || diff AS details
FROM unbalanced_journals
UNION ALL
SELECT 'orphan_agency' AS report_section, agency_id::text AS agency_id,
       'name=' || COALESCE(name, '') || ', created_at=' || COALESCE(created_at::text, '') AS details
FROM orphan_agencies
UNION ALL
SELECT 'unvoided_full_refund' AS report_section, agency_id::text AS agency_id,
       'invoice=' || COALESCE(invoice_no, invoice_id::text) || ', client_amt=' || client_amount || ', refund=' || client_refund || ', ded=' || deductions || ', status=' || COALESCE(payment_status, '') AS details
FROM unvoided_full_refunds
UNION ALL
SELECT 'party_balance_mismatch' AS report_section, agency_id::text AS agency_id,
       'party=' || name || ' (' || party_id::text || '), stored=' || ROUND(stored_balance::numeric, 2) || ', expected=' || ROUND(expected_balance::numeric, 2) AS details
FROM expected_party_balances
WHERE ABS(stored_balance - expected_balance) > 0.01
ORDER BY report_section, agency_id;

