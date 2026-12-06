import React, { useRef } from "react";
import { useFormKeyboardNav } from "@/hooks/useFormKeyboardNav";
import { Search, X, RotateCcw } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { DateRangeFilter, type DateRangePreset } from "@/components/DateRangeFilter";

export interface FilterState {
  dateRange: DateRangePreset;
  startDate?: string;
  endDate?: string;
  partyId?: string; // specific client/vendor ID or "all"
  entryType: "all" | "sale" | "refund" | "payment" | "expense";
  service: "all" | "Ticket" | "Umrah" | "Visa" | "Insurance" | "Hotel" | "Other";
  status: "all" | "unpaid" | "paid" | "partial";
  searchQuery: string;
}

export const defaultFilterState: FilterState = {
  dateRange: "this_month",
  partyId: "all",
  entryType: "all",
  service: "all",
  status: "all",
  searchQuery: "",
};

interface FilterBarProps {
  filters: FilterState;
  onChange: (filters: FilterState) => void;
  parties?: { id: string; name: string; type?: string }[];
  showPartyFilter?: boolean;
  showEntryTypeFilter?: boolean;
  showServiceFilter?: boolean;
  showStatusFilter?: boolean;
  searchPlaceholder?: string;
  className?: string;
  hasExtraActiveFilters?: boolean;
  onReset?: () => void;
}

export const FilterBar: React.FC<FilterBarProps> = ({
  filters,
  onChange,
  parties = [],
  showPartyFilter = true,
  showEntryTypeFilter = true,
  showServiceFilter = true,
  showStatusFilter = true,
  searchPlaceholder = "Find booking (ticket, PNR, passport, pax, bill)...",
  className = "",
  hasExtraActiveFilters = false,
  onReset,
}) => {
  const update = (patch: Partial<FilterState>) => {
    onChange({ ...filters, ...patch });
  };

  const handleReset = () => {
    if (onReset) {
      onReset();
    } else {
      onChange(defaultFilterState);
    }
  };

  const hasActiveFilters =
    Boolean(hasExtraActiveFilters) ||
    filters.dateRange !== "this_month" ||
    (filters.partyId && filters.partyId !== "all") ||
    filters.entryType !== "all" ||
    filters.service !== "all" ||
    filters.status !== "all" ||
    Boolean(filters.searchQuery);

  const filterBarRef = useRef<HTMLDivElement>(null);

  useFormKeyboardNav({
    containerRef: filterBarRef,
    enabled: true,
    autoFocusFirst: false,
  });

  return (
    <div
      ref={filterBarRef}
      className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 shadow-sm space-y-2.5 ${className}`}
    >
      <div className="flex flex-col lg:flex-row items-stretch lg:items-center gap-2">
        {/* Search input (Find Booking) */}
        <div className="relative flex-1 min-w-0 md:min-w-[200px]">
          <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <Input
            id="filterbar-search"
            name="filterSearch"
            aria-label={searchPlaceholder}
            value={filters.searchQuery}
            onChange={(e) => update({ searchQuery: e.target.value })}
            placeholder={searchPlaceholder}
            className="pl-8 pr-8 h-11 md:h-9 text-base md:text-xs bg-slate-50/50 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700"
          />
          {filters.searchQuery && (
            <button
              type="button"
              data-compact-btn=""
              onClick={() => update({ searchQuery: "" })}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1.5 md:p-0.5"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Date Filter */}
        <div className="shrink-0">
          <DateRangeFilter
            value={{
              preset: filters.dateRange,
              customFrom: filters.startDate,
              customTo: filters.endDate,
            }}
            defaultValue={{ preset: "this_month" }}
            onChange={(next) =>
              update({
                dateRange: next.preset,
                startDate: next.customFrom,
                endDate: next.customTo,
              })
            }
            triggerClassName="h-11 md:h-9 border-slate-200 dark:border-slate-700"
          />
        </div>

        {/* Party Filter */}
        {showPartyFilter && (
          <Select
            value={filters.partyId || "all"}
            onValueChange={(val) => update({ partyId: val })}
          >
            <SelectTrigger className="h-11 md:h-9 w-full md:w-auto md:min-w-[130px] md:max-w-[180px] text-sm md:text-xs border-slate-200 dark:border-slate-700">
              <SelectValue placeholder="Client / Vendor" />
            </SelectTrigger>
            <SelectContent className="max-h-60">
              <SelectItem value="all">All Parties</SelectItem>
              {parties.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.name} {p.type ? `(${p.type})` : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}

        {/* Entry Type */}
        {showEntryTypeFilter && (
          <Select
            value={filters.entryType}
            onValueChange={(val: any) => update({ entryType: val })}
          >
            <SelectTrigger className="h-11 md:h-9 w-full md:w-[110px] text-sm md:text-xs border-slate-200 dark:border-slate-700">
              <SelectValue placeholder="Entry Type" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Entries</SelectItem>
              <SelectItem value="sale">Sale</SelectItem>
              <SelectItem value="payment">Payment</SelectItem>
              <SelectItem value="refund">Refund</SelectItem>
              <SelectItem value="expense">Expense</SelectItem>
            </SelectContent>
          </Select>
        )}

        {/* Service Filter */}
        {showServiceFilter && (
          <Select
            value={filters.service}
            onValueChange={(val: any) => update({ service: val })}
          >
            <SelectTrigger className="h-11 md:h-9 w-full md:w-[110px] text-sm md:text-xs border-slate-200 dark:border-slate-700">
              <SelectValue placeholder="Service" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Services</SelectItem>
              <SelectItem value="Ticket">Ticket</SelectItem>
              <SelectItem value="Umrah">Umrah</SelectItem>
              <SelectItem value="Visa">Visa</SelectItem>
              <SelectItem value="Insurance">Insurance</SelectItem>
              <SelectItem value="Hotel">Hotel</SelectItem>
              <SelectItem value="Other">Other</SelectItem>
            </SelectContent>
          </Select>
        )}

        {/* Status Filter */}
        {showStatusFilter && (
          <Select
            value={filters.status}
            onValueChange={(val: any) => update({ status: val })}
          >
            <SelectTrigger className="h-11 md:h-9 w-full md:w-[100px] text-sm md:text-xs border-slate-200 dark:border-slate-700">
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Status</SelectItem>
              <SelectItem value="unpaid">Unpaid</SelectItem>
              <SelectItem value="paid">Paid</SelectItem>
              <SelectItem value="partial">Partial</SelectItem>
            </SelectContent>
          </Select>
        )}

        {/* Reset Button */}
        {hasActiveFilters && (
          <Button
            variant="ghost"
            size="sm"
            onClick={handleReset}
            className="h-11 md:h-9 w-full md:w-auto px-3 md:px-2 text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 shrink-0 gap-1 cursor-pointer"
            title="Reset Filters"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset</span>
          </Button>
        )}
      </div>
    </div>
  );
};

