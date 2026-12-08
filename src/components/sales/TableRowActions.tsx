import React from "react";
import { cn } from "@/lib/utils";

export interface RowActionItem {
  key: string;
  icon: React.ReactNode;
  title: string;
  ariaLabel?: string;
  colorClass?: string;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void | Promise<void>;
  hidden?: boolean;
  disabled?: boolean;
}

interface TableRowActionsProps {
  items: RowActionItem[];
  className?: string;
}

/**
 * Reusable row action bar used across all four Sales & Expenses register tables
 * (Booking Invoice, Payment Vouchers, Refunds / Voids, Expenses) so spacing,
 * hover states, tooltips, and icon alignment stay identical and extensible.
 */
export const TableRowActions: React.FC<TableRowActionsProps> = ({
  items,
  className,
}) => {
  const visibleItems = items.filter((item) => !item.hidden);

  return (
    <div className={cn("flex items-center justify-center gap-1", className)}>
      {visibleItems.map((item) => (
        <button
          key={item.key}
          type="button"
          disabled={item.disabled}
          onClick={(e) => {
            e.stopPropagation();
            void item.onClick(e);
          }}
          title={item.title}
          aria-label={item.ariaLabel || item.title}
          className={cn(
            "p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-colors",
            item.colorClass
          )}
        >
          {item.icon}
        </button>
      ))}
    </div>
  );
};

