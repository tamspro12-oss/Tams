import React, { useEffect, useRef, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { AgencyBankSelect } from "@/components/banks/AgencyBankSelect";
import { LockedDateField, getTodayDateString } from "@/components/ui/LockedDateField";
import { useAccounts } from "@/hooks/useUnifiedTransactions";
import { useCurrentAgencyId } from "@/hooks/useCurrentAgencyId";
import {
  refreshAffectedFinancialQueries,
  resolveAccountIdForPayment,
} from "@/lib/accountingEngine";
import { createRequestId, runBackgroundTask } from "@/lib/atomicSave";
import { runUiAtomicSave } from "@/lib/atomicSaveUi";
import { supabase } from "@/integrations/supabase/client";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CheckCircle2 } from "lucide-react";

interface ReceiveVendorRefundDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  refund: any | null;
  onSuccess?: () => void;
}

export const ReceiveVendorRefundDialog: React.FC<ReceiveVendorRefundDialogProps> = ({
  open,
  onOpenChange,
  refund,
  onSuccess,
}) => {
  const queryClient = useQueryClient();
  const { data: currentAgencyId } = useCurrentAgencyId();
  const { accounts = [] } = useAccounts();

  const [receivedDate, setReceivedDate] = useState<string>(() => getTodayDateString());
  const [paymentMode, setPaymentMode] = useState<"cash" | "bank">("bank");
  const [selectedBank, setSelectedBank] = useState<string>("");
  const [referenceNo, setReferenceNo] = useState<string>("");
  const [notes, setNotes] = useState<string>("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const isLockedRef = useRef(false);
  const requestIdRef = useRef<string>(createRequestId());

  useEffect(() => {
    if (!open) return;
    requestIdRef.current = createRequestId();
    setReceivedDate(getTodayDateString());
    setPaymentMode("bank");
    setSelectedBank(String(refund?.bank_name || ""));
    setReferenceNo("");
    setNotes("");
  }, [open, refund?.id, refund?.bank_name]);

  if (!refund) return null;

  const refundNo =
    refund.refund_no || refund.reference_no || `REF-${String(refund.id).slice(0, 6).toUpperCase()}`;
  const vendorAmt = Number(refund.vendor_refund_amount) || 0;

  const handleConfirm = async () => {
    if (isLockedRef.current || isSubmitting) return;
    if (paymentMode === "bank" && !selectedBank) {
      toast.error("Please select a bank account to receive the vendor refund.");
      return;
    }

    const accountId = resolveAccountIdForPayment(accounts, paymentMode, selectedBank);
    if (!accountId) {
      toast.error("Please configure a Cash or Bank account first.");
      return;
    }

    await runUiAtomicSave({
      requestIdRef,
      isLockedRef,
      setIsSubmitting,
      contextLabel: "ReceiveVendorRefundDialog.handleConfirm",
      fallbackErrorMessage: "Failed to record vendor refund receipt. Please try again.",
      execute: async (requestId) => {
        const { data, error } = await (supabase as any).rpc(
          "receive_vendor_refund_atomic",
          {
            p_refund_id: refund.id,
            p_account_id: accountId,
            p_method: paymentMode,
            p_bank_name: paymentMode === "bank" ? selectedBank : null,
            p_received_date: receivedDate,
            p_reference_no: referenceNo.trim() || null,
            p_notes: notes.trim() || null,
            p_request_id: requestId,
          }
        );
        if (error) throw error;
        if (data && data.success === false) {
          throw new Error(data.error || "Failed to receive vendor refund");
        }
        return data;
      },
      onSuccess: () => {
        onOpenChange(false);
        toast.success(
          `Vendor refund PKR ${vendorAmt.toLocaleString()} received for ${refundNo}`
        );
        runBackgroundTask("receive-vendor-refund-refresh", () => {
          refreshAffectedFinancialQueries(queryClient, "refund", currentAgencyId);
          if (onSuccess) onSuccess();
        });
      },
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[95vw] max-w-md p-5 gap-4">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <CheckCircle2 className="w-4 h-4 text-teal-600" />
            Receive Vendor Refund
          </DialogTitle>
          <DialogDescription className="text-xs">
            Posts <strong>Dr Bank / Cash</strong> and <strong>Cr Vendor Receivable</strong> for{" "}
            <span className="font-mono font-semibold">{refundNo}</span>.
          </DialogDescription>
        </DialogHeader>

        <div className="rounded-lg border bg-muted/40 p-3 flex items-center justify-between text-xs">
          <div>
            <div className="text-muted-foreground">Pending Vendor Refund</div>
            <div className="font-mono font-bold text-sm text-teal-700 dark:text-teal-400">
              PKR {vendorAmt.toLocaleString()}
            </div>
          </div>
          {refund.invoice_no && (
            <div className="text-right font-mono text-[11px] text-muted-foreground">
              Invoice: <strong className="text-foreground">{refund.invoice_no}</strong>
            </div>
          )}
        </div>

        <div className="space-y-3 text-xs">
          <LockedDateField
            label="Date Received"
            value={receivedDate}
            onChange={setReceivedDate}
            required
          />

          <div className="space-y-1">
            <Label htmlFor="rvr-mode" className="text-xs font-semibold">
              Deposit To
            </Label>
            <Select
              value={paymentMode}
              onValueChange={(v: "cash" | "bank") => setPaymentMode(v)}
            >
              <SelectTrigger id="rvr-mode" className="h-8 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="bank">Bank Account</SelectItem>
                <SelectItem value="cash">Cash in Hand</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {paymentMode === "bank" && (
            <AgencyBankSelect
              value={selectedBank}
              onChange={setSelectedBank}
              label="Bank Account"
              required={true}
            />
          )}

          <div className="space-y-1">
            <Label htmlFor="rvr-ref" className="text-xs font-semibold">
              Reference / Credit Note #
            </Label>
            <Input
              id="rvr-ref"
              name="vendorRefundRefNo"
              value={referenceNo}
              onChange={(e) => setReferenceNo(e.target.value)}
              placeholder="e.g. BSP-CR-1029"
              className="h-8 text-xs"
            />
          </div>

          <div className="space-y-1">
            <Label htmlFor="rvr-notes" className="text-xs font-semibold">
              Notes
            </Label>
            <Input
              id="rvr-notes"
              name="vendorRefundNotes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional remarks"
              className="h-8 text-xs"
            />
          </div>
        </div>

        <DialogFooter className="gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onOpenChange(false)}
            className="h-8 text-xs"
          >
            Cancel
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={isSubmitting}
            onClick={handleConfirm}
            className="h-8 text-xs bg-teal-600 hover:bg-teal-700 text-white"
          >
            {isSubmitting ? "Recording..." : "Confirm Receipt"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

