import React, { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Calculator, Copy, Check, ArrowRight, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SeoHead } from "@/components/SeoHead";
import { PublicHeader } from "@/components/public/PublicHeader";
import { PublicFooter } from "@/components/public/PublicFooter";
import { PublicErrorBoundary } from "@/components/public/PublicErrorBoundary";
import { PRODUCTION_APP_ORIGIN } from "@/lib/authRedirect";

type RoomType = "sharing" | "quint" | "quad" | "triple" | "double";

const ROOM_DIVISORS: Record<RoomType, { label: string; divisor: number }> = {
  sharing: { label: "Sharing (5 beds)", divisor: 5 },
  quint: { label: "Quint (5 beds)", divisor: 5 },
  quad: { label: "Quad (4 beds)", divisor: 4 },
  triple: { label: "Triple (3 beds)", divisor: 3 },
  double: { label: "Double (2 beds)", divisor: 2 },
};

const CALCULATOR_FAQS = [
  {
    question: "How is a SAR-to-PKR Umrah package price calculated in Pakistan?",
    answer:
      "Divide each Makkah and Madinah hotel nightly room rate (SAR) by the room capacity (5 for Sharing/Quint, 4 for Quad, 3 for Triple, 2 for Double), multiply by nights, add Saudi visa, transport, and ziyarat in SAR, multiply the SAR total by the live SAR-to-PKR exchange rate, and add return airfare plus agency margin in PKR.",
  },
  {
    question: "Is this online Umrah Cost Calculator free to use?",
    answer:
      "Yes. Any Pakistani travel or Umrah agent can use this SAR-to-PKR Umrah Cost Calculator free with zero login required, and copy a formatted WhatsApp quote in one click.",
  },
  {
    question: "How do I convert an Umrah calculation into a branded PDF quotation?",
    answer:
      "Inside TAMS Pro (/app/umrah-calculator), the built-in Umrah Cost Calculator exports branded PDF breakdowns with your agency logo and converts directly into formal client quotations and booking invoices.",
  },
  {
    question: "Which room sharing types are supported?",
    answer:
      "The calculator supports Sharing (5), Quint (5), Quad (4), Triple (3), and Double (2) room categories for both Makkah and Madinah hotels.",
  },
  {
    question: "Does TAMS Pro track Saudi vendor payables and pilgrim installments?",
    answer:
      "Yes. Once an Umrah quote becomes a booking inside TAMS Pro, it automatically posts pilgrim receivables and Saudi supplier payables to your double-entry PKR ledgers.",
  },
];

function formatNumber(n: number): string {
  return Math.round(n).toLocaleString("en-PK");
}

function PublicUmrahCalculatorContent() {
  const [sarRate, setSarRate] = useState(74.5);
  const [roomType, setRoomType] = useState<RoomType>("quad");
  const [makkahNights, setMakkahNights] = useState(7);
  const [makkahRateSar, setMakkahRateSar] = useState(400);
  const [madinahNights, setMadinahNights] = useState(7);
  const [madinahRateSar, setMadinahRateSar] = useState(320);
  const [visaSar, setVisaSar] = useState(550);
  const [transportSar, setTransportSar] = useState(150);
  const [ticketPkr, setTicketPkr] = useState(145000);
  const [marginPkr, setMarginPkr] = useState(15000);
  const [adults, setAdults] = useState(4);
  const [copied, setCopied] = useState(false);

  const calc = useMemo(() => {
    const divisor = ROOM_DIVISORS[roomType].divisor;
    const safeRate = Math.max(0, Number(sarRate) || 0);
    const safeAdults = Math.max(1, Math.floor(Number(adults) || 1));

    const makkahPerPersonSar = (Math.max(0, makkahNights) * Math.max(0, makkahRateSar)) / divisor;
    const madinahPerPersonSar = (Math.max(0, madinahNights) * Math.max(0, madinahRateSar)) / divisor;
    const hotelPerPersonSar = makkahPerPersonSar + madinahPerPersonSar;
    const landTotalSar = hotelPerPersonSar + Math.max(0, visaSar) + Math.max(0, transportSar);
    const landTotalPkr = landTotalSar * safeRate;
    const costPerPersonPkr = landTotalPkr + Math.max(0, ticketPkr);
    const sellingPerPersonPkr = costPerPersonPkr + Math.max(0, marginPkr);
    const totalGroupPkr = sellingPerPersonPkr * safeAdults;
    const totalProfitPkr = Math.max(0, marginPkr) * safeAdults;

    return {
      hotelPerPersonSar,
      landTotalSar,
      landTotalPkr,
      costPerPersonPkr,
      sellingPerPersonPkr,
      totalGroupPkr,
      totalProfitPkr,
      safeAdults,
    };
  }, [
    sarRate,
    roomType,
    makkahNights,
    makkahRateSar,
    madinahNights,
    madinahRateSar,
    visaSar,
    transportSar,
    ticketPkr,
    marginPkr,
    adults,
  ]);

  const handleReset = () => {
    setSarRate(74.5);
    setRoomType("quad");
    setMakkahNights(7);
    setMakkahRateSar(400);
    setMadinahNights(7);
    setMadinahRateSar(320);
    setVisaSar(550);
    setTransportSar(150);
    setTicketPkr(145000);
    setMarginPkr(15000);
    setAdults(4);
  };

  const handleCopyQuote = async () => {
    const summary = [
      `Umrah Package Estimate (${ROOM_DIVISORS[roomType].label})`,
      `Makkah: ${makkahNights} nights | Madinah: ${madinahNights} nights`,
      `Per Person Price: PKR ${formatNumber(calc.sellingPerPersonPkr)}`,
      `Total for ${calc.safeAdults} Adults: PKR ${formatNumber(calc.totalGroupPkr)}`,
      `Includes Visa, Transport, Hotels & Return Ticket`,
      `Calculated via TAMS Pro (https://tamspro.online/umrah-cost-calculator)`,
    ].join("\n");

    try {
      await navigator.clipboard.writeText(summary);
      setCopied(true);
      toast.success("WhatsApp quote copied to clipboard");
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Could not copy automatically");
    }
  };

  const jsonLd = useMemo(
    () => [
      {
        "@context": "https://schema.org",
        "@type": "WebApplication",
        name: "TAMS Pro Free SAR-to-PKR Umrah Cost Calculator",
        url: `${PRODUCTION_APP_ORIGIN}/umrah-cost-calculator`,
        applicationCategory: "BusinessApplication",
        operatingSystem: "Web",
        inLanguage: "en-PK",
        areaServed: "PK",
        offers: { "@type": "Offer", price: "0", priceCurrency: "PKR" },
      },
      {
        "@context": "https://schema.org",
        "@type": "FAQPage",
        mainEntity: CALCULATOR_FAQS.map((item) => ({
          "@type": "Question",
          name: item.question,
          acceptedAnswer: { "@type": "Answer", text: item.answer },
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
            name: "Umrah Cost Calculator",
            item: `${PRODUCTION_APP_ORIGIN}/umrah-cost-calculator`,
          },
        ],
      },
    ],
    []
  );

  return (
    <div className="public-site tams-public-landing min-h-screen bg-[var(--bg,#F8F5EE)] text-[var(--ink,#0B1F2A)] flex flex-col">
      <SeoHead
        title="Free SAR to PKR Umrah Cost Calculator Pakistan — TAMS Pro"
        description="Free online SAR-to-PKR Umrah Cost Calculator for Pakistani travel agents. Price Makkah & Madinah hotels (Sharing, Quint, Quad, Triple, Double), visa & flights."
        path="/umrah-cost-calculator"
        keywords={[
          "umrah cost calculator Pakistan",
          "SAR to PKR umrah calculator",
          "umrah package price calculator",
          "umrah calculator online free",
        ]}
        jsonLd={jsonLd}
      />

      <PublicHeader currentPath="/umrah-cost-calculator" />

      <main className="flex-1 py-10 sm:py-14 px-4 sm:px-6 lg:px-8 max-w-[1120px] mx-auto w-full space-y-10">
        <div className="text-center max-w-3xl mx-auto">
          <div className="w-12 h-12 rounded-2xl bg-[var(--tint,#E4F2EF)] border border-[var(--border,#E5E0D3)] text-[var(--primary,#0F5C63)] flex items-center justify-center mx-auto mb-4 shadow-xs">
            <Calculator className="w-5 h-5" strokeWidth={1.75} />
          </div>
          <span className="text-xs font-semibold tracking-widest uppercase text-[var(--primary,#0F5C63)] block mb-2">
            FREE PAKISTAN UMRAH TOOL
          </span>
          <h1 className="text-3xl sm:text-4xl font-bold text-[var(--ink,#0B1F2A)] tracking-tight">
            Free SAR-to-PKR Umrah Cost Calculator
          </h1>
          <p className="mt-3 text-sm sm:text-base text-[var(--body,#4A5A63)] leading-relaxed">
            Instantly calculate per-person and family Umrah package prices in PKR for Sharing, Quint, Quad, Triple, and Double rooms—no login required.
          </p>
        </div>

        {/* Interactive Calculator */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-7 tams-card rounded-2xl bg-[var(--card,#FFFFFF)] p-6 space-y-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-lg font-bold text-[var(--ink,#0B1F2A)]">Package Inputs</h2>
              <button
                type="button"
                onClick={handleReset}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--primary,#0F5C63)] hover:underline"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset defaults</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <Label htmlFor="sar-rate">SAR to PKR Rate</Label>
                <Input
                  id="sar-rate"
                  type="number"
                  step="0.1"
                  value={sarRate}
                  onChange={(e) => setSarRate(Number(e.target.value))}
                  className="mt-1"
                />
              </div>
              <div>
                <Label htmlFor="room-type">Room Sharing Type</Label>
                <select
                  id="room-type"
                  value={roomType}
                  onChange={(e) => setRoomType(e.target.value as RoomType)}
                  className="mt-1 w-full h-10 rounded-md border border-input bg-background px-3 py-2 text-sm"
                >
                  {Object.entries(ROOM_DIVISORS).map(([key, info]) => (
                    <option key={key} value={key}>
                      {info.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <Label htmlFor="makkah-nights">Makkah Hotel Nights</Label>
                <Input
                  id="makkah-nights"
                  type="number"
                  value={makkahNights}
                  onChange={(e) => setMakkahNights(Number(e.target.value))}
                  className="mt-1"
                />
              </div>
              <div>
                <Label htmlFor="makkah-rate">Makkah Room Rate / Night (SAR)</Label>
                <Input
                  id="makkah-rate"
                  type="number"
                  value={makkahRateSar}
                  onChange={(e) => setMakkahRateSar(Number(e.target.value))}
                  className="mt-1"
                />
              </div>
              <div>
                <Label htmlFor="madinah-nights">Madinah Hotel Nights</Label>
                <Input
                  id="madinah-nights"
                  type="number"
                  value={madinahNights}
                  onChange={(e) => setMadinahNights(Number(e.target.value))}
                  className="mt-1"
                />
              </div>
              <div>
                <Label htmlFor="madinah-rate">Madinah Room Rate / Night (SAR)</Label>
                <Input
                  id="madinah-rate"
                  type="number"
                  value={madinahRateSar}
                  onChange={(e) => setMadinahRateSar(Number(e.target.value))}
                  className="mt-1"
                />
              </div>
              <div>
                <Label htmlFor="visa-sar">Saudi Visa (SAR / person)</Label>
                <Input
                  id="visa-sar"
                  type="number"
                  value={visaSar}
                  onChange={(e) => setVisaSar(Number(e.target.value))}
                  className="mt-1"
                />
              </div>
              <div>
                <Label htmlFor="transport-sar">Transport &amp; Ziyarat (SAR / person)</Label>
                <Input
                  id="transport-sar"
                  type="number"
                  value={transportSar}
                  onChange={(e) => setTransportSar(Number(e.target.value))}
                  className="mt-1"
                />
              </div>
              <div>
                <Label htmlFor="ticket-pkr">Return Air Ticket (PKR / person)</Label>
                <Input
                  id="ticket-pkr"
                  type="number"
                  value={ticketPkr}
                  onChange={(e) => setTicketPkr(Number(e.target.value))}
                  className="mt-1"
                />
              </div>
              <div>
                <Label htmlFor="margin-pkr">Agency Margin (PKR / person)</Label>
                <Input
                  id="margin-pkr"
                  type="number"
                  value={marginPkr}
                  onChange={(e) => setMarginPkr(Number(e.target.value))}
                  className="mt-1"
                />
              </div>
              <div className="sm:col-span-2">
                <Label htmlFor="adults-count">Number of Adults / Pilgrims</Label>
                <Input
                  id="adults-count"
                  type="number"
                  min={1}
                  value={adults}
                  onChange={(e) => setAdults(Number(e.target.value))}
                  className="mt-1"
                />
              </div>
            </div>
          </div>

          <div className="lg:col-span-5 tams-card rounded-2xl bg-[var(--card,#FFFFFF)] p-6 space-y-5">
            <h2 className="text-lg font-bold text-[var(--ink,#0B1F2A)]">Live SAR &amp; PKR Breakdown</h2>
            <dl className="space-y-3 text-sm">
              <div className="flex justify-between py-2 border-b border-[var(--border,#E5E0D3)]">
                <dt className="text-[var(--body,#4A5A63)]">Hotel Share / Person (SAR)</dt>
                <dd className="font-semibold tabular-nums">SAR {formatNumber(calc.hotelPerPersonSar)}</dd>
              </div>
              <div className="flex justify-between py-2 border-b border-[var(--border,#E5E0D3)]">
                <dt className="text-[var(--body,#4A5A63)]">Total Land Package (SAR)</dt>
                <dd className="font-semibold tabular-nums">SAR {formatNumber(calc.landTotalSar)}</dd>
              </div>
              <div className="flex justify-between py-2 border-b border-[var(--border,#E5E0D3)]">
                <dt className="text-[var(--body,#4A5A63)]">Land Package in PKR</dt>
                <dd className="font-semibold tabular-nums">PKR {formatNumber(calc.landTotalPkr)}</dd>
              </div>
              <div className="flex justify-between py-2 border-b border-[var(--border,#E5E0D3)]">
                <dt className="text-[var(--body,#4A5A63)]">Agency Cost / Person</dt>
                <dd className="font-semibold tabular-nums">PKR {formatNumber(calc.costPerPersonPkr)}</dd>
              </div>
              <div className="flex justify-between py-2.5 bg-[var(--tint,#E4F2EF)] px-3 rounded-xl">
                <dt className="font-bold text-[var(--ink,#0B1F2A)]">Selling Price / Person</dt>
                <dd className="font-bold text-lg text-[var(--primary,#0F5C63)] tabular-nums">
                  PKR {formatNumber(calc.sellingPerPersonPkr)}
                </dd>
              </div>
              <div className="flex justify-between py-2">
                <dt className="font-semibold text-[var(--ink,#0B1F2A)]">
                  Total for {calc.safeAdults} Adults
                </dt>
                <dd className="font-bold tabular-nums">PKR {formatNumber(calc.totalGroupPkr)}</dd>
              </div>
              <div className="flex justify-between py-1 text-xs text-[var(--body,#4A5A63)]">
                <dt>Estimated Agency Profit</dt>
                <dd className="font-semibold text-[var(--primary,#0F5C63)] tabular-nums">
                  PKR {formatNumber(calc.totalProfitPkr)}
                </dd>
              </div>
            </dl>

            <div className="space-y-2.5 pt-2">
              <Button
                type="button"
                onClick={handleCopyQuote}
                className="tams-btn-primary w-full h-11 rounded-xl text-sm font-semibold gap-2 bg-[var(--primary,#0F5C63)] text-white"
              >
                {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                <span>{copied ? "Copied Quote!" : "Copy WhatsApp Quote"}</span>
              </Button>
              <Link to="/signup" className="block">
                <Button
                  variant="outline"
                  className="tams-btn-secondary w-full h-11 rounded-xl text-sm font-semibold gap-2"
                >
                  <span>Save Branded PDF Quote in TAMS Pro</span>
                  <ArrowRight className="w-4 h-4" />
                </Button>
              </Link>
            </div>
          </div>
        </section>

        {/* FAQs */}
        <section className="space-y-4">
          <h2 className="text-xl sm:text-2xl font-bold text-[var(--ink,#0B1F2A)]">
            Umrah Cost Calculator — Frequently Asked Questions
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {CALCULATOR_FAQS.map((faq) => (
              <article
                key={faq.question}
                className="tams-card rounded-2xl bg-[var(--card,#FFFFFF)] p-5"
              >
                <h3 className="text-sm sm:text-base font-bold text-[var(--ink,#0B1F2A)]">
                  {faq.question}
                </h3>
                <p className="mt-1.5 text-xs sm:text-sm text-[var(--body,#4A5A63)] leading-relaxed">
                  {faq.answer}
                </p>
              </article>
            ))}
          </div>
        </section>
      </main>

      <PublicFooter />
    </div>
  );
}

export default function PublicUmrahCalculatorPage() {
  return (
    <PublicErrorBoundary pageName="Umrah Cost Calculator">
      <PublicUmrahCalculatorContent />
    </PublicErrorBoundary>
  );
}

