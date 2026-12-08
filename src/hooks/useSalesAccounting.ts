import { useCallback, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useCurrentAgencyId } from "@/hooks/useCurrentAgencyId";
import {
  fetchAgencyBookingInvoices,
  fetchAgencyClients,
  fetchAgencyExpenses,
  fetchAgencyPaymentVouchers,
  fetchAgencyRefunds,
  mapLegacyClientsToInvoices,
} from "@/lib/agencyQueries";
import { refreshAffectedFinancialQueries } from "@/lib/accountingEngine";
import { indexRefundsByInvoice } from "@/lib/refundUtils";
import {
  buildUnifiedVoucherRows,
  enrichInvoicesWithRefunds,
} from "@/lib/salesAccountingSelector";

export function useSalesAccounting() {
  const queryClient = useQueryClient();
  const { data: userAgencyId } = useCurrentAgencyId();

  const {
    data: rawInvoices = [],
    isFetched: invoicesFetched,
    refetch: refetchInvoices,
  } = useQuery({
    queryKey: ["booking_invoices", userAgencyId],
    enabled: !!userAgencyId,
    refetchOnWindowFocus: true,
    queryFn: () => fetchAgencyBookingInvoices(userAgencyId!),
  });

  const {
    data: rawVouchers = [],
    isFetched: vouchersFetched,
    refetch: refetchVouchers,
  } = useQuery({
    queryKey: ["payment_vouchers", userAgencyId],
    enabled: !!userAgencyId,
    refetchOnWindowFocus: true,
    queryFn: () => fetchAgencyPaymentVouchers(userAgencyId!),
  });

  const { data: fallbackTxVouchers = [] } = useQuery({
    queryKey: ["payment_vouchers_tx_fallback", userAgencyId],
    enabled: !!userAgencyId && vouchersFetched && rawVouchers.length === 0,
    refetchOnWindowFocus: true,
    queryFn: async () => {
      if (!userAgencyId) return [];
      const { data: txData } = await (supabase as any)
        .from("transactions")
        .select("*")
        .eq("agency_id", userAgencyId)
        .in("type", ["payment_in", "payment_out"])
        .order("date", { ascending: false });

      return (txData || []).map((t: any) => ({
        id: t.id,
        voucher_no: t.reference_no || `VCH-${t.id.slice(0, 4).toUpperCase()}`,
        voucher_date: t.date,
        direction: t.type === "payment_in" ? "received" : "paid",
        payment_mode: t.method || "cash",
        amount: t.debit > 0 ? t.debit : t.credit,
        party: { name: t.notes || "Party" },
        reference_no: t.reference_no,
        notes: t.notes,
        _isLegacyTxFallback: true,
      }));
    },
  });

  const vouchers = useMemo(
    () => (rawVouchers.length > 0 ? rawVouchers : fallbackTxVouchers),
    [rawVouchers, fallbackTxVouchers]
  );

  const { data: expenses = [], refetch: refetchExpenses } = useQuery({
    queryKey: ["expenses", userAgencyId],
    enabled: !!userAgencyId,
    refetchOnWindowFocus: true,
    queryFn: () => fetchAgencyExpenses(userAgencyId!),
  });

  const { data: clientsData = [] } = useQuery({
    queryKey: ["clients", userAgencyId],
    enabled: !!userAgencyId,
    refetchOnWindowFocus: true,
    queryFn: () => fetchAgencyClients(userAgencyId!),
  });

  const invoices = useMemo(() => {
    if (rawInvoices.length > 0) return rawInvoices;
    if (invoicesFetched) return mapLegacyClientsToInvoices(clientsData);
    return [];
  }, [rawInvoices, invoicesFetched, clientsData]);

  const { data: refunds = [], refetch: refetchRefunds } = useQuery({
    queryKey: ["refunds", userAgencyId],
    enabled: !!userAgencyId,
    refetchOnWindowFocus: true,
    queryFn: () => fetchAgencyRefunds(userAgencyId!),
  });

  const refundsByInvoiceId = useMemo(
    () => indexRefundsByInvoice(invoices, refunds),
    [invoices, refunds]
  );

  const enrichedInvoices = useMemo(
    () => enrichInvoicesWithRefunds(invoices, refunds),
    [invoices, refunds]
  );

  const invoiceById = useMemo(() => {
    const map: Record<string, any> = {};
    for (const inv of enrichedInvoices) {
      if (inv?.id) map[inv.id] = inv;
    }
    return map;
  }, [enrichedInvoices]);

  const unifiedVouchers = useMemo(
    () => buildUnifiedVoucherRows(vouchers, refunds, enrichedInvoices),
    [vouchers, refunds, enrichedInvoices]
  );

  const refetchAll = useCallback(() => {
    refreshAffectedFinancialQueries(queryClient, "all", userAgencyId);
    void refetchInvoices();
    void refetchVouchers();
    void refetchRefunds();
    void refetchExpenses();
  }, [queryClient, userAgencyId, refetchInvoices, refetchVouchers, refetchRefunds, refetchExpenses]);

  return {
    userAgencyId,
    invoices,
    enrichedInvoices,
    invoiceById,
    refundsByInvoiceId,
    vouchers,
    unifiedVouchers,
    expenses,
    clientsData,
    refunds,
    refetchInvoices,
    refetchVouchers,
    refetchRefunds,
    refetchExpenses,
    refetchAll,
  };
}
