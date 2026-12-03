import React from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import {
  formatOpeningBalanceHelper,
  getOpeningBalanceDirectionMeta,
  OpeningBalanceDirection,
  PartyTypeValue,
  sanitizeOpeningBalanceAmountInput,
} from "@/lib/openingBalanceDirection";

interface OpeningBalanceFieldProps {
  partyType: PartyTypeValue;
  amount: string;
  direction: OpeningBalanceDirection;
  onAmountChange: (nextAmount: string) => void;
  onDirectionChange: (nextDirection: OpeningBalanceDirection) => void;
}

/**
 * Shared Opening Balance (PKR) + Balance Direction two-button toggle
 * used wherever a party is created or edited.
 */
export const OpeningBalanceField: React.FC<OpeningBalanceFieldProps> = ({
  partyType,
  amount,
  direction,
  onAmountChange,
  onDirectionChange,
}) => {
  const options = getOpeningBalanceDirectionMeta(partyType);
  const helper = formatOpeningBalanceHelper(amount, direction);

  return (
    <div className="space-y-1.5">
      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
        <div className="sm:col-span-4">
          <Label
            htmlFor="party-opening-balance"
            className="text-xs font-semibold text-slate-700 dark:text-slate-300"
          >
            Opening Balance (PKR)
          </Label>
          <Input
            id="party-opening-balance"
            type="text"
            inputMode="decimal"
            value={amount}
            onChange={(e) => onAmountChange(sanitizeOpeningBalanceAmountInput(e.target.value))}
            onBlur={() => {
              if (!amount || amount === ".") {
                onAmountChange("0");
              }
            }}
            placeholder="0"
            className="h-8 text-xs text-right tabular-nums font-mono mt-1"
          />
        </div>

        <div className="sm:col-span-8">
          <Label className="text-xs font-semibold text-slate-700 dark:text-slate-300 block">
            Balance Direction
          </Label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 mt-1">
            {options.map((opt) => {
              const isSelected = direction === opt.value;
              const activeClass =
                opt.value === "receivable"
                  ? "bg-emerald-600 text-white border-emerald-600 shadow-xs"
                  : "bg-rose-600 text-white border-rose-600 shadow-xs";

              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => onDirectionChange(opt.value)}
                  className={cn(
                    "text-[11px] font-semibold leading-tight px-2.5 py-1.5 min-h-[32px] border transition-colors text-left sm:text-center cursor-pointer",
                    isSelected
                      ? activeClass
                      : "bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-600 hover:bg-slate-50 dark:hover:bg-slate-700/70"
                  )}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <p
        className={cn(
          "text-xs font-semibold",
          helper.tone === "receivable" && "text-emerald-700 dark:text-emerald-400",
          helper.tone === "payable" && "text-rose-600 dark:text-rose-400",
          helper.tone === "neutral" && "text-slate-500 dark:text-slate-400"
        )}
      >
        {helper.text}
      </p>
    </div>
  );
};

