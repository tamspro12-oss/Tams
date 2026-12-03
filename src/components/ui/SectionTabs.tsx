import React from "react";
import { TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

export const SECTION_TABS_LIST_CLASS =
  "tams-nav-tab-list flex items-center justify-start gap-2 overflow-x-auto no-scrollbar flex-nowrap max-w-full w-full sm:w-auto h-auto bg-transparent p-0.5 border-0 shadow-none";

const TAB_SIZE_CLASSES = {
  default: "px-3.5 py-2 min-h-[38px] text-xs sm:text-sm",
  sm: "px-3 py-1.5 min-h-[34px] text-xs",
} as const;

const TAB_BASE_CLASS =
  "tams-nav-tab-btn inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 font-semibold border transition-all duration-150 cursor-pointer select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 focus-visible:ring-offset-1";

const RADIX_STATE_CLASSES =
  "bg-white text-slate-700 border-slate-300/90 hover:bg-teal-50 hover:border-teal-400 hover:text-teal-900 dark:bg-slate-800/90 dark:text-slate-200 dark:border-slate-600 dark:hover:bg-teal-950/60 dark:hover:border-teal-600 dark:hover:text-teal-100 data-[state=active]:bg-primary data-[state=active]:text-white data-[state=active]:border-primary data-[state=active]:shadow-sm data-[state=active]:hover:bg-primary/95 data-[state=active]:hover:text-white data-[state=active]:[&_svg]:!text-white dark:data-[state=active]:bg-primary dark:data-[state=active]:text-white dark:data-[state=active]:border-primary";

const BUTTON_ACTIVE_CLASS =
  "bg-primary text-white border-primary shadow-sm hover:bg-primary/95 hover:text-white [&_svg]:!text-white dark:bg-primary dark:text-white dark:border-primary";

const BUTTON_INACTIVE_CLASS =
  "bg-white text-slate-700 border-slate-300/90 hover:bg-teal-50 hover:border-teal-400 hover:text-teal-900 dark:bg-slate-800/90 dark:text-slate-200 dark:border-slate-600 dark:hover:bg-teal-950/60 dark:hover:border-teal-600 dark:hover:text-teal-100";

export const SectionTabsList = React.forwardRef<
  React.ElementRef<typeof TabsList>,
  React.ComponentPropsWithoutRef<typeof TabsList>
>(({ className, ...props }, ref) => (
  <TabsList ref={ref} className={cn(SECTION_TABS_LIST_CLASS, className)} {...props} />
));
SectionTabsList.displayName = "SectionTabsList";

export interface SectionTabsTriggerProps
  extends React.ComponentPropsWithoutRef<typeof TabsTrigger> {
  size?: "default" | "sm";
}

export const SectionTabsTrigger = React.forwardRef<
  React.ElementRef<typeof TabsTrigger>,
  SectionTabsTriggerProps
>(({ className, size = "default", ...props }, ref) => (
  <TabsTrigger
    ref={ref}
    className={cn(TAB_BASE_CLASS, TAB_SIZE_CLASSES[size], RADIX_STATE_CLASSES, className)}
    {...props}
  />
));
SectionTabsTrigger.displayName = "SectionTabsTrigger";

export interface SectionTabBarProps extends React.HTMLAttributes<HTMLDivElement> {}

export const SectionTabBar = React.forwardRef<HTMLDivElement, SectionTabBarProps>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      role="tablist"
      className={cn(SECTION_TABS_LIST_CLASS, className)}
      {...props}
    />
  )
);
SectionTabBar.displayName = "SectionTabBar";

export interface SectionTabButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  active: boolean;
  size?: "default" | "sm";
}

export const SectionTabButton = React.forwardRef<HTMLButtonElement, SectionTabButtonProps>(
  ({ active, size = "default", className, ...props }, ref) => (
    <button
      ref={ref}
      type="button"
      role="tab"
      aria-selected={active}
      data-state={active ? "active" : "inactive"}
      className={cn(
        TAB_BASE_CLASS,
        TAB_SIZE_CLASSES[size],
        active ? BUTTON_ACTIVE_CLASS : BUTTON_INACTIVE_CLASS,
        className
      )}
      {...props}
    />
  )
);
SectionTabButton.displayName = "SectionTabButton";

export interface SectionTabCountProps {
  active: boolean;
  children: React.ReactNode;
  className?: string;
}

export const SectionTabCount: React.FC<SectionTabCountProps> = ({
  active,
  children,
  className,
}) => (
  <span
    className={cn(
      "tams-nav-tab-badge text-[10px] px-1.5 py-0.5 rounded-full font-mono transition-colors",
      active
        ? "bg-white/20 text-white font-bold"
        : "bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-200 font-semibold",
      className
    )}
  >
    {children}
  </span>
);

