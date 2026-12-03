import { lazy, Suspense } from "react";
import { useSearchParams, Navigate } from "react-router-dom";
import { SeoHead } from "@/components/SeoHead";
import { Tabs } from "@/components/ui/tabs";
import { SectionTabsList, SectionTabsTrigger } from "@/components/ui/SectionTabs";
import { User, Palette, Mail, HardDrive, BookOpen } from "lucide-react";
import { SettingsTabSkeleton } from "@/components/SettingsSkeleton";

// Lazy-loaded Modular Settings Components for High-Performance Startup
const AccountSettings = lazy(() => import("@/components/AccountSettings"));
const BrandingSettings = lazy(() => import("@/components/BrandingSettings"));
const EmailIntegration = lazy(() => import("@/components/EmailIntegration"));
const StorageSettings = lazy(() => import("@/components/StorageSettings"));
const UserManual = lazy(() => import("@/pages/UserManual"));

export type SettingsMainTab = "account" | "branding" | "email-integration" | "storage" | "manual";

export default function SettingsHub() {
  const [searchParams, setSearchParams] = useSearchParams();

  // Redirect old /app/settings?tab=preferences to /app/notifications?tab=preferences
  if (searchParams.get("tab") === "preferences") {
    return <Navigate to="/app/notifications?tab=preferences" replace />;
  }

  const rawTab = searchParams.get("tab");

  // Map legacy tabs to consolidated 5-tab scheme
  const normalizeTab = (tab: string | null): SettingsMainTab => {
    switch (tab) {
      case "branding":
      case "general":
      case "templates":
        return "branding";
      case "email":
      case "email-integration":
      case "email-history":
        return "email-integration";
      case "storage":
        return "storage";
      case "manual":
        return "manual";
      case "account":
      default:
        return "account";
    }
  };

  const currentTab = normalizeTab(rawTab);

  const handleTabChange = (val: string) => {
    setSearchParams({ tab: val }, { replace: true });
  };

  return (
    <div className="space-y-3 max-w-7xl mx-auto w-full">
      <SeoHead
        title="Settings - TAMS Pro"
        description="Manage your account, branding templates, email integration, storage quota, and access user manual."
        path="/app/settings"
      />

      {/* Clean Header: ONLY the title "Settings" */}
      <div className="flex items-center justify-between pb-1 border-b border-border/40">
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground">
          Settings
        </h1>
      </div>

      {/* Main Top Settings Navigation Bar with 5 Prominent Buttons */}
      <div className="sticky top-0 z-30 bg-background/95 backdrop-blur-md pb-2 pt-0.5 border-b border-border/50">
        <Tabs value={currentTab} onValueChange={handleTabChange} className="w-full">
          <SectionTabsList>
            {/* 1. Account */}
            <SectionTabsTrigger value="account">
              <User className="w-4 h-4" />
              <span>Account</span>
            </SectionTabsTrigger>

            {/* 2. Branding (formerly Agency Branding / General & Branding) */}
            <SectionTabsTrigger value="branding">
              <Palette className="w-4 h-4" />
              <span>Branding</span>
            </SectionTabsTrigger>

            {/* 3. Email (Agency's own Gmail + App Password) */}
            <SectionTabsTrigger value="email-integration">
              <Mail className="w-4 h-4" />
              <span>Email</span>
            </SectionTabsTrigger>

            {/* 4. Storage & Backup */}
            <SectionTabsTrigger value="storage">
              <HardDrive className="w-4 h-4" />
              <span>Storage & Backup</span>
            </SectionTabsTrigger>

            {/* 5. User Manual */}
            <SectionTabsTrigger value="manual">
              <BookOpen className="w-4 h-4" />
              <span>User Manual</span>
            </SectionTabsTrigger>
          </SectionTabsList>
        </Tabs>
      </div>

      {/* Active Tab View - Compact Zero-Scroll Content Container */}
      <div className="pt-1">
        <Suspense fallback={<SettingsTabSkeleton />}>
          {currentTab === "account" && <AccountSettings />}
          {currentTab === "branding" && <BrandingSettings />}
          {currentTab === "email-integration" && <EmailIntegration />}
          {currentTab === "storage" && <StorageSettings />}
          {currentTab === "manual" && (
            <div className="rounded-xl border bg-card/60 p-3 sm:p-5 max-h-[calc(100vh-200px)] overflow-y-auto">
              <UserManual />
            </div>
          )}
        </Suspense>
      </div>
    </div>
  );
}
