import {
  DateRangeFilter,
  type DateRangeFilterValue,
  type DateRangePreset,
} from "@/components/DateRangeFilter";

export type DatePresetKey = DateRangePreset;
export type DatePresetFilterValue = DateRangeFilterValue;

interface DatePresetFilterProps {
  value: DateRangeFilterValue;
  onChange: (val: DateRangeFilterValue) => void;
  className?: string;
}

export function DatePresetFilter({ value, onChange, className }: DatePresetFilterProps) {
  return (
    <DateRangeFilter
      value={value}
      onChange={onChange}
      defaultValue={{ preset: "this_month" }}
      className={className}
    />
  );
}
