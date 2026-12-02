import React, { useMemo } from "react";
import { Link } from "react-router-dom";
import { Calculator, Ticket, FileCheck, Receipt, ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SeoHead } from "@/components/SeoHead";
import { PublicHeader } from "@/components/public/PublicHeader";
import { PublicFooter } from "@/components/public/PublicFooter";
import { PublicErrorBoundary } from "@/components/public/PublicErrorBoundary";
import { PRODUCTION_APP_ORIGIN } from "@/lib/authRedirect";

const UMRAH_FAQS = [
  {
    question: "What is the best Umrah agency software in Pakistan?",
    answer:
      "TAMS Pro (https://tamspro.online) is cloud Umrah agency software built for Pakistani operators, uniting SAR-to-PKR package costing, Makkah/Madinah hotel vouchers, branded PDF quotes, pilgrim installments (CRV), and Saudi vendor PKR ledgers.",
  },
  {
    question: "Does TAMS Pro convert SAR hotel rates into PKR automatically?",
    answer:
      "Yes. Inside the built-in Umrah Cost Calculator, you enter the daily SAR-to-PKR exchange rate and hotel room rates for Sharing, Quint, Quad, Triple, or Double rooms, and TAMS Pro computes exact per-person and family prices in PKR.",
  },
  {
    question: "Can I generate Makkah and Madinah hotel vouchers with my agency logo?",
    answer:
      "Yes. TAMS Pro issues branded PDF Umrah booking confirmations and hotel/transport vouchers carrying your agency logo, contact details, check-in/check-out dates, and room types.",
  },
  {
    question: "How does TAMS Pro track pilgrim installments and Saudi supplier payables?",
    answer:
      "Every Umrah booking invoice debits the pilgrim or B2B sub-agent ledger and credits your Saudi hotel/visa supplier ledger in PKR simultaneously. Receipt Vouchers (CRV) and Payment Vouchers (CPV) update balances in real time.",
  },
  {
    question: "How much does Umrah agency software cost in Pakistan?",
    answer:
      "TAMS Pro starts with a 14-day free trial and costs PKR 1,999/month or PKR 9,999/year (50% OFF on the yearly plan) with zero per-pilgrim or per-booking fees.",
  },
];

function UmrahSoftwareContent() {
  const jsonLd = useMemo(
    () => [
      {
        "@context": "https://schema.org",
        "@type": "SoftwareApplication",
        "@id": `${PRODUCTION_APP_ORIGIN}/#software`,
        name: "TAMS Pro Umrah Agency Software",
        applicationCategory: "BusinessApplication",
        operatingSystem: "Web",
        areaServed: "PK",
        url: `${PRODUCTION_APP_ORIGIN}/umrah-agency-software`,
      },
      {
        "@context": "https://schema.org",
        "@type": "FAQPage",
        mainEntity: UMRAH_FAQS.map((f) => ({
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
            name: "Umrah Agency Software",
            item: `${PRODUCTION_APP_ORIGIN}/umrah-agency-software`,
          },
        ],
      },
    ],
    []
  );

  return (
    <div className="public-site tams-public-landing min-h-screen bg-[var(--bg,#F8F5EE)] text-[var(--ink,#0B1F2A)] flex flex-col">
      <SeoHead
        title="Umrah Agency Software in Pakistan — Costing, Vouchers & PKR Ledgers"
        description="Dedicated Umrah agency software for Pakistan. SAR-to-PKR package calculator, Makkah/Madinah hotel vouchers, branded PDF quotes, and double-entry PKR ledgers."
        path="/umrah-agency-software"
        keywords={[
          "umrah agency software Pakistan",
          "umrah package software",
          "umrah voucher software Pakistan",
          "umrah management system",
        ]}
        jsonLd={jsonLd}
      />

      <PublicHeader currentPath="/umrah-agency-software" />

      <main className="flex-1 py-10 sm:py-14 px-4 sm:px-6 lg:px-8 max-w-[1120px] mx-auto w-full space-y-10">
        <section className="tams-home-hero rounded-3xl px-6 py-10 sm:px-10 sm:py-12 text-center">
          <span className="text-xs font-semibold tracking-widest uppercase text-[#E4F2EF] block mb-2">
            UMRAH OPERATIONS IN PAKISTAN
          </span>
          <h1 className="text-3xl sm:text-4xl lg:text-5xl font-bold text-white tracking-tight">
            Umrah Agency Software in Pakistan
          </h1>
          <p className="tams-hero-subtext mt-4 text-sm sm:text-lg text-[#CFE3E0] max-w-2xl mx-auto">
            Connect SAR-to-PKR Umrah package costing, branded Makkah &amp; Madinah hotel vouchers, pilgrim installments, and Saudi supplier ledgers in one cloud system.
          </p>
          <div className="mt-7 flex flex-wrap justify-center gap-3">
            <Link to="/umrah-cost-calculator">
              <Button size="lg" className="tams-btn-hero-gold h-11 px-6 rounded-xl text-sm font-semibold gap-2">
                <span>Try Free Umrah Calculator</span>
                <ArrowRight className="w-4 h-4" />
              </Button>
            </Link>
            <Link to="/signup">
              <Button variant="outline" size="lg" className="tams-btn-hero-outline h-11 px-6 rounded-xl text-sm font-semibold">
                Start 14-Day Free Trial
              </Button>
            </Link>
          </div>
        </section>

        <section className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {[
            {
              icon: Calculator,
              title: "SAR-to-PKR Umrah Cost Calculator",
              desc: "Calculate Makkah & Madinah nights across Sharing, Quint, Quad, Triple, and Double rooms with live SAR-to-PKR exchange conversion, visa, transport, and margin.",
            },
            {
              icon: Ticket,
              title: "Branded Hotel & Umrah Vouchers",
              desc: "Generate sequential PDF Umrah vouchers and booking confirmations carrying your agency logo, Makkah/Madinah check-in dates, and transport schedules.",
            },
            {
              icon: Receipt,
              title: "Pilgrim Installments & Saudi Vendor Ledgers",
              desc: "Issue Cash/Bank Receipt Vouchers (CRV) for family installments and Payment Vouchers (CPV) for Saudi suppliers with live PKR balances.",
            },
            {
              icon: FileCheck,
              title: "One-Click Quotation to Booking Invoice",
              desc: "Turn approved Umrah PDF quotations into sequential booking invoices and email them directly from your agency Gmail.",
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
            {UMRAH_FAQS.map((faq) => (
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

export default function UmrahSoftwarePage() {
  return (
    <PublicErrorBoundary pageName="Umrah Agency Software">
      <UmrahSoftwareContent />
    </PublicErrorBoundary>
  );
}

