import {
  DateRangeFilter,
  type DateRangeFilterProps,
  type DateRangeFilterValue,
  type DateRangePreset,
  DATE_RANGE_PRESETS,
  getDateRangeForPreset,
  isDateWithinPreset,
} from "@/components/DateRangeFilter";

export type DatePresetKey = DateRangePreset;
export type DatePresetFilterValue = DateRangeFilterValue;
export const DATE_PRESETS = DATE_RANGE_PRESETS;
export { isDateWithinPreset, getDateRangeForPreset };

export type DateFilterProps = DateRangeFilterProps;

export const DEFAULT_DATE_FILTER: DateRangeFilterValue = {
  preset: "this_month",
};

export function DateFilter(props: DateFilterProps) {
  return <DateRangeFilter defaultValue={DEFAULT_DATE_FILTER} {...props} />;
}

export default DateFilter;
