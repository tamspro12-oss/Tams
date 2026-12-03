import React, { useEffect, useMemo, useState } from "react";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import { ArrowLeft, Calendar, Check, ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { getKarachiYmd } from "@/lib/karachiTime";
import {
  DATE_RANGE_PRESETS,
  formatDateRangeLabel,
  getDateRangeForPreset,
  getDateRangeYmd,
  isDateWithinPreset,
  type DateRangeFilterValue,
  type DateRangePreset,
} from "@/lib/dateFilterUtils";

export type { DateRangePreset, DateRangeFilterValue };
export {
  DATE_RANGE_PRESETS,
  formatDateRangeLabel,
  getDateRangeForPreset,
  getDateRangeYmd,
  isDateWithinPreset,
};

export interface DateRangeFilterProps {
  value?: DateRangeFilterValue;
  onChange?: (val: DateRangeFilterValue) => void;
  defaultValue?: DateRangeFilterValue;
  className?: string;
  triggerClassName?: string;
  align?: "start" | "center" | "end";
  withinDialog?: boolean;
}

const FALLBACK_DEFAULT: DateRangeFilterValue = { preset: "this_month" };

export function DateRangeFilter({
  value: controlledValue,
  onChange,
  defaultValue = FALLBACK_DEFAULT,
  className,
  triggerClassName,
  align = "start",
  withinDialog = false,
}: DateRangeFilterProps) {
  const [internalValue, setInternalValue] = useState<DateRangeFilterValue>(defaultValue);
  const isControlled = controlledValue !== undefined;
  const activeValue = isControlled ? controlledValue : internalValue;

  const [open, setOpen] = useState(false);
  const [showCustom, setShowCustom] = useState(false);
  const [tempFrom, setTempFrom] = useState<string>(activeValue.customFrom || "");
  const [tempTo, setTempTo] = useState<string>(activeValue.customTo || "");

  useEffect(() => {
    if (!open) {
      setShowCustom(false);
      return;
    }
    const today = getKarachiYmd();
    setTempFrom(activeValue.customFrom || today);
    setTempTo(activeValue.customTo || activeValue.customFrom || today);
  }, [open, activeValue.customFrom, activeValue.customTo]);

  const activeLabel = useMemo(
    () => formatDateRangeLabel(activeValue),
    [activeValue]
  );

  const isRangeInvalid = Boolean(tempFrom && tempTo && tempFrom > tempTo);

  const handleUpdate = (nextVal: DateRangeFilterValue) => {
    if (!isControlled) {
      setInternalValue(nextVal);
    }
    onChange?.(nextVal);
  };

  const handleSelectPreset = (key: DateRangePreset) => {
    if (key === "custom") {
      const today = getKarachiYmd();
      setTempFrom(activeValue.customFrom || today);
      setTempTo(activeValue.customTo || activeValue.customFrom || today);
      setShowCustom(true);
      return;
    }
    handleUpdate({ preset: key });
    setShowCustom(false);
    setOpen(false);
  };

  const handleApplyCustom = () => {
    if (!tempFrom) return;
    const to = tempTo || tempFrom;
    if (tempFrom > to) return;
    handleUpdate({
      preset: "custom",
      customFrom: tempFrom,
      customTo: to,
    });
    setShowCustom(false);
    setOpen(false);
  };

  const contentNode = (
    <PopoverPrimitive.Content
      align={align}
      sideOffset={6}
      collisionPadding={8}
      className={cn(
        "z-[60] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 shadow-lg outline-none",
        "data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95",
        showCustom
          ? "w-[min(calc(100vw-1rem),240px)] p-2.5"
          : "w-[180px] max-w-[calc(100vw-1rem)] p-1.5"
      )}
    >
      {!showCustom ? (
        <div className="flex flex-col gap-0.5" role="listbox" aria-label="Date range options">
          {DATE_RANGE_PRESETS.map((p) => {
            const isSelected = activeValue.preset === p.key;
            return (
              <button
                key={p.key}
                type="button"
                role="option"
                aria-selected={isSelected}
                onClick={() => handleSelectPreset(p.key)}
                className={cn(
                  "w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md text-left text-xs transition-colors cursor-pointer",
                  isSelected
                    ? "bg-teal-50 text-teal-700 dark:bg-teal-950/70 dark:text-teal-300 font-semibold"
                    : "text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                )}
              >
                <span className="truncate">{p.label}</span>
                {isSelected && (
                  <Check className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
                )}
              </button>
            );
          })}
        </div>
      ) : (
        <div className="space-y-2.5 text-xs">
          <button
            type="button"
            onClick={() => setShowCustom(false)}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 cursor-pointer"
          >
            <ArrowLeft className="w-3 h-3" />
            <span>Custom Range</span>
          </button>

          <div className="space-y-2">
            <div>
              <label
                htmlFor="drf-from-date"
                className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1"
              >
                From
              </label>
              <Input
                id="drf-from-date"
                type="date"
                value={tempFrom}
                onChange={(e) => setTempFrom(e.target.value)}
                className="h-8 text-xs px-2 bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-700 dark:[color-scheme:dark]"
              />
            </div>

            <div>
              <label
                htmlFor="drf-to-date"
                className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1"
              >
                To
              </label>
              <Input
                id="drf-to-date"
                type="date"
                value={tempTo}
                onChange={(e) => setTempTo(e.target.value)}
                className="h-8 text-xs px-2 bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-700 dark:[color-scheme:dark]"
              />
            </div>
          </div>

          {isRangeInvalid && (
            <p className="text-[11px] text-rose-600 dark:text-rose-400">
              From date must be before To date
            </p>
          )}

          <Button
            type="button"
            size="sm"
            disabled={!tempFrom || !tempTo || isRangeInvalid}
            onClick={handleApplyCustom}
            className="w-full h-8 text-xs font-semibold bg-teal-600 hover:bg-teal-700 text-white"
          >
            Apply
          </Button>
        </div>
      )}
    </PopoverPrimitive.Content>
  );

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
      <PopoverPrimitive.Trigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-expanded={open}
          aria-haspopup="listbox"
          className={cn(
            "h-9 w-full sm:w-[165px] px-2.5 rounded-lg text-xs font-medium flex items-center justify-between gap-2 shrink-0 cursor-pointer",
            "bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800",
            triggerClassName,
            className
          )}
        >
          <span className="flex items-center gap-1.5 min-w-0">
            <Calendar className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
            <span className="truncate">{activeLabel}</span>
          </span>
          <ChevronDown
            className={cn(
              "w-3.5 h-3.5 text-slate-400 dark:text-slate-500 shrink-0 transition-transform duration-150",
              open && "rotate-180"
            )}
          />
        </Button>
      </PopoverPrimitive.Trigger>
      {withinDialog ? contentNode : <PopoverPrimitive.Portal>{contentNode}</PopoverPrimitive.Portal>}
    </PopoverPrimitive.Root>
  );
}

export default DateRangeFilter;

