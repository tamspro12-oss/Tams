import React, { useState, useMemo } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Download } from "lucide-react";
import { DateRangeFilter, type DateRangeFilterValue } from "@/components/DateRangeFilter";
import { getDateRangeYmd } from "@/lib/dateFilterUtils";
import { useAccounts, useAgencyLedger, usePartyStatement } from "@/hooks/useUnifiedTransactions";
import { useClients, useVendors } from "@/hooks/useStorage";
import { useAgency } from "@/hooks/useAgency";
import { useAgencyBranding } from "@/hooks/useAgencyBranding";
import {
  drawBrandLogo,
  formatBrandingContactParts,
  getContrastTextRgb,
  hexToRgb,
} from "@/lib/pdf/agencyBranding";
import { openPdfInNewTab } from "@/lib/pdf/openPdfInNewTab";
import { format } from "date-fns";
import { toast } from "sonner";
import { handleSupabaseError } from "@/lib/supabaseErrorHandler";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { CopyValue } from "@/components/ui/CopyValue";
import { ShareWhatsAppDialog } from "@/components/ShareWhatsAppDialog";
import { ShareWhatsAppButton } from "@/components/ShareWhatsAppButton";
import { useShareDocument } from "@/hooks/useShareDocument";
import { jsPdfDocToUint8Array } from "@/lib/pdfPasswordProtect";
import { buildCleanDocumentFilename } from "@/lib/whatsappDocumentShare";

interface StatementsTabProps {
  initialScope?: "all" | "cash" | "bank" | "party";
  initialPartyId?: string;
}

export function StatementsTab({ initialScope = "all", initialPartyId }: StatementsTabProps) {
  const [scopeType, setScopeType] = useState<"all" | "cash" | "bank" | "party">(initialScope);
  const [selectedAccountId, setSelectedAccountId] = useState<string>("");
  const [partyType, setPartyType] = useState<"client" | "vendor">("client");
  const [selectedPartyId, setSelectedPartyId] = useState<string>(initialPartyId || "");
  const [dateFilter, setDateFilter] = useState<DateRangeFilterValue>({ preset: "this_month" });

  const { accounts, cashAccount, bankAccounts } = useAccounts();
  const { clients } = useClients();
  const { vendors } = useVendors();
  const { data: agency } = useAgency();
  const { branding: liveBranding, getBrandingAsync } = useAgencyBranding();
  const { whatsappPayload, openWhatsAppShare, closeWhatsAppShare } = useShareDocument();

  // Set default bank or party if available
  React.useEffect(() => {
    if (!selectedAccountId && bankAccounts.length > 0) {
      setSelectedAccountId(bankAccounts[0].id);
    }
    if (!selectedPartyId && clients.length > 0 && partyType === "client") {
      setSelectedPartyId(clients[0].id);
    }
  }, [bankAccounts, selectedAccountId, clients, selectedPartyId, partyType]);

  // Date Range via shared dateFilterUtils helper
  const dateRange = useMemo(() => {
    const resolved = getDateRangeYmd(dateFilter.preset, dateFilter.customFrom, dateFilter.customTo);
    return {
      start: resolved.fromDate || undefined,
      end: resolved.toDate || undefined,
    };
  }, [dateFilter]);

  // Fetch Party Statement if scope is party
  const isPartyScope = scopeType === "party";
  const { data: partyStatementData = [] } = usePartyStatement(
    isPartyScope ? selectedPartyId : null,
    { startDate: dateRange.start, endDate: dateRange.end }
  );

  // Fetch Account/Agency statement if scope is not party
  const accountFilterId =
    scopeType === "cash" ? cashAccount?.id : scopeType === "bank" ? selectedAccountId : undefined;

  const { data: agencyStatementData = [] } = useAgencyLedger({
    startDate: dateRange.start,
    endDate: dateRange.end,
    accountId: accountFilterId,
  });

  // Selected Scope metadata (used for official PDF export)
  const scopeMetadata = useMemo(() => {
    if (scopeType === "all") {
      return {
        title: "Consolidated Agency Statement",
        subtitle: "All cash, bank accounts, and customer transactions",
      };
    }
    if (scopeType === "cash") {
      return {
        title: "Cash Account Statement",
        subtitle: cashAccount?.name || "Main Cash Account",
      };
    }
    if (scopeType === "bank") {
      const b = bankAccounts.find((x) => x.id === selectedAccountId);
      return {
        title: `Bank Account Statement — ${b?.name || "Bank"}`,
        subtitle: `Account Title: ${agency?.agency_name || "Agency"}`,
      };
    }
    if (scopeType === "party") {
      let pName = "Party";
      if (partyType === "client") pName = clients.find((c) => c.id === selectedPartyId)?.name || "Client";
      if (partyType === "vendor") pName = vendors.find((v) => v.id === selectedPartyId)?.name || "Vendor";
      return {
        title: `${partyType.toUpperCase()} Statement — ${pName}`,
        subtitle: `Party ID: ${selectedPartyId?.slice(0, 8)}`,
      };
    }
    return { title: "Financial Statement", subtitle: "" };
  }, [scopeType, cashAccount, bankAccounts, selectedAccountId, selectedPartyId, partyType, clients, vendors, agency]);

  // Unified Rows for the statement
  const statementRows = useMemo(() => {
    if (isPartyScope) {
      return partyStatementData.map((row) => ({
        id: row.id,
        date: row.date,
        ref: row.booking_ref || row.reference_no || "-",
        description: row.notes || row.type.toUpperCase(),
        methodOrAccount: row.account_name || row.method || "-",
        debit: row.debit,
        credit: row.credit,
        runningBalance: row.running_balance,
      }));
    } else {
      return agencyStatementData.map((row) => ({
        id: row.id,
        date: row.date,
        ref: row.booking_ref || row.reference_no || "-",
        description: `${row.party_name ? `${row.party_name}: ` : ""}${row.notes || row.type.toUpperCase()}`,
        methodOrAccount: row.account_name || row.method || "-",
        debit: row.debit,
        credit: row.credit,
        runningBalance: row.running_balance,
      }));
    }
  }, [isPartyScope, partyStatementData, agencyStatementData]);

  // Statement totals
  const totals = useMemo(() => {
    let totDebit = 0;
    let totCredit = 0;
    statementRows.forEach((r) => {
      totDebit += Number(r.debit) || 0;
      totCredit += Number(r.credit) || 0;
    });
    const opening = statementRows.length > 0 ? (statementRows[0].runningBalance || 0) - (statementRows[0].debit - statementRows[0].credit) : 0;
    const closing = statementRows.length > 0 ? (statementRows[statementRows.length - 1].runningBalance || 0) : opening;
    return {
      opening,
      totDebit,
      totCredit,
      net: totDebit - totCredit,
      closing,
    };
  }, [statementRows]);

  const buildStatementPdfDoc = async () => {
    const branding = await getBrandingAsync();
    const primaryRgb = hexToRgb(branding.brandColor);
    const contrastRgb = getContrastTextRgb(primaryRgb);
    const doc = new jsPDF("portrait", "mm", "a4");
    const pageWidth = doc.internal.pageSize.getWidth();

    doc.setFillColor(...primaryRgb);
    doc.rect(0, 0, pageWidth, 4, "F");

    let leftX = 14;
    if (branding.logo) {
      const logoRes = drawBrandLogo(doc, branding.logo, 14, 7, 14, 14, "left");
      if (logoRes.rendered) leftX = 14 + logoRes.width + 3;
    }

    doc.setFont("helvetica", "bold");
    doc.setFontSize(16);
    doc.setTextColor(15, 23, 42);
    doc.text(branding.agencyName, leftX, 15);

    const contactParts = formatBrandingContactParts(branding);
    let nextY = 21;
    if (contactParts.length > 0) {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8.5);
      doc.setTextColor(100, 116, 139);
      doc.text(doc.splitTextToSize(contactParts.join("  |  "), 170).slice(0, 1), leftX, nextY);
      nextY += 6;
    }

    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.setTextColor(30, 41, 59);
    doc.text(scopeMetadata.title, 14, Math.max(nextY, 26));
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(100, 116, 139);
    doc.text(`Period: ${dateRange.start} to ${dateRange.end} | Generated: ${format(new Date(), "PPpp")}`, 14, Math.max(nextY + 5, 31));

    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    doc.text(
      `Opening Balance: PKR ${totals.opening.toLocaleString()}  |  Total In: PKR ${totals.totDebit.toLocaleString()}  |  Total Out: PKR ${totals.totCredit.toLocaleString()}  |  Closing: PKR ${totals.closing.toLocaleString()}`,
      14,
      Math.max(nextY + 11, 37)
    );

    const tableData = statementRows.map((r) => [
      r.date,
      r.ref,
      r.description,
      r.methodOrAccount,
      r.debit > 0 ? `PKR ${r.debit.toLocaleString()}` : "-",
      r.credit > 0 ? `PKR ${r.credit.toLocaleString()}` : "-",
      `PKR ${(r.runningBalance || 0).toLocaleString()}`,
    ]);

    autoTable(doc, {
      head: [["Date", "Ref/PNR", "Description", "Method/Account", "Debit", "Credit", "Balance"]],
      body: tableData,
      startY: Math.max(nextY + 15, 41),
      styles: { fontSize: 8, cellPadding: 2 },
      headStyles: { fillColor: primaryRgb, textColor: contrastRgb },
    });

    const pageCount = doc.getNumberOfPages();
    const pageHeight = doc.internal.pageSize.getHeight();
    for (let i = 1; i <= pageCount; i += 1) {
      doc.setPage(i);
      doc.setFontSize(7.5);
      doc.setTextColor(148, 163, 184);
      doc.text(`${branding.agencyName} • Financial Statement`, 14, pageHeight - 7);
      doc.text(`Page ${i} of ${pageCount}`, pageWidth - 14, pageHeight - 7, { align: "right" });
    }

    return doc;
  };

  // Export PDF with full official header preserved
  const handleExportPDF = async () => {
    try {
      const doc = await buildStatementPdfDoc();
      openPdfInNewTab(doc, `Statement_${scopeType}_${format(new Date(), "yyyyMMdd")}.pdf`);
      toast.success("Statement PDF opened in a new tab");
    } catch (err: unknown) {
      handleSupabaseError(err, "Export failed. Please try again.", "StatementsTab.handleExportPDF");
    }
  };

  return (
    <div className="space-y-2.5">
      {/* Merged Single Section for Statement Generator, Summary & Table */}
      <Card className="border-border/80 shadow-xs overflow-hidden bg-card">
        {/* 1. Compact Single-Line Toolbar: [ Scope Type ▾ ] [ Dynamic Scope ▾ ] [ Date Range ▾ ] ........ [ Export PDF ] */}
        <div className="p-2.5 sm:p-3 border-b bg-muted/15">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            {/* Filters */}
            <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-2 flex-1 min-w-0">
              {/* Scope Type */}
              <Select value={scopeType} onValueChange={(val: any) => setScopeType(val)}>
                <SelectTrigger className="h-8 text-xs w-full sm:w-44">
                  <SelectValue placeholder="Scope Type" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All (Agency Consolidated)</SelectItem>
                  <SelectItem value="cash">Cash Account</SelectItem>
                  <SelectItem value="bank">A Specific Bank</SelectItem>
                  <SelectItem value="party">A Specific Party</SelectItem>
                </SelectContent>
              </Select>

              {/* Dynamic Scope Selector: Specific Bank */}
              {scopeType === "bank" && (
                <Select value={selectedAccountId} onValueChange={setSelectedAccountId}>
                  <SelectTrigger className="h-8 text-xs w-full sm:w-40">
                    <SelectValue placeholder="Select Bank" />
                  </SelectTrigger>
                  <SelectContent>
                    {bankAccounts.map((b) => (
                      <SelectItem key={b.id} value={b.id}>
                        {b.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}

              {/* Dynamic Scope Selector: Party Type & Party */}
              {scopeType === "party" && (
                <>
                  <Select value={partyType} onValueChange={(val: any) => setPartyType(val)}>
                    <SelectTrigger className="h-8 text-xs w-full sm:w-28">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="client">Client</SelectItem>
                      <SelectItem value="vendor">Vendor</SelectItem>
                    </SelectContent>
                  </Select>
                  <Select value={selectedPartyId} onValueChange={setSelectedPartyId}>
                    <SelectTrigger className="h-8 text-xs w-full sm:w-44">
                      <SelectValue placeholder="Choose Party" />
                    </SelectTrigger>
                    <SelectContent className="max-h-56">
                      {partyType === "client" &&
                        clients.map((c) => (
                          <SelectItem key={c.id} value={c.id}>
                            {c.name} {c.pnr ? `(${c.pnr})` : ""}
                          </SelectItem>
                        ))}
                      {partyType === "vendor" &&
                        vendors.map((v) => (
                          <SelectItem key={v.id} value={v.id}>
                            {v.name}
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                </>
              )}

              {/* Date Preset */}
              <DateRangeFilter
                value={dateFilter}
                onChange={setDateFilter}
                defaultValue={{ preset: "this_month" }}
                triggerClassName="h-8"
              />
            </div>

            {/* Right: Export PDF & WhatsApp */}
            <div className="flex items-center justify-end gap-1.5 shrink-0">
              <Button
                variant="outline"
                size="sm"
                onClick={handleExportPDF}
                className="h-8 text-xs gap-1.5 font-semibold text-primary hover:text-primary px-3"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export PDF</span>
              </Button>
              <ShareWhatsAppButton
                mode="button"
                onClick={() => {
                  const selectedPartyObj =
                    scopeType === "party"
                      ? (partyType === "client" ? clients : vendors).find(
                          (p: any) => p.id === selectedPartyId
                        )
                      : null;
                  const dateTag = format(new Date(), "yyyyMMdd");
                  openWhatsAppShare({
                    documentLabel: scopeMetadata.title,
                    documentType: "statement",
                    documentNumber: `${dateRange.start || "All"}-to-${dateRange.end || "All"}`,
                    periodLabel: `${dateRange.start || "All"} to ${dateRange.end || "All"}`,
                    closingBalance: totals.closing,
                    defaultPhone: selectedPartyObj?.whatsapp || selectedPartyObj?.phone || "",
                    recipientName: selectedPartyObj?.name || undefined,
                    attachments: [
                      {
                        key: "statement_pdf",
                        label: "Account Statement PDF",
                        fileName: buildCleanDocumentFilename(
                          "Statement",
                          selectedPartyObj?.name || `${scopeType}-${dateTag}`
                        ),
                        defaultChecked: true,
                        buildPdfBytes: async () => {
                          const doc = await buildStatementPdfDoc();
                          return jsPdfDocToUint8Array(doc);
                        },
                      },
                    ],
                  });
                }}
              />
            </div>
          </div>
        </div>

        {/* 2. Simplified Statement Header (Agency name & Statement Period) */}
        <div className="py-2.5 px-3 sm:px-4 border-b bg-muted/5 flex items-center justify-between gap-3">
          <h2 className="text-sm sm:text-base font-bold text-foreground">
            {liveBranding.agencyName || agency?.agency_name || "Agency Statement"}
          </h2>
          <div className="text-right text-xs">
            <span className="text-muted-foreground mr-1.5">Period:</span>
            <span className="font-semibold text-foreground font-mono">
              {dateRange.start} <span className="text-muted-foreground font-normal">to</span> {dateRange.end}
            </span>
          </div>
        </div>

        {/* 3. Compact 4 Summary Boxes */}
        <div className="grid grid-cols-1 min-[375px]:grid-cols-2 md:grid-cols-4 gap-2 sm:gap-2.5 p-2.5 sm:p-3 border-b bg-background">
          <div className="p-2 sm:p-2.5 rounded-md bg-muted/30 border border-border/70">
            <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wide">Opening Balance</p>
            <p className="text-xs sm:text-sm font-bold text-foreground mt-0.5 font-mono">
              PKR {totals.opening.toLocaleString()}
            </p>
          </div>
          <div className="p-2 sm:p-2.5 rounded-md bg-emerald-500/5 border border-emerald-500/20">
            <p className="text-[10px] font-semibold text-emerald-600 uppercase tracking-wide">Total In</p>
            <p className="text-xs sm:text-sm font-bold text-emerald-600 mt-0.5 font-mono">
              +PKR {totals.totDebit.toLocaleString()}
            </p>
          </div>
          <div className="p-2 sm:p-2.5 rounded-md bg-red-500/5 border border-red-500/20">
            <p className="text-[10px] font-semibold text-red-500 uppercase tracking-wide">Total Out</p>
            <p className="text-xs sm:text-sm font-bold text-red-500 mt-0.5 font-mono">
              -PKR {totals.totCredit.toLocaleString()}
            </p>
          </div>
          <div className="p-2 sm:p-2.5 rounded-md bg-primary/5 border border-primary/25">
            <p className="text-[10px] font-bold text-primary uppercase tracking-wide">Closing Balance</p>
            <p className="text-xs sm:text-sm font-black text-primary mt-0.5 font-mono">
              PKR {totals.closing.toLocaleString()}
            </p>
          </div>
        </div>

        {/* 4. Compact Statement Table */}
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-muted/50 border-b text-muted-foreground font-semibold">
              <tr>
                <th className="py-2 px-3 text-left">Date</th>
                <th className="py-2 px-3 text-left">Ref / PNR</th>
                <th className="py-2 px-3 text-left">Description / Particulars</th>
                <th className="py-2 px-3 text-left">Method / Account</th>
                <th className="py-2 px-3 text-right">Debit (PKR)</th>
                <th className="py-2 px-3 text-right">Credit (PKR)</th>
                <th className="py-2 px-3 text-right">Running Balance (PKR)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {/* Opening balance indicator row */}
              <tr className="bg-muted/15 font-semibold text-muted-foreground">
                <td className="py-2 px-3 font-mono">{dateRange.start}</td>
                <td className="py-2 px-3">-</td>
                <td className="py-2 px-3 italic">Opening Balance Brought Forward</td>
                <td className="py-2 px-3">-</td>
                <td className="py-2 px-3 text-right">-</td>
                <td className="py-2 px-3 text-right">-</td>
                <td className="py-2 px-3 text-right font-bold text-foreground">
                  PKR {totals.opening.toLocaleString()}
                </td>
              </tr>

              {statementRows.length > 0 ? (
                statementRows.map((r) => (
                  <tr key={r.id} className="hover:bg-muted/30 transition-colors select-text">
                    <td className="py-2 px-3 font-mono text-muted-foreground whitespace-nowrap">{r.date}</td>
                    <td className="py-2 px-3 font-mono font-bold text-primary whitespace-nowrap">
                      {r.ref && r.ref !== "-" ? <CopyValue value={r.ref} label="reference" /> : "-"}
                    </td>
                    <td className="py-2 px-3 font-medium text-foreground max-w-sm">{r.description}</td>
                    <td className="py-2 px-3 text-muted-foreground whitespace-nowrap">{r.methodOrAccount}</td>
                    <td className="py-2 px-3 text-right font-medium text-emerald-600 whitespace-nowrap">
                      {r.debit > 0 ? (
                        <CopyValue
                          value={r.debit}
                          isAmount={true}
                          displayValue={r.debit.toLocaleString()}
                          label="debit amount"
                        />
                      ) : (
                        "-"
                      )}
                    </td>
                    <td className="py-2 px-3 text-right font-medium text-red-500 whitespace-nowrap">
                      {r.credit > 0 ? (
                        <CopyValue
                          value={r.credit}
                          isAmount={true}
                          displayValue={r.credit.toLocaleString()}
                          label="credit amount"
                        />
                      ) : (
                        "-"
                      )}
                    </td>
                    <td className="py-2 px-3 text-right font-bold font-mono text-foreground whitespace-nowrap">
                      <CopyValue
                        value={r.runningBalance || 0}
                        isAmount={true}
                        displayValue={`PKR ${(r.runningBalance || 0).toLocaleString()}`}
                        label="running balance"
                      />
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={7} className="py-6 px-3 text-center text-muted-foreground italic">
                    No activity found in the selected period.
                  </td>
                </tr>
              )}
            </tbody>
            <tfoot className="bg-muted/40 font-bold border-t">
              <tr>
                <td colSpan={4} className="py-2 px-3 text-right text-xs uppercase text-muted-foreground">
                  Statement Totals & Net Movement:
                </td>
                <td className="py-2 px-3 text-right text-emerald-600 text-xs">
                  PKR {totals.totDebit.toLocaleString()}
                </td>
                <td className="py-2 px-3 text-right text-red-500 text-xs">
                  PKR {totals.totCredit.toLocaleString()}
                </td>
                <td className="py-2 px-3 text-right text-foreground text-sm font-black">
                  PKR {totals.closing.toLocaleString()}
                </td>
              </tr>
            </tfoot>
          </table>
        </CardContent>

        {/* Statement Footer Note */}
        <div className="py-2.5 px-3 sm:px-4 border-t bg-muted/10 flex flex-col sm:flex-row sm:items-center justify-between text-[11px] text-muted-foreground gap-2">
          <span>This is an official computer-generated statement from TAMS Pro single-ledger accounting.</span>
          <span>Page 1 of 1 • All figures in PKR</span>
        </div>
      </Card>

      <ShareWhatsAppDialog
        payload={whatsappPayload}
        onClose={closeWhatsAppShare}
      />
    </div>
  );
}
