import React from "react";
import { Link } from "react-router-dom";
import {
  LayoutDashboard,
  CalendarCheck,
  Stamp,
  Ticket,
  Users,
  Wallet,
  FileText,
  Calculator,
  FileCheck,
  Bell,
  ArrowRight,
  LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { SeoHead } from "@/components/SeoHead";
import { PublicHeader } from "@/components/public/PublicHeader";
import { PublicFooter } from "@/components/public/PublicFooter";
import { PublicErrorBoundary } from "@/components/public/PublicErrorBoundary";
import { Tile } from "@/components/public/Tile";
import { PRODUCTION_APP_ORIGIN } from "@/lib/authRedirect";

interface FeatureDef {
  id: string;
  title: string;
  caption: string;
  details: string;
  icon: LucideIcon;
}

const FEATURES_DATA: FeatureDef[] = [
  {
    id: "dashboard",
    title: "Dashboard",
    caption: "Business overview",
    details:
      "Monitor live PKR invoiced sales, net agency profit, client receivables, vendor payables, and Cash/Bank positions across your entire agency.",
    icon: LayoutDashboard,
  },
  {
    id: "bookings",
    title: "Bookings",
    caption: "Tickets, Umrah and more",
    details:
      "Record airline tickets (PNR, 13-digit ticket number, sector, airline), Umrah packages, visas, hotels, transport, and insurance with automatic double-entry posting.",
    icon: CalendarCheck,
  },
  {
    id: "visas",
    title: "Visas",
    caption: "Visa applications and tracking",
    details:
      "Track Saudi Umrah, UAE, Schengen, and visit visa applications with embassy submission status, expiry dates, and departure reminders.",
    icon: Stamp,
  },
  {
    id: "vouchers",
    title: "Vouchers",
    caption: "Umrah, hotel, ticket",
    details:
      "Issue sequential Cash/Bank Receipt Vouchers (CRV), Payment Vouchers (CPV), and branded Makkah/Madinah Umrah & hotel confirmation vouchers.",
    icon: Ticket,
  },
  {
    id: "parties",
    title: "Parties",
    caption: "Clients and vendors",
    details:
      "Manage unlimited walk-in clients, corporate accounts, B2B sub-agents (Both role), and consolidator suppliers with live running PKR debit/credit ledgers.",
    icon: Users,
  },
  {
    id: "expenses",
    title: "Expenses",
    caption: "Linked to accounts",
    details:
      "Log office rent, staff salaries, utilities, and daily operating expenses directly against Cash or registered Pakistani bank accounts.",
    icon: Wallet,
  },
  {
    id: "quotes",
    title: "Queries & Quotes",
    caption: "Convert to booking",
    details:
      "Capture walk-in, phone, and WhatsApp inquiries, send multi-option branded PDF quotations, and convert approved quotes into booking invoices in one click.",
    icon: FileText,
  },
  {
    id: "umrah-calculator",
    title: "Umrah Calculator",
    caption: "SAR to PKR costing",
    details:
      "Price Makkah and Madinah hotels across Sharing, Quint, Quad, Triple, and Double rooms with live SAR-to-PKR exchange conversion, visa, transport, and margin.",
    icon: Calculator,
  },
  {
    id: "invoices",
    title: "PDF Invoices",
    caption: "Branded documents",
    details:
      "Generate sequential branded PDF invoices, vouchers, and statements with your agency logo and send them directly from your connected agency Gmail.",
    icon: FileCheck,
  },
  {
    id: "notifications",
    title: "Notifications",
    caption: "Reminders and alerts",
    details:
      "Automated alerts for upcoming flight and Umrah departures, overdue client invoices (0–30, 31–60, 61–90, 90+ days), and vendor payable due dates.",
    icon: Bell,
  },
];

function FeaturesPageContent() {
  const featuresJsonLd = [
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        {
          "@type": "ListItem",
          position: 1,
          name: "Home",
          item: `${PRODUCTION_APP_ORIGIN}/`,
        },
        {
          "@type": "ListItem",
          position: 2,
          name: "Features",
          item: `${PRODUCTION_APP_ORIGIN}/features`,
        },
      ],
    },
    {
      "@context": "https://schema.org",
      "@type": "ItemList",
      name: "TAMS Pro Travel Agency Management Features",
      itemListElement: FEATURES_DATA.map((feature, index) => ({
        "@type": "ListItem",
        position: index + 1,
        name: feature.title,
        description: feature.caption,
      })),
    },
  ];

  return (
    <div className="public-site tams-public-landing min-h-screen bg-[var(--bg,#F8F5EE)] text-[var(--ink,#0B1F2A)] flex flex-col">
      <SeoHead
        title="Features — TAMS Pro Travel Agency Management System"
        description="Explore TAMS Pro operational modules for Pakistani travel agencies: bookings, visas, vouchers, parties, expenses, Umrah calculator, and branded invoices."
        path="/features"
        jsonLd={featuresJsonLd}
      />

      <PublicHeader currentPath="/features" />

      <main className="flex-1 py-12 sm:py-16 px-4 sm:px-6 lg:px-8 max-w-[1200px] mx-auto w-full flex flex-col justify-between gap-10">
        {/* Top Heading */}
        <div className="text-center">
          <h1 className="text-3xl sm:text-4xl lg:text-5xl font-bold text-[var(--ink,#0B1F2A)] tracking-tight">
            Everything your agency needs
          </h1>
        </div>

        {/* 10 Equal Tiles Grid: grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 */}
        <div className="tams-features-grid tams-grid-gap grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
          {FEATURES_DATA.map((feature) => (
            <a key={feature.id} href={`#module-${feature.id}`} className="block rounded-2xl">
              <Tile
                icon={feature.icon}
                title={feature.title}
                caption={feature.caption}
                noTruncate
                className="h-[144px] sm:h-[152px] p-5"
              />
            </a>
          ))}
        </div>

        {/* Detailed Module Specifications for Pakistani Travel Agencies */}
        <section aria-labelledby="features-breakdown-heading" className="space-y-5">
          <div className="text-center max-w-2xl mx-auto">
            <span className="text-xs font-semibold tracking-widest uppercase text-[var(--primary,#0F5C63)] block mb-1">
              PAKISTAN TRAVEL AGENCY WORKFLOWS
            </span>
            <h2
              id="features-breakdown-heading"
              className="text-2xl sm:text-3xl font-bold text-[var(--ink,#0B1F2A)] tracking-tight"
            >
              Every module built around PKR accounting &amp; Umrah operations
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {FEATURES_DATA.map((feature) => {
              const Icon = feature.icon;
              return (
                <article
                  key={feature.id}
                  id={`module-${feature.id}`}
                  className="tams-card rounded-2xl bg-[var(--card,#FFFFFF)] p-5 flex items-start gap-4"
                >
                  <div className="w-10 h-10 rounded-xl bg-[var(--tint,#E4F2EF)] border border-[var(--border,#E5E0D3)] text-[var(--primary,#0F5C63)] flex items-center justify-center shrink-0">
                    <Icon className="w-5 h-5" strokeWidth={1.75} />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-[var(--ink,#0B1F2A)]">{feature.title}</h3>
                    <p className="mt-1 text-xs sm:text-sm text-[var(--body,#4A5A63)] leading-relaxed">
                      {feature.details}
                    </p>
                  </div>
                </article>
              );
            })}
          </div>

          <div className="tams-card rounded-2xl bg-[var(--card,#FFFFFF)] p-5 sm:p-6 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs sm:text-sm text-[var(--body,#4A5A63)]">
              <strong className="text-[var(--ink,#0B1F2A)]">Explore specialized guides:</strong>{" "}
              <Link to="/umrah-cost-calculator" className="text-[var(--primary,#0F5C63)] font-semibold hover:underline">
                Free Umrah Cost Calculator
              </Link>{" "}
              ·{" "}
              <Link to="/umrah-agency-software" className="text-[var(--primary,#0F5C63)] font-semibold hover:underline">
                Umrah Agency Software
              </Link>{" "}
              ·{" "}
              <Link to="/airline-ticketing-software" className="text-[var(--primary,#0F5C63)] font-semibold hover:underline">
                Airline Ticketing Software
              </Link>{" "}
              ·{" "}
              <Link to="/travel-agency-accounting-software" className="text-[var(--primary,#0F5C63)] font-semibold hover:underline">
                PKR Accounting Software
              </Link>
            </div>
            <Link
              to="/pricing"
              className="text-xs sm:text-sm font-semibold text-[var(--primary,#0F5C63)] hover:underline shrink-0"
            >
              See PKR Pricing &rarr;
            </Link>
          </div>
        </section>

        {/* Centered CTA Row below grid */}
        <div className="pt-2 text-center flex flex-wrap items-center justify-center gap-3.5 w-full sm:w-auto">
          <Link to="/login" className="w-full sm:w-auto">
            <Button
              size="lg"
              className="tams-btn-primary w-full sm:w-auto h-11 px-6 rounded-xl text-sm font-semibold gap-2 bg-[var(--primary,#0F5C63)] text-white hover:bg-[var(--primary-hover,#0B4A50)] shadow-sm group"
            >
              <span>Login</span>
              <ArrowRight className="w-4 h-4 text-[#E4F2EF] group-hover:translate-x-0.5 group-hover:transition-transform group-hover:duration-200" strokeWidth={1.75} />
            </Button>
          </Link>

          <Link to="/signup" className="w-full sm:w-auto">
            <Button
              variant="outline"
              size="lg"
              className="tams-btn-secondary w-full sm:w-auto h-11 px-6 rounded-xl text-sm font-semibold bg-[var(--card,#FFFFFF)] border border-[var(--border,#E5E0D3)] text-[var(--ink,#0B1F2A)]"
            >
              Sign Up Free
            </Button>
          </Link>
        </div>
      </main>

      <PublicFooter compact />
    </div>
  );
}

export default function FeaturesPage() {
  return (
    <PublicErrorBoundary pageName="Features">
      <FeaturesPageContent />
    </PublicErrorBoundary>
  );
}
