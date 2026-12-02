import React, { useMemo } from "react";
import { Link } from "react-router-dom";
import { Plane, FileCheck, RefreshCw, Bell, ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SeoHead } from "@/components/SeoHead";
import { PublicHeader } from "@/components/public/PublicHeader";
import { PublicFooter } from "@/components/public/PublicFooter";
import { PublicErrorBoundary } from "@/components/public/PublicErrorBoundary";
import { PRODUCTION_APP_ORIGIN } from "@/lib/authRedirect";

const TICKETING_FAQS = [
  {
    question: "What ticketing fields can Pakistani agents record in TAMS Pro?",
    answer:
      "TAMS Pro Booking Invoices capture passenger name, passport/CNIC, PNR, 13-digit ticket number, airline, travel sector, departure and return dates, client selling price in PKR, consolidator payable in PKR, and net profit.",
  },
  {
    question: "Does TAMS Pro support PIA, Airblue, SereneAir, and international airlines?",
    answer:
      "Yes. TAMS Pro supports domestic Pakistani carriers (PIA, Airblue, SereneAir, Fly Jinnah) and international airlines (Saudia, Emirates, Qatar Airways, Etihad, Turkish Airlines) with airline logos on booking confirmations.",
  },
  {
    question: "How are ticket refunds and voids handled?",
    answer:
      "The dedicated Refunds & Voids tab links directly to the original ticket invoice, tracks supplier refund recovery and cancellation charges, and automatically adjusts both client and consolidator PKR ledgers.",
  },
  {
    question: "Can I manage B2B sub-agents and consolidators on credit?",
    answer:
      "Yes. Parties can be classified as Client, Vendor, or Both with credit limits, running PKR balances, and instant PDF account statements.",
  },
  {
    question: "How fast can I find an old PNR or ticket number?",
    answer:
      "Global search across Invoices, Vouchers, Refunds, and Reports lets you locate any booking in seconds by PNR, ticket number, invoice number, or passenger name.",
  },
];

function TicketingSoftwareContent() {
  const jsonLd = useMemo(
    () => [
      {
        "@context": "https://schema.org",
        "@type": "SoftwareApplication",
        "@id": `${PRODUCTION_APP_ORIGIN}/#software`,
        name: "TAMS Pro Airline Ticketing Software",
        applicationCategory: "BusinessApplication",
        operatingSystem: "Web",
        areaServed: "PK",
        url: `${PRODUCTION_APP_ORIGIN}/airline-ticketing-software`,
      },
      {
        "@context": "https://schema.org",
        "@type": "FAQPage",
        mainEntity: TICKETING_FAQS.map((f) => ({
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
            name: "Airline Ticketing Software",
            item: `${PRODUCTION_APP_ORIGIN}/airline-ticketing-software`,
          },
        ],
      },
    ],
    []
  );

  return (
    <div className="public-site tams-public-landing min-h-screen bg-[var(--bg,#F8F5EE)] text-[var(--ink,#0B1F2A)] flex flex-col">
      <SeoHead
        title="Airline Ticketing Software in Pakistan — PNR, Invoices & Refunds"
        description="Cloud airline ticketing software for Pakistani travel agents. Track PNR, 13-digit ticket numbers, consolidator payables, refunds, voids, and PKR invoices."
        path="/airline-ticketing-software"
        keywords={[
          "airline ticketing software Pakistan",
          "ticketing agency software",
          "PNR invoice software Pakistan",
          "travel agent billing software",
        ]}
        jsonLd={jsonLd}
      />

      <PublicHeader currentPath="/airline-ticketing-software" />

      <main className="flex-1 py-10 sm:py-14 px-4 sm:px-6 lg:px-8 max-w-[1120px] mx-auto w-full space-y-10">
        <section className="tams-home-hero rounded-3xl px-6 py-10 sm:px-10 sm:py-12 text-center">
          <span className="text-xs font-semibold tracking-widest uppercase text-[#E4F2EF] block mb-2">
            AIRLINE TICKETING DESK IN PAKISTAN
          </span>
          <h1 className="text-3xl sm:text-4xl lg:text-5xl font-bold text-white tracking-tight">
            Airline Ticketing Software for Pakistani Travel Agents
          </h1>
          <p className="tams-hero-subtext mt-4 text-sm sm:text-lg text-[#CFE3E0] max-w-2xl mx-auto">
            Record PNRs, 13-digit ticket numbers, sectors, consolidator payables, refunds, and branded PDF ticket invoices with automated PKR ledgers.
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
              icon: Plane,
              title: "PNR & 13-Digit Ticket Invoicing",
              desc: "Capture passenger name, passport/CNIC, PNR, ticket number, airline, sector, selling price, and consolidator payable in one screen.",
            },
            {
              icon: FileCheck,
              title: "Branded PDF E-Ticket Confirmations & Invoices",
              desc: "Issue sequential PDF invoices and airline-branded booking confirmations and send them via your agency Gmail.",
            },
            {
              icon: RefreshCw,
              title: "Structured Refunds & Voids Register",
              desc: "Process ticket voids and partial refunds without breaking client receivables or consolidator payable balances.",
            },
            {
              icon: Bell,
              title: "Flight Departure & Overdue Alerts",
              desc: "Automatic reminders before upcoming passenger departures and overdue sub-agent credit recoveries.",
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
            {TICKETING_FAQS.map((faq) => (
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

export default function TicketingSoftwarePage() {
  return (
    <PublicErrorBoundary pageName="Airline Ticketing Software">
      <TicketingSoftwareContent />
    </PublicErrorBoundary>
  );
}

