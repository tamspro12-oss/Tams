import { lazy, Suspense } from "react";
import { useSearchParams } from "react-router-dom";
import { Tabs } from "@/components/ui/tabs";
import { SectionTabsList, SectionTabsTrigger } from "@/components/ui/SectionTabs";
import { History, Trash2, Key } from "lucide-react";
import { SettingsTabSkeleton } from "@/components/SettingsSkeleton";

// Lazy-load sub-tabs on demand
const EmailConfiguration = lazy(() => import("@/components/EmailConfiguration").then(m => ({ default: m.EmailConfiguration })));
const EmailHistory = lazy(() => import("@/pages/EmailHistory"));
const EmailCleanupSettings = lazy(() => import("@/components/EmailCleanupSettings").then(m => ({ default: m.EmailCleanupSettings })));

export type EmailSubTab = "config" | "history" | "cleanup";

interface EmailIntegrationProps {
  initialSubTab?: EmailSubTab;
}

function normalizeEmailSubTab(val: string | null, fallback: EmailSubTab): EmailSubTab {
  if (val === "config" || val === "history" || val === "cleanup") return val;
  return fallback;
}

export function EmailIntegration({ initialSubTab = "config" }: EmailIntegrationProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const activeSubTab = normalizeEmailSubTab(searchParams.get("subtab"), initialSubTab);

  const handleSubTabChange = (val: string) => {
    const next = new URLSearchParams(searchParams);
    next.set("tab", "email-integration");
    next.set("subtab", normalizeEmailSubTab(val, initialSubTab));
    setSearchParams(next, { replace: true });
  };

  return (
    <div className="space-y-3">
      {/* Three clean sub-tabs in exact specified order */}
      <div className="sticky top-[52px] z-20 bg-background/95 backdrop-blur-md pb-2 pt-1 border-b border-border/40">
        <Tabs value={activeSubTab} onValueChange={handleSubTabChange} className="w-full">
          <SectionTabsList>
            <SectionTabsTrigger value="config" size="sm">
              <Key className="w-3.5 h-3.5 text-blue-500" />
              Email Configuration
            </SectionTabsTrigger>
            <SectionTabsTrigger value="history" size="sm">
              <History className="w-3.5 h-3.5 text-primary" />
              Email History
            </SectionTabsTrigger>
            <SectionTabsTrigger value="cleanup" size="sm">
              <Trash2 className="w-3.5 h-3.5 text-destructive" />
              Email Log Cleanup
            </SectionTabsTrigger>
          </SectionTabsList>
        </Tabs>
      </div>

      {/* Sub-tab Views with Suspense */}
      <div className="pt-1">
        <Suspense fallback={<SettingsTabSkeleton />}>
          {activeSubTab === "config" && <EmailConfiguration />}
          {activeSubTab === "history" && (
            <div className="rounded-lg border bg-card/60 p-2 sm:p-4">
              <EmailHistory />
            </div>
          )}
          {activeSubTab === "cleanup" && (
            <div className="max-w-3xl mx-auto">
              <EmailCleanupSettings />
            </div>
          )}
        </Suspense>
      </div>
    </div>
  );
}
export default EmailIntegration;

