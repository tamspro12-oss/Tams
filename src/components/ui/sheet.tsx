import * as SheetPrimitive from "@radix-ui/react-dialog";
import { cva, type VariantProps } from "class-variance-authority";
import { X } from "lucide-react";
import * as React from "react";

import { cn } from "@/lib/utils";

const blurSheetFocus = () => {
  if (
    typeof document !== "undefined" &&
    document.activeElement instanceof HTMLElement &&
    document.activeElement.closest('[role="dialog"], [role="alertdialog"]')
  ) {
    document.activeElement.blur();
  }
};

const Sheet: React.FC<React.ComponentPropsWithoutRef<typeof SheetPrimitive.Root>> = ({
  open,
  onOpenChange,
  ...props
}) => {
  React.useLayoutEffect(() => {
    if (open === false) {
      blurSheetFocus();
    }
  }, [open]);

  const handleOpenChange = React.useCallback(
    (nextOpen: boolean) => {
      if (!nextOpen) {
        blurSheetFocus();
      }
      onOpenChange?.(nextOpen);
    },
    [onOpenChange]
  );

  return (
    <SheetPrimitive.Root
      {...(open !== undefined ? { open } : {})}
      onOpenChange={handleOpenChange}
      {...props}
    />
  );
};
Sheet.displayName = "Sheet";

const SheetTrigger = SheetPrimitive.Trigger;

const SheetClose = SheetPrimitive.Close;

const SheetPortal = SheetPrimitive.Portal;

const SheetOverlay = React.forwardRef<
  React.ElementRef<typeof SheetPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof SheetPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <SheetPrimitive.Overlay
    className={cn(
      "fixed inset-0 z-50 bg-black/30 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 transition-all",
      "data-[state=closed]:duration-300 data-[state=open]:duration-400",
      className,
    )}
    {...props}
    ref={ref}
  />
));
SheetOverlay.displayName = SheetPrimitive.Overlay.displayName;

const sheetVariants = cva(
  "fixed z-50 gap-4 bg-background p-6 shadow-2xl data-[state=open]:animate-in data-[state=closed]:animate-out",
  {
    variants: {
      side: {
        top: "inset-x-0 top-0 border-b data-[state=closed]:slide-out-to-top data-[state=open]:slide-in-from-top data-[state=closed]:duration-300 data-[state=open]:duration-400",
        bottom:
          "inset-x-0 bottom-0 border-t data-[state=closed]:slide-out-to-bottom data-[state=open]:slide-in-from-bottom data-[state=closed]:duration-300 data-[state=open]:duration-400",
        left: "inset-y-0 left-0 h-full w-[88vw] md:w-3/4 border-r data-[state=closed]:slide-out-to-left data-[state=open]:slide-in-from-left sm:max-w-sm data-[state=closed]:duration-300 data-[state=open]:duration-400 ease-out",
        right:
          "inset-y-0 right-0 h-full w-[88vw] md:w-3/4 border-l data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right sm:max-w-sm data-[state=closed]:duration-300 data-[state=open]:duration-400 ease-out",
      },
    },
    defaultVariants: {
      side: "right",
    },
  },
);

interface SheetContentProps
  extends React.ComponentPropsWithoutRef<typeof SheetPrimitive.Content>,
  VariantProps<typeof sheetVariants> { }

const blurActiveInsideSheet = (container: HTMLElement | null) => {
  if (
    typeof document !== "undefined" &&
    document.activeElement instanceof HTMLElement &&
    container?.contains(document.activeElement)
  ) {
    document.activeElement.blur();
  }
};

const SheetContent = React.forwardRef<React.ElementRef<typeof SheetPrimitive.Content>, SheetContentProps>(
  ({ side = "right", className, children, onCloseAutoFocus, onEscapeKeyDown, onPointerDownOutside, ...props }, ref) => {
    const innerRef = React.useRef<HTMLDivElement | null>(null);
    const setCombinedRef = React.useCallback(
      (node: HTMLDivElement | null) => {
        innerRef.current = node;
        if (typeof ref === "function") ref(node);
        else if (ref) (ref as React.MutableRefObject<HTMLDivElement | null>).current = node;
      },
      [ref]
    );

    React.useLayoutEffect(() => {
      if (
        typeof document !== "undefined" &&
        document.activeElement instanceof HTMLElement &&
        innerRef.current &&
        !innerRef.current.contains(document.activeElement)
      ) {
        document.activeElement.blur();
      }
    }, []);

    return (
      <SheetPortal>
        <SheetOverlay />
        <SheetPrimitive.Content
          ref={setCombinedRef}
          data-sheet-content=""
          onEscapeKeyDown={(e) => {
            blurActiveInsideSheet(innerRef.current);
            onEscapeKeyDown?.(e);
          }}
          onPointerDownOutside={(e) => {
            blurActiveInsideSheet(innerRef.current);
            onPointerDownOutside?.(e);
          }}
          onCloseAutoFocus={(e) => {
            blurActiveInsideSheet(innerRef.current);
            onCloseAutoFocus?.(e);
          }}
          className={cn(sheetVariants({ side }), className)}
          {...props}
        >
          {children}
          <SheetPrimitive.Close
            data-sheet-close=""
            onPointerDown={() => blurActiveInsideSheet(innerRef.current)}
            onClick={() => blurActiveInsideSheet(innerRef.current)}
            className="absolute right-4 top-4 rounded-sm opacity-70 ring-offset-background transition-opacity data-[state=open]:bg-secondary hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:pointer-events-none"
          >
            <X className="h-4 w-4" />
            <span className="sr-only">Close</span>
          </SheetPrimitive.Close>
        </SheetPrimitive.Content>
      </SheetPortal>
    );
  },
);
SheetContent.displayName = SheetPrimitive.Content.displayName;

const SheetHeader = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn("flex flex-col space-y-2 text-left pr-10 md:pr-0", className)} {...props} />
);
SheetHeader.displayName = "SheetHeader";

const SheetFooter = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn("flex flex-col-reverse gap-2 md:gap-0 md:flex-row md:justify-end md:space-x-2", className)} {...props} />
);
SheetFooter.displayName = "SheetFooter";

const SheetTitle = React.forwardRef<
  React.ElementRef<typeof SheetPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof SheetPrimitive.Title>
>(({ className, ...props }, ref) => (
  <SheetPrimitive.Title ref={ref} className={cn("text-lg font-semibold text-foreground", className)} {...props} />
));
SheetTitle.displayName = SheetPrimitive.Title.displayName;

const SheetDescription = React.forwardRef<
  React.ElementRef<typeof SheetPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof SheetPrimitive.Description>
>(({ className, ...props }, ref) => (
  <SheetPrimitive.Description ref={ref} className={cn("text-sm text-muted-foreground", className)} {...props} />
));
SheetDescription.displayName = SheetPrimitive.Description.displayName;

export {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetOverlay,
  SheetPortal,
  SheetTitle,
  SheetTrigger,
};
