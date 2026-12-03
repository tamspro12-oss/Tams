import { lazy, Suspense } from "react";
import { useSearchParams } from "react-router-dom";
import { Tabs } from "@/components/ui/tabs";
import { SectionTabsList, SectionTabsTrigger } from "@/components/ui/SectionTabs";
import { FileText, Receipt, MessageSquare } from "lucide-react";
import { SettingsTabSkeleton } from "@/components/SettingsSkeleton";

// Lazy-load template designers on demand
const InvoiceTemplateDesigner = lazy(() => import("@/components/InvoiceTemplateDesigner").then(m => ({ default: m.InvoiceTemplateDesigner })));
const BookingTemplateDesigner = lazy(() => import("@/components/BookingTemplateDesigner").then(m => ({ default: m.BookingTemplateDesigner })));
const ReminderMessageTemplates = lazy(() => import("@/components/ReminderMessageTemplates").then(m => ({ default: m.ReminderMessageTemplates })));

export type BrandingView = "invoice" | "booking" | "reminder";

function normalizeBrandingView(val: string | null): BrandingView {
  if (val === "booking" || val === "reminder") return val;
  return "invoice";
}

export function BrandingSettings() {
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTemplateView = normalizeBrandingView(searchParams.get("view"));

  const handleViewChange = (val: string) => {
    const next = new URLSearchParams(searchParams);
    next.set("tab", "branding");
    next.set("view", normalizeBrandingView(val));
    setSearchParams(next, { replace: true });
  };

  return (
    <div className="space-y-3">
      {/* Prominent, clean 3-button selector */}
      <div className="sticky top-[52px] z-20 bg-background/95 backdrop-blur-md pb-2 pt-1 border-b border-border/40">
        <Tabs
          value={activeTemplateView}
          onValueChange={handleViewChange}
          className="w-full"
        >
          <SectionTabsList>
            <SectionTabsTrigger value="invoice" size="sm">
              <Receipt className="w-3.5 h-3.5 text-blue-500" />
              Invoice Template
            </SectionTabsTrigger>
            <SectionTabsTrigger value="booking" size="sm">
              <FileText className="w-3.5 h-3.5 text-emerald-500" />
              Booking Template
            </SectionTabsTrigger>
            <SectionTabsTrigger value="reminder" size="sm">
              <MessageSquare className="w-3.5 h-3.5 text-amber-500" />
              Reminder Messages
            </SectionTabsTrigger>
          </SectionTabsList>
        </Tabs>
      </div>

      {/* Active Template View with Suspense */}
      <div className="pt-1">
        <Suspense fallback={<SettingsTabSkeleton />}>
          {activeTemplateView === "invoice" && <InvoiceTemplateDesigner />}
          {activeTemplateView === "booking" && <BookingTemplateDesigner />}
          {activeTemplateView === "reminder" && <ReminderMessageTemplates />}
        </Suspense>
      </div>
    </div>
  );
}
export default BrandingSettings;

