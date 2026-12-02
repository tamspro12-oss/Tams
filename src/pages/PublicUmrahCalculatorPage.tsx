import React, { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Copy, Check, ArrowRight, RotateCcw } from "lucide-react";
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

const DEFAULT_SAR_RATE = 76;
const DEFAULT_ROOM_TYPE: RoomType = "quad";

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

function safeNonNegative(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

function parseNumericInput(raw: string): number {
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatNumber(n: number): string {
  if (!Number.isFinite(n)) return "0";
  return Math.round(n).toLocaleString("en-PK");
}

function PublicUmrahCalculatorContent() {
  const [sarRate, setSarRate] = useState(DEFAULT_SAR_RATE);
  const [roomType, setRoomType] = useState<RoomType>(DEFAULT_ROOM_TYPE);
  const [makkahNights, setMakkahNights] = useState(0);
  const [makkahRateSar, setMakkahRateSar] = useState(0);
  const [madinahNights, setMadinahNights] = useState(0);
  const [madinahRateSar, setMadinahRateSar] = useState(0);
  const [visaSar, setVisaSar] = useState(0);
  const [transportSar, setTransportSar] = useState(0);
  const [ticketPkr, setTicketPkr] = useState(0);
  const [marginPkr, setMarginPkr] = useState(0);
  const [adults, setAdults] = useState(0);
  const [copied, setCopied] = useState(false);

  const calc = useMemo(() => {
    const rawDivisor = ROOM_DIVISORS[roomType]?.divisor ?? 0;
    const divisor = Number.isFinite(rawDivisor) && rawDivisor > 0 ? rawDivisor : 0;
    const safeRate = safeNonNegative(Number(sarRate));
    const safeAdults = Math.floor(safeNonNegative(Number(adults)));
    const safeMakkahNights = safeNonNegative(Number(makkahNights));
    const safeMakkahRate = safeNonNegative(Number(makkahRateSar));
    const safeMadinahNights = safeNonNegative(Number(madinahNights));
    const safeMadinahRate = safeNonNegative(Number(madinahRateSar));
    const safeVisa = safeNonNegative(Number(visaSar));
    const safeTransport = safeNonNegative(Number(transportSar));
    const safeTicket = safeNonNegative(Number(ticketPkr));
    const safeMargin = safeNonNegative(Number(marginPkr));

    const makkahPerPersonSar = divisor > 0 ? (safeMakkahNights * safeMakkahRate) / divisor : 0;
    const madinahPerPersonSar = divisor > 0 ? (safeMadinahNights * safeMadinahRate) / divisor : 0;
    const hotelPerPersonSar = makkahPerPersonSar + madinahPerPersonSar;
    const landTotalSar = hotelPerPersonSar + safeVisa + safeTransport;
    const landTotalPkr = landTotalSar * safeRate;
    const costPerPersonPkr = landTotalPkr + safeTicket;
    const sellingPerPersonPkr = costPerPersonPkr + safeMargin;
    const totalGroupPkr = sellingPerPersonPkr * safeAdults;
    const totalProfitPkr = safeMargin * safeAdults;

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
    setSarRate(DEFAULT_SAR_RATE);
    setRoomType(DEFAULT_ROOM_TYPE);
    setMakkahNights(0);
    setMakkahRateSar(0);
    setMadinahNights(0);
    setMadinahRateSar(0);
    setVisaSar(0);
    setTransportSar(0);
    setTicketPkr(0);
    setMarginPkr(0);
    setAdults(0);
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

      <main className="flex-1 pt-4 sm:pt-5 pb-10 px-4 sm:px-6 lg:px-8 max-w-[1200px] mx-auto w-full">
        <div className="text-center mb-4">
          <span className="text-[11px] font-semibold tracking-widest uppercase text-[var(--primary,#0F5C63)] block mb-0.5">
            FREE PAKISTAN UMRAH TOOL
          </span>
          <h1 className="text-xl sm:text-2xl lg:text-[26px] font-bold text-[var(--ink,#0B1F2A)] tracking-tight leading-tight">
            Free SAR-to-PKR Umrah Cost Calculator
          </h1>
        </div>

        {/* Interactive Calculator */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
          <div className="lg:col-span-7 tams-card rounded-2xl bg-[var(--card,#FFFFFF)] p-4 sm:p-5 space-y-3">
            <h2 className="text-base font-bold text-[var(--ink,#0B1F2A)]">Package Inputs</h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-3 gap-y-2.5">
              {/* Row 1 */}
              <div>
                <Label htmlFor="sar-rate" className="text-xs font-medium text-[var(--body,#4A5A63)] leading-tight block truncate">
                  SAR to PKR Rate
                </Label>
                <Input
                  id="sar-rate"
                  type="number"
                  step="0.1"
                  min={0}
                  value={sarRate}
                  onChange={(e) => setSarRate(parseNumericInput(e.target.value))}
                  className="mt-1 h-9 px-2.5 py-1 text-sm"
                />
              </div>
              <div>
                <Label htmlFor="room-type" className="text-xs font-medium text-[var(--body,#4A5A63)] leading-tight block truncate">
                  Room Sharing Type
                </Label>
                <select
                  id="room-type"
                  value={roomType}
                  onChange={(e) => setRoomType(e.target.value as RoomType)}
                  className="mt-1 w-full h-9 rounded-md border border-input bg-background px-2.5 py-1 text-sm"
                >
                  {Object.entries(ROOM_DIVISORS).map(([key, info]) => (
                    <option key={key} value={key}>
                      {info.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <Label htmlFor="adults-count" className="text-xs font-medium text-[var(--body,#4A5A63)] leading-tight block truncate">
                  Number of Adults
                </Label>
                <Input
                  id="adults-count"
                  type="number"
                  min={0}
                  value={adults}
                  onChange={(e) => setAdults(parseNumericInput(e.target.value))}
                  className="mt-1 h-9 px-2.5 py-1 text-sm"
                />
              </div>

              {/* Row 2 */}
              <div>
                <Label htmlFor="makkah-nights" className="text-xs font-medium text-[var(--body,#4A5A63)] leading-tight block truncate">
                  Makkah Nights
                </Label>
                <Input
                  id="makkah-nights"
                  type="number"
                  min={0}
                  value={makkahNights}
                  onChange={(e) => setMakkahNights(parseNumericInput(e.target.value))}
                  className="mt-1 h-9 px-2.5 py-1 text-sm"
                />
              </div>
              <div>
                <Label htmlFor="makkah-rate" className="text-xs font-medium text-[var(--body,#4A5A63)] leading-tight block truncate">
                  Makkah Rate/Night (SAR)
                </Label>
                <Input
                  id="makkah-rate"
                  type="number"
                  min={0}
                  value={makkahRateSar}
                  onChange={(e) => setMakkahRateSar(parseNumericInput(e.target.value))}
                  className="mt-1 h-9 px-2.5 py-1 text-sm"
                />
              </div>
              <div>
                <Label htmlFor="visa-sar" className="text-xs font-medium text-[var(--body,#4A5A63)] leading-tight block truncate">
                  Saudi Visa (SAR)
                </Label>
                <Input
                  id="visa-sar"
                  type="number"
                  min={0}
                  value={visaSar}
                  onChange={(e) => setVisaSar(parseNumericInput(e.target.value))}
                  className="mt-1 h-9 px-2.5 py-1 text-sm"
                />
              </div>

              {/* Row 3 */}
              <div>
                <Label htmlFor="madinah-nights" className="text-xs font-medium text-[var(--body,#4A5A63)] leading-tight block truncate">
                  Madinah Nights
                </Label>
                <Input
                  id="madinah-nights"
                  type="number"
                  min={0}
                  value={madinahNights}
                  onChange={(e) => setMadinahNights(parseNumericInput(e.target.value))}
                  className="mt-1 h-9 px-2.5 py-1 text-sm"
                />
              </div>
              <div>
                <Label htmlFor="madinah-rate" className="text-xs font-medium text-[var(--body,#4A5A63)] leading-tight block truncate">
                  Madinah Rate/Night (SAR)
                </Label>
                <Input
                  id="madinah-rate"
                  type="number"
                  min={0}
                  value={madinahRateSar}
                  onChange={(e) => setMadinahRateSar(parseNumericInput(e.target.value))}
                  className="mt-1 h-9 px-2.5 py-1 text-sm"
                />
              </div>
              <div>
                <Label htmlFor="transport-sar" className="text-xs font-medium text-[var(--body,#4A5A63)] leading-tight block truncate">
                  Transport &amp; Ziyarat (SAR)
                </Label>
                <Input
                  id="transport-sar"
                  type="number"
                  min={0}
                  value={transportSar}
                  onChange={(e) => setTransportSar(parseNumericInput(e.target.value))}
                  className="mt-1 h-9 px-2.5 py-1 text-sm"
                />
              </div>

              {/* Row 4 */}
              <div>
                <Label htmlFor="ticket-pkr" className="text-xs font-medium text-[var(--body,#4A5A63)] leading-tight block truncate">
                  Return Air Ticket (PKR)
                </Label>
                <Input
                  id="ticket-pkr"
                  type="number"
                  min={0}
                  value={ticketPkr}
                  onChange={(e) => setTicketPkr(parseNumericInput(e.target.value))}
                  className="mt-1 h-9 px-2.5 py-1 text-sm"
                />
              </div>
              <div>
                <Label htmlFor="margin-pkr" className="text-xs font-medium text-[var(--body,#4A5A63)] leading-tight block truncate">
                  Agency Margin (PKR)
                </Label>
                <Input
                  id="margin-pkr"
                  type="number"
                  min={0}
                  value={marginPkr}
                  onChange={(e) => setMarginPkr(parseNumericInput(e.target.value))}
                  className="mt-1 h-9 px-2.5 py-1 text-sm"
                />
              </div>
              <div className="flex items-end">
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleReset}
                  className="w-full h-9 px-2.5 rounded-md text-xs font-semibold gap-1.5 text-[var(--primary,#0F5C63)] border-[var(--border,#E5E0D3)] hover:bg-[var(--tint,#E4F2EF)]"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset defaults</span>
                </Button>
              </div>
            </div>
          </div>

          <div className="lg:col-span-5 tams-card rounded-2xl bg-[var(--card,#FFFFFF)] p-4 sm:p-5 flex flex-col justify-between space-y-3">
            <h2 className="text-base font-bold text-[var(--ink,#0B1F2A)]">Live SAR &amp; PKR Breakdown</h2>
            <dl className="space-y-1 text-sm">
              <div className="flex justify-between py-1.5 border-b border-[var(--border,#E5E0D3)]">
                <dt className="text-[var(--body,#4A5A63)]">Hotel Share / Person (SAR)</dt>
                <dd className="font-semibold tabular-nums">SAR {formatNumber(calc.hotelPerPersonSar)}</dd>
              </div>
              <div className="flex justify-between py-1.5 border-b border-[var(--border,#E5E0D3)]">
                <dt className="text-[var(--body,#4A5A63)]">Total Land Package (SAR)</dt>
                <dd className="font-semibold tabular-nums">SAR {formatNumber(calc.landTotalSar)}</dd>
              </div>
              <div className="flex justify-between py-1.5 border-b border-[var(--border,#E5E0D3)]">
                <dt className="text-[var(--body,#4A5A63)]">Land Package in PKR</dt>
                <dd className="font-semibold tabular-nums">PKR {formatNumber(calc.landTotalPkr)}</dd>
              </div>
              <div className="flex justify-between py-1.5 border-b border-[var(--border,#E5E0D3)]">
                <dt className="text-[var(--body,#4A5A63)]">Agency Cost / Person</dt>
                <dd className="font-semibold tabular-nums">PKR {formatNumber(calc.costPerPersonPkr)}</dd>
              </div>
              <div className="flex justify-between items-center py-2 bg-[var(--tint,#E4F2EF)] px-3 rounded-xl">
                <dt className="font-bold text-[var(--ink,#0B1F2A)]">Selling Price / Person</dt>
                <dd className="font-bold text-base sm:text-lg text-[var(--primary,#0F5C63)] tabular-nums">
                  PKR {formatNumber(calc.sellingPerPersonPkr)}
                </dd>
              </div>
              <div className="flex justify-between py-1.5">
                <dt className="font-semibold text-[var(--ink,#0B1F2A)]">
                  Total for {calc.safeAdults} Adults
                </dt>
                <dd className="font-bold tabular-nums">PKR {formatNumber(calc.totalGroupPkr)}</dd>
              </div>
              <div className="flex justify-between py-0.5 text-xs text-[var(--body,#4A5A63)]">
                <dt>Estimated Agency Profit</dt>
                <dd className="font-semibold text-[var(--primary,#0F5C63)] tabular-nums">
                  PKR {formatNumber(calc.totalProfitPkr)}
                </dd>
              </div>
            </dl>

            <div className="space-y-2 pt-1">
              <Button
                type="button"
                onClick={handleCopyQuote}
                className="tams-btn-primary w-full h-9 rounded-xl text-xs sm:text-sm font-semibold gap-2 bg-[var(--primary,#0F5C63)] text-white"
              >
                {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                <span>{copied ? "Copied Quote!" : "Copy WhatsApp Quote"}</span>
              </Button>
              <Link to="/signup" className="block">
                <Button
                  variant="outline"
                  className="tams-btn-secondary w-full h-9 rounded-xl text-xs sm:text-sm font-semibold gap-2"
                >
                  <span>Save Branded PDF Quote in TAMS Pro</span>
                  <ArrowRight className="w-4 h-4" />
                </Button>
              </Link>
            </div>
          </div>
        </section>

        {/* FAQs */}
        <section className="mt-12 lg:mt-24 space-y-4">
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

