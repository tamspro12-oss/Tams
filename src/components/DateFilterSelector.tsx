import { useMemo } from "react";
import { useDateFilter, type DateFilterPreset } from "@/contexts/DateFilterContext";
import { DateRangeFilter, type DateRangeFilterValue } from "@/components/DateRangeFilter";
import { format } from "date-fns";
import { parseDateSafe } from "@/lib/dateFilterUtils";

export interface DateFilterSelectorProps {
  className?: string;
}

export function DateFilterSelector({ className }: DateFilterSelectorProps = {}) {
  const { filter, setPreset, setCustomRange } = useDateFilter();

  const mappedValue: DateRangeFilterValue = useMemo(() => {
    const presetMap: Record<DateFilterPreset, DateRangeFilterValue["preset"]> = {
      current_month: "this_month",
      last_month: "this_month",
      last_3_months: "this_month",
      year_to_date: "this_year",
      all_time: "all",
      custom: "custom",
    };
    return {
      preset: presetMap[filter.preset] || "this_month",
      customFrom: filter.startDate ? format(filter.startDate, "yyyy-MM-dd") : undefined,
      customTo: filter.endDate ? format(filter.endDate, "yyyy-MM-dd") : undefined,
    };
  }, [filter]);

  const handleChange = (next: DateRangeFilterValue) => {
    if (next.preset === "custom" && next.customFrom) {
      const fromDt = parseDateSafe(next.customFrom);
      const toDt = parseDateSafe(next.customTo || next.customFrom);
      setCustomRange(fromDt, toDt);
      return;
    }
    const reverseMap: Record<Exclude<DateRangeFilterValue["preset"], "custom">, DateFilterPreset> = {
      today: "current_month",
      this_month: "current_month",
      this_year: "year_to_date",
      all: "all_time",
    };
    setPreset(reverseMap[next.preset === "custom" ? "this_month" : next.preset]);
  };

  return (
    <DateRangeFilter
      value={mappedValue}
      onChange={handleChange}
      defaultValue={{ preset: "this_month" }}
      className={className}
      align="end"
    />
  );
}
