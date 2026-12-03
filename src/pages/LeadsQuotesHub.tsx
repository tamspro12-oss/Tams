import React, { useEffect, useCallback } from "react";
import { useSearchParams, useNavigate } from "react-router-dom";
import { SeoHead } from "@/components/SeoHead";
import { FileText, MessageSquare } from "lucide-react";
import { useQuotations } from "@/hooks/useQuotations";
import { useQueries } from "@/hooks/useStorage";
import {
  SectionTabBar,
  SectionTabButton,
  SectionTabCount,
} from "@/components/ui/SectionTabs";

import Quotations from "@/pages/Quotations";
import Queries from "@/pages/Queries";

type LeadsQuotesTab = "quotations" | "queries";

export default function LeadsQuotesHub() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const rawTab = searchParams.get("tab");
  const currentTab: LeadsQuotesTab = rawTab === "queries" ? "queries" : "quotations";

  const { quotations = [] } = useQuotations();
  const { queries = [] } = useQueries();

  // If new=1 passed in URL, navigate directly to corresponding form
  useEffect(() => {
    if (searchParams.get("new") === "1") {
      const next = new URLSearchParams(searchParams);
      next.delete("new");
      setSearchParams(next, { replace: true });
      if (currentTab === "queries") {
        navigate("/app/leads-quotes/queries/new");
      } else {
        navigate("/app/leads-quotes/quotations/new");
      }
    }
  }, [searchParams, currentTab, navigate, setSearchParams]);

  // If no tab param, set ?tab=quotations by default without polluting history
  useEffect(() => {
    if (!rawTab) {
      setSearchParams({ tab: "quotations" }, { replace: true });
    }
  }, [rawTab, setSearchParams]);

  const handleTabChange = useCallback(
    (val: LeadsQuotesTab) => {
      setSearchParams({ tab: val }, { replace: true });
    },
    [setSearchParams]
  );

  // Keyboard shortcuts: Ctrl/Cmd + 1 = Quotations, Ctrl/Cmd + 2 = Queries
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === "1" || e.key === "2")) {
        e.preventDefault();
        if (e.key === "1") handleTabChange("quotations");
        if (e.key === "2") handleTabChange("queries");
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleTabChange]);

  return (
    <div className="flex flex-col h-full w-full overflow-hidden space-y-2">
      <SeoHead
        title="Queries & Quotations Hub - TAMS Pro"
        description="Manage customer travel inquiries, lead follow-ups, and professional cost quotations."
        path="/app/leads-quotes"
      />

      {/* Tab Switcher */}
      <div className="shrink-0 flex items-center justify-between gap-2 pb-2 border-b border-border/50">
        <SectionTabBar>
          {/* Tab 1: Quotations (First and Default) */}
          <SectionTabButton
            active={currentTab === "quotations"}
            onClick={() => handleTabChange("quotations")}
            title="Quotations (Ctrl/Cmd+1)"
          >
            <FileText className="w-3.5 h-3.5 shrink-0" />
            <span>Quotations</span>
            <SectionTabCount active={currentTab === "quotations"}>
              {quotations.length}
            </SectionTabCount>
          </SectionTabButton>

          {/* Tab 2: Client Queries & Leads */}
          <SectionTabButton
            active={currentTab === "queries"}
            onClick={() => handleTabChange("queries")}
            title="Client Queries & Leads (Ctrl/Cmd+2)"
          >
            <MessageSquare className="w-3.5 h-3.5 shrink-0" />
            <span>Client Queries & Leads</span>
            <SectionTabCount active={currentTab === "queries"}>
              {queries.length}
            </SectionTabCount>
          </SectionTabButton>
        </SectionTabBar>
      </div>

      {/* Active Tab View */}
      <div className="flex-1 min-h-0 overflow-hidden">
        {currentTab === "quotations" && <Quotations />}
        {currentTab === "queries" && <Queries />}
      </div>
    </div>
  );
}
