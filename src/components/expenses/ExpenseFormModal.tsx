import React, { useState, useMemo, useEffect, useRef } from "react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { useExpenses } from "@/hooks/useStorage";
import { useCurrentAgencyId } from "@/hooks/useCurrentAgencyId";
import { useAccounts } from "@/hooks/useUnifiedTransactions";
import {
  resolveAccountIdForPayment,
  refreshAffectedFinancialQueries,
} from "@/lib/accountingEngine";
import { LockedDateField, getTodayDateString } from "@/components/ui/LockedDateField";
import { useFormKeyboardNav } from "@/hooks/useFormKeyboardNav";
import { AgencyBankSelect } from "@/components/banks/AgencyBankSelect";
import { supabase } from "@/integrations/supabase/client";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CopyValue } from "@/components/ui/CopyValue";
import { DocumentNumberControl } from "@/components/ui/DocumentNumberControl";
import {
  createRequestId,
  rpcWithPreSqlFallback,
  runBackgroundTask,
} from "@/lib/atomicSave";
import { runUiAtomicSave } from "@/lib/atomicSaveUi";
import {
  Receipt,
  Repeat,
  CalendarDays,
  Plus,
  Lock,
  AlertTriangle,
} from "lucide-react";
import {
  buildEditedExpenseNotes,
  evaluateExpenseEdit,
  hydrateExpenseForEdit,
  type ExpenseEditSnapshot,
} from "@/lib/documentEditHelpers";
import { cn } from "@/lib/utils";

interface ExpenseFormModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess?: () => void;
  editingExpense?: any | null;
}

const DEFAULT_CATEGORIES = [
  "Rent",
  "Salary",
  "Electricity",
  "Phone & Internet",
  "Tea & Entertainment",
  "Petrol & Conveyance",
  "Office Stationery",
  "Software & Maintenance",
  "Other",
];

export const ExpenseFormModal: React.FC<ExpenseFormModalProps> = ({
  open,
  onOpenChange,
  onSuccess,
  editingExpense,
}) => {
  const queryClient = useQueryClient();
  const { data: currentAgencyId } = useCurrentAgencyId();
  const { expenses = [] } = useExpenses();
  const { accounts = [] } = useAccounts();

  const formRef = useRef<HTMLFormElement>(null);
  const catFormRef = useRef<HTMLDivElement>(null);
  const isEditMode = Boolean(editingExpense?.id);

  // Top toggle: Normal vs Recurring
  const [expenseMode, setExpenseMode] = useState<"normal" | "recurring">("normal");

  // Form Fields
  const [expenseDate, setExpenseDate] = useState<string>(
    () => getTodayDateString()
  );
  const [category, setCategory] = useState<string>("Rent");
  const [customCategories, setCustomCategories] = useState<string[]>([]);
  const [amount, setAmount] = useState<string>("");
  const [paymentMode, setPaymentMode] = useState<"cash" | "bank">("cash");
  const [selectedBank, setSelectedBank] = useState<string>("");
  const [referenceNo, setReferenceNo] = useState<string>("");
  const [notes, setNotes] = useState<string>("");
  const [editReason, setEditReason] = useState<string>("");
  const [initialEditSnapshot, setInitialEditSnapshot] = useState<ExpenseEditSnapshot | null>(null);

  // Recurring-specific fields
  const [frequency, setFrequency] = useState<"Daily" | "Weekly" | "Monthly" | "Yearly">("Monthly");
  const [startDate, setStartDate] = useState<string>(
    () => getTodayDateString()
  );

  // Dialogs
  const [isAddCategoryOpen, setIsAddCategoryOpen] = useState(false);
  const [newCatInput, setNewCatInput] = useState("");
  const [autoExpenseNo, setAutoExpenseNo] = useState<string>("Auto-assigned");
  const [isManualExpenseNo, setIsManualExpenseNo] = useState<boolean>(false);
  const [manualExpenseNo, setManualExpenseNo] = useState<string>("");
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const isSubmittingRef = useRef<boolean>(false);
  const requestIdRef = useRef<string>(createRequestId());

  // Fetch / preview auto expense number (DB assigns real number atomically on save)
  const fetchNextExpenseNumber = async () => {
    try {
      const { data, error } = await supabase.rpc("preview_next_number", {
        p_counter_type: "expense",
      });
      if (!error && data) {
        setAutoExpenseNo(String(data));
        return;
      }
    } catch { }
    setAutoExpenseNo("Auto-assigned");
  };

  useEffect(() => {
    if (!open) {
      setEditReason("");
      setInitialEditSnapshot(null);
      return;
    }

    requestIdRef.current = createRequestId();

    if (editingExpense?.id) {
      const hydrated = hydrateExpenseForEdit(editingExpense, accounts);
      setExpenseDate(hydrated.expenseDate);
      if (
        hydrated.category &&
        !DEFAULT_CATEGORIES.includes(hydrated.category)
      ) {
        setCustomCategories((prev) =>
          prev.includes(hydrated.category) ? prev : [...prev, hydrated.category]
        );
      }
      setCategory(hydrated.category);
      setAmount(hydrated.amount);
      setPaymentMode(hydrated.paymentMode);
      setSelectedBank(hydrated.selectedBank);
      setReferenceNo(hydrated.billRef);
      setNotes(hydrated.notes);
      setExpenseMode(hydrated.expenseMode);
      setFrequency(hydrated.frequency);
      setStartDate(hydrated.expenseDate);
      setInitialEditSnapshot(hydrated.initialSnapshot);
      setEditReason("");
      setIsManualExpenseNo(false);
      setManualExpenseNo("");
      return;
    }

    setExpenseDate(getTodayDateString());
    setExpenseMode("normal");
    setCategory("Rent");
    setAmount("");
    setPaymentMode("cash");
    setSelectedBank("");
    setReferenceNo("");
    setNotes("");
    setFrequency("Monthly");
    setStartDate(getTodayDateString());
    setInitialEditSnapshot(null);
    setEditReason("");
    setIsManualExpenseNo(false);
    setManualExpenseNo("");
    fetchNextExpenseNumber();
  }, [open, editingExpense, accounts]);

  const allCategories = useMemo(() => {
    return Array.from(new Set([...DEFAULT_CATEGORIES, ...customCategories]));
  }, [customCategories]);

  // Latest 5 records for the compact sheet below form
  const recentFiveExpenses = useMemo(() => {
    return [...expenses]
      .sort((a: any, b: any) => {
        const dateA = new Date(a.expense_date || a.created_at || 0).getTime();
        const dateB = new Date(b.expense_date || b.created_at || 0).getTime();
        return dateB - dateA;
      })
      .slice(0, 5);
  }, [expenses]);

  const handleAddCategory = () => {
    const trimmed = newCatInput.trim();
    if (!trimmed) {
      toast.error("Please enter a category name");
      return;
    }
    setCustomCategories((prev) => [...prev, trimmed]);
    setCategory(trimmed);
    setNewCatInput("");
    setIsAddCategoryOpen(false);
    toast.success(`Category "${trimmed}" added`);
  };

  const numericAmount = Number.isFinite(Number.parseFloat(amount))
    ? Number.parseFloat(amount)
    : 0;

  const expenseLedgerChanged = Boolean(
    isEditMode &&
      initialEditSnapshot &&
      (numericAmount !== initialEditSnapshot.amount ||
        paymentMode !== initialEditSnapshot.paymentMode ||
        (paymentMode === "bank" &&
          selectedBank.trim() !== initialEditSnapshot.selectedBank) ||
        expenseDate !== initialEditSnapshot.expenseDate)
  );

  const handleSave = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (isSubmittingRef.current || isSubmitting) return;

    if (typeof navigator !== "undefined" && !navigator.onLine) {
      toast.error("Network connection issue. You are offline, not saved.");
      return;
    }

    if (isEditMode && editingExpense && initialEditSnapshot) {
      const isRecurring = expenseMode === "recurring";
      const evaluation = evaluateExpenseEdit(
        initialEditSnapshot,
        {
          expenseDate,
          category,
          amount: numericAmount,
          paymentMode,
          selectedBank,
          billRef: referenceNo,
          notes,
          isRecurring,
          frequency,
        },
        editReason
      );

      if (evaluation.noChanges) {
        toast.info("No changes were made.");
        onOpenChange(false);
        return;
      }

      if (!evaluation.ok) {
        toast.error(evaluation.error || "Please review your changes.");
        return;
      }

      const changed = new Set(evaluation.changedFields);
      const resolvedAccountId = resolveAccountIdForPayment(
        accounts,
        paymentMode,
        selectedBank
      );
      const rebuiltNotes = buildEditedExpenseNotes({
        isRecurring,
        frequency,
        paymentMode,
        selectedBank,
        billRef: referenceNo,
        notes,
      });

      await runUiAtomicSave({
        requestIdRef,
        isLockedRef: isSubmittingRef,
        setIsSubmitting,
        contextLabel: "ExpenseFormModal.handleEditSave",
        fallbackErrorMessage: "Failed to update expense. Please try again.",
        execute: async (requestId) => {
          const { data: rpcData, error: rpcErr } = await (supabase as any).rpc(
            "edit_expense_atomic",
            {
              p_expense_id: editingExpense.id,
              p_reason: editReason.trim(),
              p_expense_date: changed.has("expense_date") ? expenseDate : null,
              p_category: changed.has("expense_type") ? category.trim() : null,
              p_amount: changed.has("amount") ? numericAmount : null,
              p_payment_mode: changed.has("payment_mode") ? paymentMode : null,
              p_account_id:
                changed.has("payment_mode") || changed.has("bank_name")
                  ? resolvedAccountId
                  : null,
              p_bank_name:
                changed.has("bank_name") || changed.has("payment_mode")
                  ? paymentMode === "cash"
                    ? ""
                    : selectedBank.trim()
                  : null,
              p_notes:
                changed.has("notes") ||
                changed.has("is_recurring") ||
                changed.has("recurring_frequency") ||
                changed.has("bank_name") ||
                changed.has("payment_mode")
                  ? rebuiltNotes || ""
                  : null,
              p_is_recurring: changed.has("is_recurring") ? isRecurring : null,
              p_recurring_frequency:
                changed.has("is_recurring") || changed.has("recurring_frequency")
                  ? isRecurring
                    ? frequency.toLowerCase()
                    : null
                  : null,
              p_request_id: requestId,
            }
          );

          if (rpcErr) {
            const msg = String(rpcErr.message || "");
            const code = String((rpcErr as any).code || "");
            const isMissingRpc =
              code === "42883" ||
              code === "PGRST202" ||
              msg.toLowerCase().includes("edit_expense_atomic");
            if (isMissingRpc) {
              if (evaluation.affectsLedger) {
                throw new Error(
                  "Editing expense amount, date, or payment account requires applying the pending edit_expense_atomic database migration first."
                );
              }
              const { error: updErr } = await supabase
                .from("expenses")
                .update({
                  expense_type: category.trim(),
                  notes: rebuiltNotes,
                  is_recurring: isRecurring,
                  recurring_frequency: isRecurring ? frequency.toLowerCase() : null,
                })
                .eq("id", editingExpense.id)
                .eq("agency_id", currentAgencyId!);
              if (updErr) throw updErr;
              return { success: true, affected_ledger: false };
            }
            throw rpcErr;
          }

          if (rpcData && rpcData.success === false) {
            throw new Error(rpcData.error || "Failed to update expense");
          }
          return rpcData;
        },
        onSuccess: (rpcData) => {
          const displayNo =
            rpcData?.reference_no ||
            editingExpense.reference_number ||
            editingExpense.reference_no ||
            `EXP-${String(editingExpense.id).slice(0, 6).toUpperCase()}`;
          onOpenChange(false);
          toast.success(
            rpcData?.affected_ledger
              ? `Expense ${displayNo} updated & ledger corrected`
              : `Expense ${displayNo} updated`
          );

          runBackgroundTask("expense-post-edit", () => {
            refreshAffectedFinancialQueries(queryClient, "expense", currentAgencyId);
            if (onSuccess) onSuccess();
          });
        },
      });
      return;
    }

    if (!category.trim()) {
      toast.error("Please select or enter an expense category");
      return;
    }

    const rawAmount = Number.parseFloat(amount);
    const numAmount = Number.isFinite(rawAmount) ? rawAmount : 0;
    if (numAmount <= 0) {
      toast.error("Expense amount must be greater than zero");
      return;
    }

    if (paymentMode === "bank" && !selectedBank) {
      toast.error("Please select a bank account");
      return;
    }

    if (isManualExpenseNo) {
      const customNo = manualExpenseNo.trim();
      if (!customNo) {
        toast.error("Please enter a custom expense number or switch back to Auto");
        return;
      }
    }

    const externalBillNote =
      !isManualExpenseNo && referenceNo.trim()
        ? `Bill/Ref: ${referenceNo.trim()}`
        : null;
    const isRecurring = expenseMode === "recurring";
    const resolvedAccountId = resolveAccountIdForPayment(accounts, paymentMode, selectedBank);
    const combinedNotes = [
      isRecurring ? `[Recurring ${frequency}]` : null,
      !isRecurring && paymentMode === "bank" && selectedBank ? `Bank: ${selectedBank}` : null,
      externalBillNote,
      notes.trim() || null,
    ]
      .filter(Boolean)
      .join(" — ") || null;

    const legacyRpcParams = {
      p_amount: numAmount,
      p_account_id: resolvedAccountId,
      p_category: category,
      p_date: isRecurring ? startDate || expenseDate : expenseDate,
      p_method: paymentMode,
      p_reference_no: isManualExpenseNo ? manualExpenseNo.trim() : null,
      p_notes: combinedNotes,
      p_bank_name: paymentMode === "bank" ? selectedBank || null : null,
      p_is_manual: isManualExpenseNo,
    };

    await runUiAtomicSave({
      requestIdRef,
      isLockedRef: isSubmittingRef,
      setIsSubmitting,
      contextLabel: "ExpenseFormModal.handleSave",
      fallbackErrorMessage: "Failed to record expense. Please try again.",
      execute: async (requestId) => {
        if (isRecurring) {
          const data = await rpcWithPreSqlFallback(
            supabase as any,
            "record_expense",
            {
              ...legacyRpcParams,
              p_request_id: requestId,
              p_is_recurring: true,
              p_recurring_frequency: frequency.toLowerCase(),
              p_recurring_parent_id: null,
            },
            {
              legacyParams: legacyRpcParams,
              isAutoMode: !isManualExpenseNo,
            }
          );
          if (data && data.success === false) {
            throw new Error(data.error || "Failed to save expense");
          }
          return data;
        }

        const data = await rpcWithPreSqlFallback(
          supabase as any,
          "record_expense",
          { ...legacyRpcParams, p_request_id: requestId },
          { legacyParams: legacyRpcParams, isAutoMode: !isManualExpenseNo }
        );
        if (data && data.success === false) {
          throw new Error(data.error || "Failed to save expense");
        }
        return data;
      },
      onSuccess: (rpcData) => {
        const assignedNo =
          rpcData?.reference_no ||
          rpcData?.reference_number ||
          (isManualExpenseNo ? manualExpenseNo.trim() : "");

        // Close modal IMMEDIATELY on successful save
        onOpenChange(false);
        if (isRecurring) {
          toast.success(`Recurring expense (${frequency}) saved`);
        } else {
          toast.success(`Expense ${assignedNo} saved`.replace(/\s+/g, " "));
        }

        // Reset inputs & refresh affected caches in background
        setAmount("");
        setReferenceNo("");
        setNotes("");
        setIsManualExpenseNo(false);
        setManualExpenseNo("");

        runBackgroundTask("expense-post-save", () => {
          refreshAffectedFinancialQueries(queryClient, "expense", currentAgencyId);
          fetchNextExpenseNumber();
          if (onSuccess) onSuccess();
        });
      },
    });
  };

  const isDirty = useMemo(() => {
    if (isEditMode && initialEditSnapshot) {
      const ev = evaluateExpenseEdit(
        initialEditSnapshot,
        {
          expenseDate,
          category,
          amount: numericAmount,
          paymentMode,
          selectedBank,
          billRef: referenceNo,
          notes,
          isRecurring: expenseMode === "recurring",
          frequency,
        },
        editReason
      );
      return Boolean(editReason.trim() || !ev.noChanges);
    }
    return Boolean(
      (parseFloat(amount) || 0) > 0 ||
      referenceNo.trim() ||
      notes.trim()
    );
  }, [
    isEditMode,
    initialEditSnapshot,
    expenseDate,
    category,
    numericAmount,
    paymentMode,
    selectedBank,
    referenceNo,
    notes,
    expenseMode,
    frequency,
    editReason,
    amount,
  ]);

  useFormKeyboardNav({
    containerRef: formRef,
    enabled: open && !isAddCategoryOpen,
    isDirty,
    onSave: () => handleSave(),
    onCancel: () => onOpenChange(false),
  });

  useFormKeyboardNav({
    containerRef: catFormRef,
    enabled: isAddCategoryOpen,
    isDirty: Boolean(newCatInput.trim()),
    onSave: handleAddCategory,
    onCancel: () => setIsAddCategoryOpen(false),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[96vw] max-w-5xl max-h-[92vh] flex flex-col overflow-hidden p-0 gap-0 bg-background border rounded-xl shadow-2xl">
        {/* HEADER: Left Title | CENTER Segmented Toggle | Right Auto/Manual Expense No badge */}
        <div className="px-4 sm:px-5 pr-10 py-2.5 border-b flex flex-wrap items-center justify-between gap-2 shrink-0 bg-white dark:bg-slate-900">
          {/* Left Title */}
          <div className="flex items-center gap-2">
            <Receipt className="w-4 h-4 text-amber-600 shrink-0" />
            <DialogTitle className="text-base font-bold text-slate-900 dark:text-slate-100">
              {isEditMode ? "Edit Operating Expense" : "Record Daily Operating Expense"}
            </DialogTitle>
          </div>

          {/* CENTER: Normal Expense | Recurring Expense switch */}
          <div className="flex items-center bg-slate-100 dark:bg-slate-800 p-0.5 rounded-lg border border-slate-200 dark:border-slate-700">
            <button
              type="button"
              onClick={() => setExpenseMode("normal")}
              className={cn(
                "flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-semibold transition-all cursor-pointer",
                expenseMode === "normal"
                  ? "bg-white dark:bg-slate-900 text-amber-700 dark:text-amber-400 shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <Receipt className="w-3.5 h-3.5" />
              Normal Expense
            </button>
            <button
              type="button"
              onClick={() => setExpenseMode("recurring")}
              className={cn(
                "flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-semibold transition-all cursor-pointer",
                expenseMode === "recurring"
                  ? "bg-white dark:bg-slate-900 text-teal-700 dark:text-teal-400 shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <Repeat className="w-3.5 h-3.5" />
              Recurring Expense
            </button>
          </div>

          {/* Right: auto-generated / optional manual Expense No badge (or locked in edit mode) */}
          {isEditMode && editingExpense ? (
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-100 dark:bg-slate-800 border text-xs font-mono font-bold text-amber-600 dark:text-amber-400">
              <Lock className="w-3 h-3 text-amber-600 shrink-0" />
              <span>
                Expense #:{" "}
                {editingExpense.reference_number ||
                  editingExpense.reference_no ||
                  `EXP-${String(editingExpense.id).slice(0, 6).toUpperCase()}`}
              </span>
            </div>
          ) : (
            <DocumentNumberControl
              label="Expense #:"
              docType="expense"
              previewNumber={autoExpenseNo}
              isManual={isManualExpenseNo}
              manualValue={manualExpenseNo}
              onManualModeChange={setIsManualExpenseNo}
              onManualValueChange={setManualExpenseNo}
              accentClassName="text-amber-600 dark:text-amber-400"
            />
          )}
        </div>

        {/* ONE COMPACT FORM: Scroll-safe on smaller viewports */}
        <form ref={formRef} onSubmit={handleSave} className="flex-1 min-h-0 flex flex-col justify-between overflow-hidden">
          <div className="flex-1 min-h-0 overflow-y-auto px-4 md:px-5 py-3 space-y-2.5">
            {/* LINE 1: Expense Date | Category * | Amount (PKR) * | Paid From | (Bank if Bank Account) | Bill / Receipt / Ref No */}
            <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-12 gap-2 items-start">
              {/* Expense Date: Standardized Locked System Date */}
              <div className="lg:col-span-2">
                <LockedDateField
                  label="Expense Date"
                  value={expenseDate}
                  onChange={setExpenseDate}
                  required
                />
              </div>

              {/* Category * with + Quick Add Category link */}
              <div className={paymentMode === "bank" ? "lg:col-span-2 space-y-1" : "lg:col-span-3 space-y-1"}>
                <div className="flex items-center justify-between">
                  <Label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                    Category <span className="text-red-500">*</span>
                  </Label>
                  <button
                    type="button"
                    data-quick-add-btn="true"
                    onClick={() => setIsAddCategoryOpen(true)}
                    className="text-[10px] font-semibold text-teal-600 hover:text-teal-700 flex items-center gap-0.5 cursor-pointer rounded px-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500"
                  >
                    <Plus className="w-2.5 h-2.5" /> Quick Add
                  </button>
                </div>
                <Select value={category} onValueChange={setCategory}>
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="max-h-56">
                    {allCategories.map((cat) => (
                      <SelectItem key={cat} value={cat}>
                        {cat}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* Amount (PKR) * */}
              <div className={paymentMode === "bank" ? "lg:col-span-2 space-y-1" : "lg:col-span-2 space-y-1"}>
                <Label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                  Amount (PKR) <span className="text-red-500">*</span>
                </Label>
                <Input
                  type="number"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="0"
                  className="h-8 text-xs font-mono font-bold text-right"
                  required
                  data-required-positive="true"
                  data-required-message="Expense amount must be greater than zero"
                />
              </div>

              {/* Paid From: dropdown (Cash in Hand / Bank Account) */}
              <div className={paymentMode === "bank" ? "lg:col-span-2 space-y-1" : "lg:col-span-2 space-y-1"}>
                <Label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                  Paid From <span className="text-red-500">*</span>
                </Label>
                <Select value={paymentMode} onValueChange={(val: any) => setPaymentMode(val)}>
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="cash">Cash in Hand</SelectItem>
                    <SelectItem value="bank">Bank Account</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {/* Bank dropdown when Paid From = Bank Account (strictly agency banks) */}
              {paymentMode === "bank" && (
                <div className="lg:col-span-2">
                  <AgencyBankSelect
                    value={selectedBank}
                    onChange={setSelectedBank}
                    label="Bank Account"
                    required={true}
                  />
                </div>
              )}

              {/* Bill / Receipt / Ref No */}
              <div className={paymentMode === "bank" ? "lg:col-span-2 space-y-1" : "lg:col-span-3 space-y-1"}>
                <Label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                  Bill / Receipt / Ref No
                </Label>
                <Input
                  value={referenceNo}
                  onChange={(e) => setReferenceNo(e.target.value)}
                  placeholder="e.g. REC-1024"
                  className="h-8 text-xs font-mono"
                />
              </div>
            </div>

            {/* If Recurring Expense: extra compact inline row with frequency and start date */}
            {expenseMode === "recurring" && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 items-end pt-1">
                <div>
                  <Label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                    Frequency
                  </Label>
                  <Select value={frequency} onValueChange={(val: any) => setFrequency(val)}>
                    <SelectTrigger className="h-8 text-xs mt-0.5">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Daily">Daily</SelectItem>
                      <SelectItem value="Weekly">Weekly</SelectItem>
                      <SelectItem value="Monthly">Monthly</SelectItem>
                      <SelectItem value="Yearly">Yearly</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div>
                  <Label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                    Start Date
                  </Label>
                  <Input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="h-8 text-xs mt-0.5"
                  />
                </div>
              </div>
            )}

            {/* LINE 2: Particulars & Notes as one single-line input that grows only if user types more */}
            <div className="space-y-1 pt-1">
              <Label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                Particulars & Notes
              </Label>
              <Textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Office electricity bill, refreshments, printer maintenance, travel conveyance..."
                className="w-full min-h-[32px] h-8 max-h-[80px] text-xs resize-y py-1.5 leading-snug"
              />
            </div>

            {isEditMode && (
              <div className="space-y-2 pt-2 border-t">
                {expenseLedgerChanged && (
                  <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-800 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-300">
                    <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                    <span>
                      Changing amount, payment account, or date will post a forward-only reversal and corrected entry in the Cash/Bank ledger.
                    </span>
                  </div>
                )}
                <div className="space-y-1">
                  <Label htmlFor="expense-edit-reason" className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                    Edit Reason <span className="text-red-500">*</span>
                  </Label>
                  <Input
                    id="expense-edit-reason"
                    name="editReason"
                    value={editReason}
                    onChange={(e) => setEditReason(e.target.value)}
                    placeholder="Why is this expense being edited? (Required for audit trail)"
                    className="h-8 text-xs"
                    required
                  />
                </div>
              </div>
            )}

            {/* COMPACT SHEET BELOW FORM: Recent Recorded Expenses (5 records, read-only) */}
            <div className="pt-2 border-t space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-1">
                <div className="flex items-center gap-1.5">
                  <CalendarDays className="w-3.5 h-3.5 text-slate-500" />
                  <span className="text-[11px] font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wider">
                    Recent Recorded Expenses
                  </span>
                  <Badge variant="secondary" className="text-[9px] h-4 px-1.5">
                    {recentFiveExpenses.length} entries
                  </Badge>
                </div>
                <span className="text-[10px] text-muted-foreground">
                  Newly saved entries appear here immediately
                </span>
              </div>

              <div className="md:hidden space-y-2 max-h-[200px] overflow-y-auto">
                {recentFiveExpenses.length === 0 ? (
                  <div className="p-3 text-center text-muted-foreground text-xs rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                    No records yet. Save an entry above to see it here.
                  </div>
                ) : (
                  recentFiveExpenses.map((item: any, idx: number) => {
                    const isRec = item.is_recurring === true && !item.recurring_parent_id;
                    const amt = parseFloat(item.amount) || 0;
                    const expNo =
                      item.reference_number ||
                      item.reference_no ||
                      (item.id ? `EXP-${item.id.slice(0, 6).toUpperCase()}` : "EXP-1001");
                    const refVal = item.reference_number || item.reference_no || "—";
                    const paidFrom =
                      item.payment_mode === "bank"
                        ? item.bank_name
                          ? `Bank (${item.bank_name})`
                          : "Bank Account"
                        : "Cash in Hand";

                    return (
                      <div key={item.id || idx} className="p-2.5 rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-1.5 text-xs select-text">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-mono font-bold text-slate-800 dark:text-slate-200">
                              <CopyValue value={expNo} label="expense number" />
                            </div>
                            <div className="text-[11px] font-medium text-slate-700 dark:text-slate-300 truncate">
                              <CopyValue value={item.expense_type || item.category || "General"} label="category" />
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <div className="font-mono font-bold text-red-600 dark:text-red-400">
                              <CopyValue value={amt} isAmount={true} displayValue={`PKR ${amt.toLocaleString()}`} label="amount" />
                            </div>
                            <div className="mt-0.5">
                              {isRec ? (
                                <Badge className="text-[9px] h-4 px-1.5 bg-teal-100 dark:bg-teal-900 text-teal-800 dark:text-teal-200 border-0">
                                  Recurring
                                </Badge>
                              ) : (
                                <Badge variant="secondary" className="text-[9px] h-4 px-1.5">
                                  Normal
                                </Badge>
                              )}
                            </div>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] text-slate-500 border-t border-slate-100 dark:border-slate-800 pt-1">
                          <span className="font-mono">{item.expense_date || (item.created_at ? item.created_at.slice(0, 10) : "—")}</span>
                          <span className="truncate">{paidFrom}</span>
                          {refVal !== "—" && <span className="font-mono">Ref: <CopyValue value={refVal} label="reference" /></span>}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              <div className="hidden md:block rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 max-h-[140px] overflow-y-auto">
                <table className="w-full text-xs text-left">
                  <thead className="sticky top-0 bg-slate-100/90 dark:bg-slate-800/90 text-slate-600 dark:text-slate-400 font-semibold border-b text-[11px]">
                    <tr>
                      <th className="py-1.5 px-2.5">Date</th>
                      <th className="py-1.5 px-2.5">Expense No</th>
                      <th className="py-1.5 px-2.5">Category</th>
                      <th className="py-1.5 px-2.5">Type</th>
                      <th className="py-1.5 px-2.5">Paid From</th>
                      <th className="py-1.5 px-2.5">Ref</th>
                      <th className="py-1.5 px-2.5 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-[11px]">
                    {recentFiveExpenses.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-3 text-center text-muted-foreground text-xs">
                          No records yet. Save an entry above to see it here.
                        </td>
                      </tr>
                    ) : (
                      recentFiveExpenses.map((item: any, idx: number) => {
                        const isRec = item.is_recurring === true && !item.recurring_parent_id;
                        const amt = parseFloat(item.amount) || 0;
                        const expNo =
                          item.reference_number ||
                          item.reference_no ||
                          (item.id ? `EXP-${item.id.slice(0, 6).toUpperCase()}` : "EXP-1001");
                        const refVal = item.reference_number || item.reference_no || "—";
                        const paidFrom =
                          item.payment_mode === "bank"
                            ? item.bank_name
                              ? `Bank (${item.bank_name})`
                              : "Bank Account"
                            : "Cash in Hand";

                        return (
                          <tr key={item.id || idx} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40 select-text">
                            <td className="py-1.5 px-2.5 font-mono text-slate-600 dark:text-slate-300">
                              {item.expense_date || (item.created_at ? item.created_at.slice(0, 10) : "—")}
                            </td>
                            <td className="py-1.5 px-2.5 font-mono font-bold text-slate-800 dark:text-slate-200">
                              <CopyValue value={expNo} label="expense number" />
                            </td>
                            <td className="py-1.5 px-2.5 font-medium text-slate-800 dark:text-slate-100">
                              <CopyValue value={item.expense_type || item.category || "General"} label="category" />
                            </td>
                            <td className="py-1.5 px-2.5">
                              {isRec ? (
                                <Badge className="text-[9px] h-4 px-1.5 bg-teal-100 dark:bg-teal-900 text-teal-800 dark:text-teal-200 border-0">
                                  Recurring
                                </Badge>
                              ) : (
                                <Badge variant="secondary" className="text-[9px] h-4 px-1.5">
                                  Normal
                                </Badge>
                              )}
                            </td>
                            <td className="py-1.5 px-2.5 text-slate-600 dark:text-slate-400 truncate max-w-[120px]">
                              {paidFrom}
                            </td>
                            <td className="py-1.5 px-2.5 font-mono text-slate-500">
                              {refVal !== "—" ? <CopyValue value={refVal} label="reference" /> : "—"}
                            </td>
                            <td className="py-1.5 px-2.5 font-mono font-bold text-right text-red-600 dark:text-red-400">
                              <CopyValue value={amt} isAmount={true} displayValue={`PKR ${amt.toLocaleString()}`} label="amount" />
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* FOOTER: Only Cancel and Save Expense */}
          <div className="px-4 md:px-5 py-2.5 border-t bg-gray-50 dark:bg-slate-900/60 flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5 shrink-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onOpenChange(false)}
              className="h-8 text-xs cursor-pointer w-full sm:w-auto"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              data-save-button="true"
              disabled={isSubmitting}
              className="h-8 text-xs bg-[#0B192C] hover:bg-[#1E3E62] text-white cursor-pointer w-full sm:w-auto min-w-[110px]"
            >
              {isSubmitting
                ? "Saving..."
                : isEditMode
                  ? "Save Changes"
                  : "Save Expense"}
            </Button>
          </div>
        </form>

        {/* Quick Add Category Inline Dialog */}
        <Dialog open={isAddCategoryOpen} onOpenChange={setIsAddCategoryOpen}>
          <DialogContent className="sm:max-w-md p-4">
            <div ref={catFormRef} className="space-y-3">
              <DialogTitle className="text-sm font-bold">Add New Expense Category</DialogTitle>
              <div className="space-y-1">
                <Label className="text-xs">Category Name</Label>
                <Input
                  value={newCatInput}
                  onChange={(e) => setNewCatInput(e.target.value)}
                  placeholder="e.g. Courier & Delivery, Renovation, Marketing"
                  className="h-8 text-xs"
                  required
                  data-required-message="Please enter a category name"
                />
              </div>
              <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setIsAddCategoryOpen(false)}
                  className="h-7 text-xs w-full sm:w-auto"
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  size="sm"
                  data-save-button="true"
                  onClick={handleAddCategory}
                  className="h-7 text-xs bg-[#0B192C] hover:bg-[#1E3E62] text-white w-full sm:w-auto"
                >
                  Add Category
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      </DialogContent>
    </Dialog>
  );
};
