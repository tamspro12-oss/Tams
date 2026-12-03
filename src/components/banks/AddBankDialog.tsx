import React, { useState, useEffect, useRef } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Building2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useCurrentAgencyId } from "@/hooks/useCurrentAgencyId";
import { getAuthenticatedAgencyId } from "@/lib/agencyContext";
import { useQueryClient } from "@tanstack/react-query";
import { useFormKeyboardNav } from "@/hooks/useFormKeyboardNav";
import { toast } from "sonner";
import { AgencyBank } from "@/hooks/useAgencyBanks";
import { refreshAffectedFinancialQueries } from "@/lib/accountingEngine";
import { createRequestId, rpcWithPreSqlFallback, runBackgroundTask } from "@/lib/atomicSave";
import { runUiAtomicSave } from "@/lib/atomicSaveUi";

interface AddBankDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  bankToEdit?: AgencyBank | null;
  onSaved?: (bankName: string, bank?: AgencyBank) => void;
}

export const AddBankDialog: React.FC<AddBankDialogProps> = ({
  open,
  onOpenChange,
  bankToEdit = null,
  onSaved,
}) => {
  const queryClient = useQueryClient();
  const { data: agencyId } = useCurrentAgencyId();
  const formRef = useRef<HTMLFormElement>(null);

  const [bankName, setBankName] = useState("");
  const [accountTitle, setAccountTitle] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [branchName, setBranchName] = useState("");
  const [openingBalance, setOpeningBalance] = useState("0");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const isSubmittingRef = useRef(false);
  const requestIdRef = useRef<string>(createRequestId());

  useEffect(() => {
    if (open) {
      if (bankToEdit) {
        setBankName(bankToEdit.bank_name || "");
        setAccountTitle(bankToEdit.account_title || "");
        setAccountNumber(bankToEdit.account_number || "");
        setBranchName(bankToEdit.branch_name || "");
        setOpeningBalance(String(bankToEdit.opening_balance || 0));
      } else {
        setBankName("");
        setAccountTitle("");
        setAccountNumber("");
        setBranchName("");
        setOpeningBalance("0");
      }
    }
  }, [open, bankToEdit]);

  const handleSave = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (isSubmittingRef.current || isSubmitting) return;

    if (typeof navigator !== "undefined" && !navigator.onLine) {
      toast.error("You are offline — bank account not saved");
      return;
    }

    const trimmedBankName = bankName.trim();
    if (!trimmedBankName) {
      toast.error("Bank name is required");
      return;
    }

    if (!accountTitle.trim()) {
      toast.error("Account title is required");
      return;
    }

    const balanceNum = openingBalance.trim() === "" ? 0 : Number(openingBalance);
    if (!Number.isFinite(balanceNum) || balanceNum < 0) {
      toast.error("Opening balance must be a valid non-negative number");
      return;
    }

    const activeAgencyId = agencyId || (await getAuthenticatedAgencyId());
    if (!activeAgencyId) {
      toast.error("Unable to identify agency. Please reload and try again.");
      return;
    }

    const trimmedAccountTitle = accountTitle.trim();
    const trimmedAccountNumber = bankToEdit ? accountNumber.trim() : accountNumber.trim() || null;
    const trimmedBranchName = bankToEdit ? branchName.trim() : branchName.trim() || null;

    await runUiAtomicSave<AgencyBank | undefined>({
      requestIdRef,
      isLockedRef: isSubmittingRef,
      setIsSubmitting,
      contextLabel: "AddBankDialog.handleSave",
      fallbackErrorMessage: "Failed to save bank account",
      execute: async (requestId) => {
        const legacyParams = {
          p_id: bankToEdit?.id ?? null,
          p_bank_name: trimmedBankName,
          p_account_title: trimmedAccountTitle,
          p_account_number: trimmedAccountNumber,
          p_branch_name: trimmedBranchName,
          p_opening_balance: balanceNum,
          p_is_active: bankToEdit ? bankToEdit.is_active ?? true : true,
        };
        const rpcData = await rpcWithPreSqlFallback<any>(
          supabase as any,
          "upsert_agency_bank_atomic",
          { ...legacyParams, p_request_id: requestId },
          {
            legacyParams,
            legacyFallback: async () => {
              if (bankToEdit) {
                const { data: updatedBank, error: updateErr } = await (supabase as any)
                  .from("agency_banks")
                  .update({
                    bank_name: trimmedBankName,
                    account_title: trimmedAccountTitle,
                    account_number: trimmedAccountNumber,
                    branch_name: trimmedBranchName,
                    opening_balance: balanceNum,
                    updated_at: new Date().toISOString(),
                  })
                  .eq("id", bankToEdit.id)
                  .select()
                  .single();
                if (updateErr) throw updateErr;

                const oldFullAccountName = bankToEdit.account_number
                  ? `${bankToEdit.bank_name} (${bankToEdit.account_number})`
                  : bankToEdit.bank_name;
                const newFullAccountName = trimmedAccountNumber
                  ? `${trimmedBankName} (${trimmedAccountNumber})`
                  : trimmedBankName;

                const { error: accSyncErr } = await (supabase as any)
                  .from("accounts")
                  .update({
                    name: newFullAccountName,
                    opening_balance: balanceNum,
                  })
                  .eq("agency_id", activeAgencyId)
                  .eq("name", oldFullAccountName);

                if (accSyncErr) {
                  await (supabase as any)
                    .from("agency_banks")
                    .update({
                      bank_name: bankToEdit.bank_name,
                      account_title: bankToEdit.account_title,
                      account_number: bankToEdit.account_number ?? null,
                      branch_name: bankToEdit.branch_name ?? null,
                      opening_balance: bankToEdit.opening_balance ?? 0,
                      updated_at: new Date().toISOString(),
                    })
                    .eq("id", bankToEdit.id);
                  throw accSyncErr;
                }
                return { bank: updatedBank };
              }

              const { data: newBank, error: bankErr } = await (supabase as any)
                .from("agency_banks")
                .insert({
                  agency_id: activeAgencyId,
                  bank_name: trimmedBankName,
                  account_title: trimmedAccountTitle,
                  account_number: trimmedAccountNumber,
                  branch_name: trimmedBranchName,
                  opening_balance: balanceNum,
                  is_active: true,
                })
                .select()
                .single();
              if (bankErr) throw bankErr;

              const fullAccountName = trimmedAccountNumber
                ? `${trimmedBankName} (${trimmedAccountNumber})`
                : trimmedBankName;

              const { error: accErr } = await (supabase as any).from("accounts").insert({
                agency_id: activeAgencyId,
                name: fullAccountName,
                type: "bank",
                opening_balance: balanceNum,
                active: true,
              });
              if (accErr) {
                await (supabase as any).from("agency_banks").delete().eq("id", newBank.id);
                throw accErr;
              }
              return { bank: newBank };
            },
          }
        );
        return rpcData?.bank as AgencyBank | undefined;
      },
      onSuccess: (savedBank) => {
        onOpenChange(false);
        toast.success(
          bankToEdit
            ? `Bank account ${trimmedBankName} updated successfully`
            : `Bank account ${trimmedBankName} added successfully`
        );
        onSaved?.(trimmedBankName, savedBank);
        runBackgroundTask("AddBankDialog.refresh", () => {
          refreshAffectedFinancialQueries(queryClient, "bank", activeAgencyId);
        });
      },
    });
  };

  const isDirty = Boolean(
    bankName.trim() !== (bankToEdit?.bank_name || "") ||
      accountTitle.trim() !== (bankToEdit?.account_title || "") ||
      accountNumber.trim() !== (bankToEdit?.account_number || "") ||
      branchName.trim() !== (bankToEdit?.branch_name || "") ||
      openingBalance !== String(bankToEdit?.opening_balance || 0)
  );

  useFormKeyboardNav({
    containerRef: formRef,
    enabled: open,
    isDirty,
    onSave: () => handleSave(),
    onCancel: () => onOpenChange(false),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md p-5 bg-background border rounded-none shadow-xl">
        <DialogHeader className="pb-3 border-b">
          <div className="flex items-center gap-2">
            <div className="p-1.5 rounded-none bg-blue-50 dark:bg-blue-950/50 text-blue-600">
              <Building2 className="w-4 h-4" />
            </div>
            <DialogTitle className="text-base font-bold">
              {bankToEdit ? "Edit Bank Account" : "Add Bank Account"}
            </DialogTitle>
          </div>
        </DialogHeader>

        <form ref={formRef} onSubmit={handleSave} className="space-y-3 pt-2">
          <div>
            <Label className="text-xs font-semibold">
              Bank Name <span className="text-red-500">*</span>
            </Label>
            <Input
              value={bankName}
              onChange={(e) => setBankName(e.target.value)}
              placeholder="e.g. Meezan Bank / HBL / UBL"
              className="h-8 text-xs mt-1 rounded-none"
              required
              data-required-message="Bank name is required"
            />
          </div>

          <div>
            <Label className="text-xs font-semibold">
              Account Title <span className="text-red-500">*</span>
            </Label>
            <Input
              value={accountTitle}
              onChange={(e) => setAccountTitle(e.target.value)}
              placeholder="e.g. Usman Travels & Tours"
              className="h-8 text-xs mt-1 rounded-none"
              required
              data-required-message="Account title is required"
            />
          </div>

          <div>
            <Label className="text-xs font-semibold">Account Number (Optional)</Label>
            <Input
              value={accountNumber}
              onChange={(e) => setAccountNumber(e.target.value)}
              placeholder="e.g. 0101-0103456789 or IBAN"
              className="h-8 text-xs font-mono mt-1 rounded-none"
            />
          </div>

          <div>
            <Label className="text-xs font-semibold">Branch Name / City (Optional)</Label>
            <Input
              value={branchName}
              onChange={(e) => setBranchName(e.target.value)}
              placeholder="e.g. Main Branch, Lahore"
              className="h-8 text-xs mt-1 rounded-none"
            />
          </div>

          <div>
            <Label className="text-xs font-semibold">Opening Balance (PKR) (Optional)</Label>
            <Input
              type="number"
              value={openingBalance}
              onChange={(e) => setOpeningBalance(e.target.value)}
              placeholder="0"
              className="h-8 text-xs font-mono mt-1 rounded-none"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onOpenChange(false)}
              className="h-8 text-xs rounded-none cursor-pointer"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              data-save-button="true"
              disabled={isSubmitting}
              className="h-8 text-xs bg-[#0B192C] hover:bg-[#1E3E62] text-white rounded-none cursor-pointer"
            >
              {isSubmitting ? "Saving..." : bankToEdit ? "Update Bank" : "Save Bank"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
};
