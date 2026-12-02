import React, { useMemo } from "react";
import { Link } from "react-router-dom";
import { Receipt, Users, BarChart3, ShieldCheck, ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SeoHead } from "@/components/SeoHead";
import { PublicHeader } from "@/components/public/PublicHeader";
import { PublicFooter } from "@/components/public/PublicFooter";
import { PublicErrorBoundary } from "@/components/public/PublicErrorBoundary";
import { PRODUCTION_APP_ORIGIN } from "@/lib/authRedirect";

const ACCOUNTING_FAQS = [
  {
    question: "How does double-entry PKR accounting work in TAMS Pro?",
    answer:
      "Every Booking Invoice automatically posts a debit to the Client receivable ledger, a credit to the Vendor payable ledger, and records your net profit in PKR—eliminating manual triple-entry registers.",
  },
  {
    question: "Can a party be both a client and a vendor (B2B sub-agent)?",
    answer:
      "Yes. Assign the party type 'Both' in Clients & Vendors so tickets bought from and sold to the same partner agency net cleanly into a single chronological PKR statement.",
  },
  {
    question: "Does TAMS Pro track Cash and Pakistani bank accounts separately?",
    answer:
      "Yes. Register all agency bank accounts (e.g., Meezan, HBL, UBL, Alfalah, MCB) alongside Cash. Every Receipt Voucher (CRV), Payment Voucher (CPV), and Operating Expense updates the exact bank or cash balance.",
  },
  {
    question: "Which financial reports are included?",
    answer:
      "TAMS Pro includes the Daily Day Book, Party Account Statements with 0–30/31–60/61–90/90+ overdue aging filters, Booking-Wise Profit Report, and Profit & Loss (P&L) Income Statement.",
  },
  {
    question: "Can I export ledgers and statements to PDF and Excel?",
    answer:
      "Yes. Export branded PDF Account Statements for any client or supplier, plus Excel and JSON workspace backups anytime.",
  },
];

function AccountingSoftwareContent() {
  const jsonLd = useMemo(
    () => [
      {
        "@context": "https://schema.org",
        "@type": "SoftwareApplication",
        "@id": `${PRODUCTION_APP_ORIGIN}/#software`,
        name: "TAMS Pro Travel Agency Accounting Software",
        applicationCategory: "BusinessApplication",
        operatingSystem: "Web",
        areaServed: "PK",
        url: `${PRODUCTION_APP_ORIGIN}/travel-agency-accounting-software`,
      },
      {
        "@context": "https://schema.org",
        "@type": "FAQPage",
        mainEntity: ACCOUNTING_FAQS.map((f) => ({
          "@type": "Question",
          name: f.question,
          acceptedAnswer: { "@type": "Answer", text: f.answer },
        })),
      },
      {
        "@context": "https://schema.org",
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Home", item: `${PRODUCTION_APP_ORIGIN}/` },
          {
            "@type": "ListItem",
            position: 2,
            name: "Travel Agency Accounting Software",
            item: `${PRODUCTION_APP_ORIGIN}/travel-agency-accounting-software`,
          },
        ],
      },
    ],
    []
  );

  return (
    <div className="public-site tams-public-landing min-h-screen bg-[var(--bg,#F8F5EE)] text-[var(--ink,#0B1F2A)] flex flex-col">
      <SeoHead
        title="Travel Agency Accounting & Khata Software in Pakistan — TAMS Pro"
        description="Automated double-entry PKR accounting software for Pakistani travel agencies. Client & vendor ledgers, B2B sub-agents, Pakistani banks, aging & P&L reports."
        path="/travel-agency-accounting-software"
        keywords={[
          "travel agency accounting software Pakistan",
          "travel agent khata software",
          "client vendor ledger PKR",
          "travel agency P&L software",
        ]}
        jsonLd={jsonLd}
      />

      <PublicHeader currentPath="/travel-agency-accounting-software" />

      <main className="flex-1 py-10 sm:py-14 px-4 sm:px-6 lg:px-8 max-w-[1120px] mx-auto w-full space-y-10">
        <section className="tams-home-hero rounded-3xl px-6 py-10 sm:px-10 sm:py-12 text-center">
          <span className="text-xs font-semibold tracking-widest uppercase text-[#E4F2EF] block mb-2">
            PKR DOUBLE-ENTRY ACCOUNTING
          </span>
          <h1 className="text-3xl sm:text-4xl lg:text-5xl font-bold text-white tracking-tight">
            Travel Agency Accounting &amp; Ledger Software in Pakistan
          </h1>
          <p className="tams-hero-subtext mt-4 text-sm sm:text-lg text-[#CFE3E0] max-w-2xl mx-auto">
            Replace manual paper khatas and broken Excel sheets with automated PKR client, sub-agent, and vendor ledgers, CRV/CPV vouchers, and P&amp;L reports.
          </p>
          <div className="mt-7 flex flex-wrap justify-center gap-3">
            <Link to="/signup">
              <Button size="lg" className="tams-btn-hero-gold h-11 px-6 rounded-xl text-sm font-semibold gap-2">
                <span>Start 14-Day Free Trial</span>
                <ArrowRight className="w-4 h-4" />
              </Button>
            </Link>
            <Link to="/pricing">
              <Button variant="outline" size="lg" className="tams-btn-hero-outline h-11 px-6 rounded-xl text-sm font-semibold">
                View PKR Pricing
              </Button>
            </Link>
          </div>
        </section>

        <section className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {[
            {
              icon: Users,
              title: "Client, Vendor & Both (B2B) Ledgers",
              desc: "Track live PKR debit and credit balances for walk-in clients, corporate accounts, sub-agents, and airline/Umrah suppliers in one register.",
            },
            {
              icon: Receipt,
              title: "CRV & CPV Vouchers + Bank Accounts",
              desc: "Record Cash, Bank Transfer, Cheque, and Online Deposit receipts and payments linked directly to registered Pakistani bank accounts.",
            },
            {
              icon: BarChart3,
              title: "Day Book, Overdue Aging & P&L",
              desc: "View Daily Money In/Out, 0–30 / 31–60 / 61–90 / 90+ day aging buckets, booking-wise profit, and clean Profit & Loss statements.",
            },
            {
              icon: ShieldCheck,
              title: "Strict RLS Isolation & Audit Trail",
              desc: "Protect passenger lists, supplier rates, and cash logs with PostgreSQL Row-Level Security and document edit history.",
            },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <article key={item.title} className="tams-card rounded-2xl bg-[var(--card,#FFFFFF)] p-6 space-y-2.5">
                <div className="w-10 h-10 rounded-xl bg-[var(--tint,#E4F2EF)] text-[var(--primary,#0F5C63)] flex items-center justify-center">
                  <Icon className="w-5 h-5" />
                </div>
                <h2 className="text-lg font-bold text-[var(--ink,#0B1F2A)]">{item.title}</h2>
                <p className="text-sm text-[var(--body,#4A5A63)] leading-relaxed">{item.desc}</p>
              </article>
            );
          })}
        </section>

        <section className="space-y-4">
          <h2 className="text-xl sm:text-2xl font-bold text-[var(--ink,#0B1F2A)]">
            Frequently Asked Questions
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {ACCOUNTING_FAQS.map((faq) => (
              <article key={faq.question} className="tams-card rounded-2xl bg-[var(--card,#FFFFFF)] p-5">
                <h3 className="text-sm sm:text-base font-bold text-[var(--ink,#0B1F2A)]">{faq.question}</h3>
                <p className="mt-1.5 text-xs sm:text-sm text-[var(--body,#4A5A63)] leading-relaxed">{faq.answer}</p>
              </article>
            ))}
          </div>
        </section>
      </main>

      <PublicFooter />
    </div>
  );
}

export default function AccountingSoftwarePage() {
  return (
    <PublicErrorBoundary pageName="Travel Agency Accounting Software">
      <AccountingSoftwareContent />
    </PublicErrorBoundary>
  );
}

