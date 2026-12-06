import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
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

function stripWidthStretchClasses(classes?: string): string {
  if (!classes) return "";
  return classes
    .split(/\s+/)
    .filter((token) => token && token !== "w-full" && token !== "flex-1" && token !== "block")
    .join(" ");
}

export function DateRangeFilter({
  value: controlledValue,
  onChange,
  defaultValue = FALLBACK_DEFAULT,
  className,
  triggerClassName,
}: DateRangeFilterProps) {
  const [internalValue, setInternalValue] = useState<DateRangeFilterValue>(defaultValue);
  const isControlled = controlledValue !== undefined;
  const activeValue = isControlled ? controlledValue : internalValue;

  const [open, setOpen] = useState(false);
  const [showCustom, setShowCustom] = useState(false);
  const [tempFrom, setTempFrom] = useState<string>(activeValue.customFrom || "");
  const [tempTo, setTempTo] = useState<string>(activeValue.customTo || "");
  const [horizontalMode, setHorizontalMode] = useState<"right" | "left" | "clamped">("right");
  const [clampedLeftOffset, setClampedLeftOffset] = useState<number>(0);

  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const fromInputRef = useRef<HTMLInputElement>(null);
  const toInputRef = useRef<HTMLInputElement>(null);
  const baseId = useId();

  useEffect(() => {
    if (!open) {
      setShowCustom(false);
      return;
    }
    const today = getKarachiYmd();
    setTempFrom(activeValue.customFrom || today);
    setTempTo(activeValue.customTo || activeValue.customFrom || today);
  }, [open, activeValue.customFrom, activeValue.customTo]);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node | null;
      if (containerRef.current && target && !containerRef.current.contains(target)) {
        setOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
        buttonRef.current?.focus();
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("touchstart", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("touchstart", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;

    const updateHorizontalPosition = () => {
      if (!buttonRef.current || typeof window === "undefined") return;
      const rect = buttonRef.current.getBoundingClientRect();
      const targetWidth = showCustom ? 240 : 176;
      const panelWidth = Math.min(targetWidth, Math.max(120, window.innerWidth - 16));
      const margin = 8;

      if (rect.right - panelWidth >= margin) {
        setHorizontalMode("right");
        setClampedLeftOffset(0);
      } else if (rect.left + panelWidth <= window.innerWidth - margin) {
        setHorizontalMode("left");
        setClampedLeftOffset(0);
      } else {
        const clampedLeft = Math.max(margin, window.innerWidth - margin - panelWidth);
        setHorizontalMode("clamped");
        setClampedLeftOffset(clampedLeft - rect.left);
      }
    };

    updateHorizontalPosition();
    window.addEventListener("resize", updateHorizontalPosition);
    return () => window.removeEventListener("resize", updateHorizontalPosition);
  }, [open, showCustom]);

  const activeLabel = useMemo(
    () => formatDateRangeLabel(activeValue || defaultValue || FALLBACK_DEFAULT),
    [activeValue, defaultValue]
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
    const rawFrom = fromInputRef.current?.value || tempFrom;
    const rawTo = toInputRef.current?.value || tempTo || rawFrom;
    if (!rawFrom) return;
    if (rawFrom !== tempFrom) setTempFrom(rawFrom);
    if (rawTo !== tempTo) setTempTo(rawTo);
    if (rawFrom > rawTo) return;
    handleUpdate({
      preset: "custom",
      customFrom: rawFrom,
      customTo: rawTo,
    });
    setShowCustom(false);
    setOpen(false);
  };

  return (
    <div ref={containerRef} className="relative inline-block shrink-0">
      <button
        ref={buttonRef}
        type="button"
        data-compact-btn=""
        aria-expanded={open}
        aria-haspopup="listbox"
        onClick={() => setOpen((prev) => !prev)}
        className={cn(
          "inline-flex items-center justify-between gap-2 min-w-[155px] h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white text-sm font-medium whitespace-nowrap transition-colors cursor-pointer shadow-xs",
          stripWidthStretchClasses(triggerClassName),
          stripWidthStretchClasses(className)
        )}
      >
        <span className="inline-flex items-center gap-1.5 min-w-0">
          <Calendar className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />
          <span className="text-slate-800 dark:text-slate-100 whitespace-nowrap">
            {activeLabel}
          </span>
        </span>
        <ChevronDown
          className={cn(
            "w-4 h-4 text-slate-400 dark:text-slate-500 shrink-0 transition-transform duration-150",
            open && "rotate-180"
          )}
        />
      </button>

      {open && (
        <div
          style={
            horizontalMode === "clamped"
              ? { left: clampedLeftOffset, right: "auto" }
              : undefined
          }
          className={cn(
            "absolute top-full mt-1 z-50 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 shadow-lg",
            horizontalMode === "left" ? "left-0" : horizontalMode === "right" ? "right-0" : "",
            showCustom
              ? "w-60 max-w-[calc(100vw-1rem)] p-2.5"
              : "w-44 max-w-[calc(100vw-1rem)] p-1"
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
                    data-compact-btn=""
                    aria-selected={isSelected}
                    onClick={() => handleSelectPreset(p.key)}
                    className={cn(
                      "w-full h-9 px-2.5 rounded-md flex items-center justify-between gap-2 text-left text-sm whitespace-nowrap transition-colors cursor-pointer",
                      isSelected
                        ? "bg-teal-50 text-teal-700 dark:bg-teal-950/70 dark:text-teal-300 font-medium"
                        : "text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                    )}
                  >
                    <span>{p.label}</span>
                    {isSelected && (
                      <Check className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />
                    )}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="space-y-2.5 text-xs">
              <button
                type="button"
                data-compact-btn=""
                onClick={() => setShowCustom(false)}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Custom Range</span>
              </button>

              <div className="space-y-2">
                <div>
                  <label
                    htmlFor={`${baseId}-from`}
                    className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1"
                  >
                    From
                  </label>
                  <Input
                    ref={fromInputRef}
                    id={`${baseId}-from`}
                    name="customFrom"
                    type="date"
                    value={tempFrom}
                    onChange={(e) => setTempFrom(e.currentTarget.value)}
                    onInput={(e) => setTempFrom(e.currentTarget.value)}
                    className="h-8 text-xs px-2 bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-700 dark:[color-scheme:dark]"
                  />
                </div>

                <div>
                  <label
                    htmlFor={`${baseId}-to`}
                    className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1"
                  >
                    To
                  </label>
                  <Input
                    ref={toInputRef}
                    id={`${baseId}-to`}
                    name="customTo"
                    type="date"
                    value={tempTo}
                    onChange={(e) => setTempTo(e.currentTarget.value)}
                    onInput={(e) => setTempTo(e.currentTarget.value)}
                    className="h-8 text-xs px-2 bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-700 dark:[color-scheme:dark]"
                  />
                </div>
              </div>

              {isRangeInvalid && (
                <p role="alert" className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                  From date must be before To date
                </p>
              )}

              <Button
                type="button"
                size="sm"
                data-compact-btn=""
                disabled={!tempFrom || !tempTo || isRangeInvalid}
                onClick={handleApplyCustom}
                className="w-full h-8 text-xs font-semibold bg-teal-600 hover:bg-teal-700 text-white"
              >
                Apply
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default DateRangeFilter;
