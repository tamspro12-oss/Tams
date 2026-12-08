import React from "react";
import { MessageCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

interface ShareWhatsAppButtonProps {
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
  mode?: "icon" | "button";
  label?: string;
  title?: string;
  ariaLabel?: string;
  disabled?: boolean;
  className?: string;
  size?: "sm" | "default" | "icon";
}

export const ShareWhatsAppButton: React.FC<ShareWhatsAppButtonProps> = ({
  onClick,
  mode = "icon",
  label = "WhatsApp",
  title = "Send via WhatsApp",
  ariaLabel = "Send via WhatsApp",
  disabled = false,
  className,
  size,
}) => {
  if (mode === "button") {
    return (
      <Button
        type="button"
        variant="outline"
        size={size === "default" ? "default" : "sm"}
        disabled={disabled}
        onClick={(e) => {
          e.stopPropagation();
          onClick(e);
        }}
        title={title}
        aria-label={ariaLabel}
        className={cn(
          "h-8 text-xs gap-1.5 text-emerald-700 hover:text-emerald-800 border-emerald-200 hover:bg-emerald-50 dark:text-emerald-400 dark:border-emerald-800 dark:hover:bg-emerald-950/40 cursor-pointer",
          className
        )}
      >
        <MessageCircle className="w-3.5 h-3.5 shrink-0" />
        <span>{label}</span>
      </Button>
    );
  }

  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size={size || "icon"}
            disabled={disabled}
            onClick={(e) => {
              e.stopPropagation();
              onClick(e);
            }}
            aria-label={ariaLabel}
            className={cn(
              "h-7 w-7 text-emerald-600 hover:text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950/40 cursor-pointer",
              className
            )}
          >
            <MessageCircle className="w-3.5 h-3.5" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>
          <p>{title}</p>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
};

