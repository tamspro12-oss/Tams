import { MessageCircle } from "lucide-react";
import type { RowActionItem } from "@/components/sales/TableRowActions";

export function createWhatsAppRowAction(opts: {
  onClick: () => void | Promise<void>;
  ariaLabel?: string;
  hidden?: boolean;
  disabled?: boolean;
}): RowActionItem {
  return {
    key: "whatsapp",
    icon: <MessageCircle className="w-3.5 h-3.5" />,
    title: "Send via WhatsApp",
    ariaLabel: opts.ariaLabel || "Send via WhatsApp",
    colorClass: "text-emerald-600 hover:text-emerald-700",
    onClick: () => opts.onClick(),
    hidden: opts.hidden,
    disabled: opts.disabled,
  };
}

