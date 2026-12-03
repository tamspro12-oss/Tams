import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useRealtimeTable } from "@/hooks/useRealtimeTable";
import { useCurrentAgencyId } from "@/hooks/useCurrentAgencyId";

export function useAllClientPaymentHistory(clientIds: string[]) {
  const queryClient = useQueryClient();
  const { data: agencyId } = useCurrentAgencyId();
  
  const query = useQuery({
    queryKey: ["all-client-payment-history", agencyId, clientIds],
    queryFn: async () => {
      if (!agencyId || !clientIds.length) return [];

      const { data, error } = await supabase
        .from("client_payment_history")
        .select("*, clients(name)")
        .eq("agency_id", agencyId)
        .in("client_id", clientIds)
        .order("payment_date", { ascending: false });

      if (error) throw error;

      return data.map((payment) => ({
        ...payment,
        entityName: payment.clients?.name || "Unknown",
        entityId: payment.client_id,
      }));
    },
    enabled: !!agencyId && clientIds.length > 0,
    refetchOnWindowFocus: true,
  });

  // Real-time sync for all client payment history
  useRealtimeTable({
    table: 'client_payment_history',
    channelPrefix: 'all-client-payment-history',
    enabled: !!agencyId && clientIds.length > 0,
    onChange: (payload: any) => {
      console.log('Client payment history change detected:', payload.eventType);
      queryClient.invalidateQueries({ queryKey: ["all-client-payment-history"] });
    },
  });

  return query;
}

export function useAllVendorPaymentHistory(vendorIds: string[]) {
  const queryClient = useQueryClient();
  const { data: agencyId } = useCurrentAgencyId();
  
  const query = useQuery({
    queryKey: ["all-vendor-payment-history", agencyId, vendorIds],
    queryFn: async () => {
      if (!agencyId || !vendorIds.length) return [];

      const { data, error } = await supabase
        .from("vendor_payment_history")
        .select("*, vendors(name)")
        .eq("agency_id", agencyId)
        .in("vendor_id", vendorIds)
        .order("payment_date", { ascending: false });

      if (error) throw error;

      return data.map((payment) => ({
        ...payment,
        entityName: payment.vendors?.name || "Unknown",
        entityId: payment.vendor_id,
      }));
    },
    enabled: !!agencyId && vendorIds.length > 0,
    refetchOnWindowFocus: true,
  });

  // Real-time sync for all vendor payment history
  useRealtimeTable({
    table: 'vendor_payment_history',
    channelPrefix: 'all-vendor-payment-history',
    enabled: !!agencyId && vendorIds.length > 0,
    onChange: (payload: any) => {
      console.log('Vendor payment history change detected:', payload.eventType);
      queryClient.invalidateQueries({ queryKey: ["all-vendor-payment-history"] });
    },
  });

  return query;
}
