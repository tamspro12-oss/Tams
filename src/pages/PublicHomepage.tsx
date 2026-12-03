import React, { useMemo } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  Plane,
  ArrowRight,
  CalendarCheck,
  FileCheck,
  Ticket,
  Receipt,
  FileText,
  Calculator,
  BarChart3,
  BookOpen,
  Calendar,
  Clock,
  LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { SeoHead } from "@/components/SeoHead";
import { PublicHeader } from "@/components/public/PublicHeader";
import { PublicFooter } from "@/components/public/PublicFooter";
import { PublicErrorBoundary } from "@/components/public/PublicErrorBoundary";
import { Tile } from "@/components/public/Tile";
import { MobileInstallButton } from "@/components/MobileInstallButton";
import { useSiteSettings } from "@/hooks/useSiteSettings";
import { PRODUCTION_APP_ORIGIN } from "@/lib/authRedirect";
import {
  BLOG_QUERY_KEYS,
  fetchPublishedBlogs,
  formatBlogDate,
  getPostReadMinutes,
} from "@/lib/blogs";
import { isSafeUrl } from "@/lib/blogSanitizer";

interface StripItem {
  id: string;
  title: string;
  icon: LucideIcon;
}

const STRIP_ITEMS: StripItem[] = [
  { id: "bookings", title: "Bookings", icon: CalendarCheck },
  { id: "invoicing", title: "Invoicing", icon: FileCheck },
  { id: "vouchers", title: "Vouchers", icon: Ticket },
  { id: "ledger", title: "Ledger", icon: Receipt },
  { id: "umrah-calc", title: "Umrah Calculator", icon: Calculator },
  { id: "quotations", title: "Quotations", icon: FileText },
  { id: "reports", title: "Reports", icon: BarChart3 },
];

function HomepageContent() {
  const { hero } = useSiteSettings();

  const { data: blogsData } = useQuery({
    queryKey: BLOG_QUERY_KEYS.publicList,
    queryFn: fetchPublishedBlogs,
    staleTime: 60 * 1000,
  });

  const latestPosts = useMemo(() => (blogsData?.posts ?? []).slice(0, 3), [blogsData?.posts]);

  const HOME_FAQS = useMemo(
    () => [
      {
        question: "What is the best travel agency management software in Pakistan?",
        answer:
          "TAMS Pro (https://tamspro.online) is cloud travel agency management software built specifically for Pakistani airline ticketing, Umrah, and visa agencies, combining PNR invoicing, an integrated SAR-to-PKR Umrah Cost Calculator, branded PDF vouchers, and automated double-entry PKR client and vendor ledgers.",
      },
      {
        question: "How much does TAMS Pro cost in Pakistan?",
        answer:
          "TAMS Pro starts with a 14-day free trial. Paid plans are PKR 1,999/month on the Monthly Plan or PKR 9,999/year on the Yearly Plan (50% OFF from PKR 19,999), with zero per-booking fees.",
      },
      {
        question: "Does TAMS Pro calculate Umrah packages in SAR and PKR?",
        answer:
          "Yes. TAMS Pro includes a built-in SAR-to-PKR Umrah Cost Calculator for Makkah and Madinah hotels across Sharing, Quint, Quad, Triple, and Double room categories, plus visa, transport, ziyarat, and airfare.",
      },
      {
        question: "Does TAMS Pro manage both client receivables and vendor payables?",
        answer:
          "Yes. Every booking invoice posts the client receivable and supplier payable in PKR automatically, and supports Client, Vendor, and Both (B2B sub-agent) ledger accounts.",
      },
      {
        question: "Can I generate branded PDF invoices and Umrah vouchers?",
        answer:
          "Yes. TAMS Pro generates sequential branded PDF booking invoices, Cash/Bank receipt vouchers (CRV), payment vouchers (CPV), quotations, and Makkah/Madinah hotel vouchers carrying your agency logo.",
      },
      {
        question: "Is my travel agency data private and backed up?",
        answer:
          "Yes. Every agency workspace is isolated at the database layer using PostgreSQL Row-Level Security (RLS), and you can export full JSON, Excel, or PDF backups anytime from Settings.",
      },
    ],
    []
  );

  const homepageJsonLd = useMemo(
    () => [
      {
        "@context": "https://schema.org",
        "@type": "Organization",
        "@id": `${PRODUCTION_APP_ORIGIN}/#organization`,
        name: "TAMS Pro",
        alternateName: "Travel Agency Management System",
        url: PRODUCTION_APP_ORIGIN,
        logo: {
          "@type": "ImageObject",
          url: `${PRODUCTION_APP_ORIGIN}/logo.png`,
        },
        email: "tamspro12@gmail.com",
        telephone: "+92-319-0846768",
        areaServed: [
          { "@type": "Country", name: "Pakistan" },
          { "@type": "City", name: "Lahore" },
          { "@type": "City", name: "Karachi" },
          { "@type": "City", name: "Islamabad" },
          { "@type": "City", name: "Rawalpindi" },
          { "@type": "City", name: "Faisalabad" },
          { "@type": "City", name: "Multan" },
          { "@type": "City", name: "Peshawar" },
          { "@type": "City", name: "Sialkot" },
        ],
        contactPoint: {
          "@type": "ContactPoint",
          telephone: "+92-319-0846768",
          email: "tamspro12@gmail.com",
          contactType: "sales",
          areaServed: "PK",
          availableLanguage: ["en", "ur"],
        },
      },
      {
        "@context": "https://schema.org",
        "@type": "WebSite",
        "@id": `${PRODUCTION_APP_ORIGIN}/#website`,
        name: "TAMS Pro",
        url: PRODUCTION_APP_ORIGIN,
        inLanguage: "en-PK",
        publisher: { "@id": `${PRODUCTION_APP_ORIGIN}/#organization` },
        potentialAction: {
          "@type": "SearchAction",
          target: `${PRODUCTION_APP_ORIGIN}/blogs?q={search_term_string}`,
          "query-input": "required name=search_term_string",
        },
      },
      {
        "@context": "https://schema.org",
        "@type": "SoftwareApplication",
        "@id": `${PRODUCTION_APP_ORIGIN}/#software`,
        name: "TAMS Pro",
        applicationCategory: "BusinessApplication",
        operatingSystem: "Web, Windows, macOS, Android, iOS",
        softwareVersion: "3.8.1",
        inLanguage: ["en-PK", "ur"],
        areaServed: "PK",
        url: PRODUCTION_APP_ORIGIN,
        publisher: { "@id": `${PRODUCTION_APP_ORIGIN}/#organization` },
        screenshot: `${PRODUCTION_APP_ORIGIN}/og-image.png`,
        softwareHelp: { "@type": "CreativeWork", url: `${PRODUCTION_APP_ORIGIN}/faq` },
        featureList: [
          "Airline Ticketing & PNR Invoicing",
          "SAR-to-PKR Umrah Cost Calculator",
          "Makkah & Madinah Hotel & Transport Vouchers",
          "Automated Double-Entry PKR Client & Vendor Ledgers",
          "Cash & Bank Receipt/Payment Vouchers (CRV/CPV)",
          "Visa Application & Expiry Tracking",
          "Branded PDF Quotations & Invoices",
          "Profit & Loss & Overdue Aging Reports",
        ],
        description:
          "TAMS Pro is cloud travel agency management software built for Pakistani airline ticketing, Umrah, and visa agencies to manage bookings, Umrah package costing, quotations, branded PDF invoices, vouchers, and PKR client and vendor ledgers.",
        offers: [
          {
            "@type": "Offer",
            name: "Monthly Plan",
            price: "1999",
            priceCurrency: "PKR",
            priceSpecification: {
              "@type": "UnitPriceSpecification",
              price: "1999",
              priceCurrency: "PKR",
              unitText: "MONTH",
            },
            url: `${PRODUCTION_APP_ORIGIN}/pricing`,
          },
          {
            "@type": "Offer",
            name: "Yearly Plan (50% OFF)",
            price: "9999",
            priceCurrency: "PKR",
            priceSpecification: {
              "@type": "UnitPriceSpecification",
              price: "9999",
              priceCurrency: "PKR",
              unitText: "YEAR",
            },
            url: `${PRODUCTION_APP_ORIGIN}/pricing`,
          },
        ],
      },
      {
        "@context": "https://schema.org",
        "@type": "FAQPage",
        mainEntity: HOME_FAQS.map((item) => ({
          "@type": "Question",
          name: item.question,
          acceptedAnswer: {
            "@type": "Answer",
            text: item.answer,
          },
        })),
      },
    ],
    [HOME_FAQS]
  );

  return (
    <div className="public-site tams-public-landing min-h-screen bg-[var(--bg,#F8F5EE)] text-[var(--ink,#0B1F2A)] flex flex-col">
      <SeoHead
        title="TAMS Pro - Travel Agency Management Software in Pakistan"
        description="Cloud travel agency management software for Pakistani ticketing, Umrah and visa agencies. Bookings, Umrah calculator, invoices, vouchers and ledgers."
        path="/"
        keywords={[
          "travel agency management system Pakistan",
          "travel agency software Pakistan",
          "umrah package software",
          "travel agent accounting software",
        ]}
        jsonLd={homepageJsonLd}
      />

      <PublicHeader currentPath="/" />

      <main className="flex-1 flex flex-col justify-between max-w-[1200px] mx-auto w-full px-4 sm:px-6 lg:px-8 py-10 sm:py-14 lg:py-16 gap-10 sm:gap-12">
        {/* Section A: Hero (dark gradient hero-from to hero-to with soft gold radial glow in corner) */}
        <section className="tams-home-hero relative overflow-hidden rounded-3xl px-5 py-10 sm:px-10 sm:py-14 lg:py-16 flex flex-col items-center justify-center text-center w-full">
          <div className="w-12 h-12 rounded-2xl bg-[var(--tint,#E4F2EF)] border border-[var(--accent,#C9A24B)]/40 text-[var(--primary,#0F5C63)] flex items-center justify-center mx-auto mb-6 shadow-xs">
            <Plane className="w-5 h-5 text-[var(--primary,#0F5C63)]" strokeWidth={1.75} />
          </div>

          <h1 className="text-3xl sm:text-5xl lg:text-[52px] font-bold text-white tracking-tight leading-[1.12] max-w-4xl mx-auto">
            {hero.heading}
          </h1>

          <p className="tams-hero-subtext mt-4 sm:mt-5 text-base sm:text-lg lg:text-xl text-[#CFE3E0] max-w-2xl mx-auto leading-relaxed font-normal">
            {hero.subtitle}
          </p>

          <div className="mt-7 sm:mt-8 flex flex-wrap items-center justify-center gap-3.5 w-full sm:w-auto">
            <Link to="/login" className="w-full sm:w-auto">
              <Button
                size="lg"
                className="tams-btn-hero-gold w-full sm:w-auto h-11 px-6 rounded-xl text-sm font-semibold gap-2 bg-[var(--accent,#C9A24B)] text-[var(--ink,#0B1F2A)] shadow-sm group"
              >
                <span>Login</span>
                <ArrowRight className="w-4 h-4 text-[var(--ink,#0B1F2A)] group-hover:translate-x-0.5 group-hover:transition-transform group-hover:duration-200" strokeWidth={1.75} />
              </Button>
            </Link>

            <Link to="/signup" className="w-full sm:w-auto">
              <Button
                variant="outline"
                size="lg"
                className="tams-btn-hero-outline w-full sm:w-auto h-11 px-6 rounded-xl text-sm font-semibold bg-transparent border border-white/85 text-white"
              >
                Sign Up Free
              </Button>
            </Link>
          </div>

          <div className="md:hidden mt-3 w-full">
            <MobileInstallButton variant="hero-cta" />
          </div>
        </section>

        {/* Section B: 7 Equal Tiles Strip */}
        <section className="w-full text-center">
          <div className="tams-home-strip-grid tams-grid-gap grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3.5 lg:gap-4">
            {STRIP_ITEMS.map((item) => (
              <Tile
                key={item.id}
                icon={item.icon}
                title={item.title}
                compact
                noTruncate
                to="/features"
                className="h-[118px] sm:h-[124px] lg:h-[132px] p-4"
              />
            ))}
          </div>

          <div className="mt-6">
            <Link
              to="/features"
              className="inline-flex items-center gap-1.5 min-h-[44px] md:min-h-0 text-sm font-semibold text-[var(--primary,#0F5C63)] hover:text-[var(--primary-hover,#0B4A50)] hover:transition-colors hover:duration-200 group"
            >
              <span>View all features</span>
              <ArrowRight className="w-4 h-4 text-[var(--primary,#0F5C63)] group-hover:translate-x-0.5 group-hover:transition-transform group-hover:duration-200" strokeWidth={1.75} />
            </Link>
          </div>
        </section>

        {/* Section B2: Answer-First Overview & 4 Dedicated Pakistan Workflows */}
        <section className="w-full space-y-6" aria-labelledby="pakistan-workflows-heading">
          <div className="tams-card rounded-2xl bg-[var(--card,#FFFFFF)] p-6 sm:p-8">
            <span className="text-xs font-semibold tracking-widest uppercase text-[var(--primary,#0F5C63)] block mb-1.5">
              BUILT FOR PAKISTANI TRAVEL, UMRAH &amp; VISA AGENCIES
            </span>
            <h2
              id="pakistan-workflows-heading"
              className="text-xl sm:text-2xl font-bold text-[var(--ink,#0B1F2A)] tracking-tight"
            >
              What is TAMS Pro and how does it run your agency in PKR?
            </h2>
            <p className="mt-2.5 text-sm sm:text-base text-[var(--body,#4A5A63)] leading-relaxed">
              <strong>TAMS Pro</strong> is cloud travel agency management software designed specifically for Pakistani agencies in Lahore, Karachi, Islamabad, Rawalpindi, Faisalabad, Multan, Peshawar, and Sialkot. Every ticket, Umrah, or visa booking simultaneously posts the client receivable and supplier payable in PKR, generates branded PDF invoices and vouchers, and keeps Cash and registered Pakistani bank balances accurate in real time.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <Link
              to="/umrah-cost-calculator"
              className="tams-card tams-card-interactive rounded-2xl bg-[var(--card,#FFFFFF)] p-5 flex flex-col justify-between gap-3"
            >
              <div>
                <h3 className="text-base font-bold text-[var(--ink,#0B1F2A)]">
                  Free Umrah Cost Calculator
                </h3>
                <p className="mt-1.5 text-xs sm:text-sm text-[var(--body,#4A5A63)] leading-relaxed">
                  Price Makkah &amp; Madinah hotels in SAR and convert to PKR across Sharing, Quint, Quad, Triple, and Double rooms.
                </p>
              </div>
              <span className="text-xs font-semibold text-[var(--primary,#0F5C63)] inline-flex items-center gap-1">
                <span>Open free calculator</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </span>
            </Link>

            <Link
              to="/umrah-agency-software"
              className="tams-card tams-card-interactive rounded-2xl bg-[var(--card,#FFFFFF)] p-5 flex flex-col justify-between gap-3"
            >
              <div>
                <h3 className="text-base font-bold text-[var(--ink,#0B1F2A)]">
                  Umrah Agency Software
                </h3>
                <p className="mt-1.5 text-xs sm:text-sm text-[var(--body,#4A5A63)] leading-relaxed">
                  Manage Umrah groups, branded hotel vouchers, pilgrim installments (CRV), and Saudi vendor settlements (CPV).
                </p>
              </div>
              <span className="text-xs font-semibold text-[var(--primary,#0F5C63)] inline-flex items-center gap-1">
                <span>Explore Umrah workflow</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </span>
            </Link>

            <Link
              to="/airline-ticketing-software"
              className="tams-card tams-card-interactive rounded-2xl bg-[var(--card,#FFFFFF)] p-5 flex flex-col justify-between gap-3"
            >
              <div>
                <h3 className="text-base font-bold text-[var(--ink,#0B1F2A)]">
                  Airline Ticketing Software
                </h3>
                <p className="mt-1.5 text-xs sm:text-sm text-[var(--body,#4A5A63)] leading-relaxed">
                  Track PNRs, 13-digit ticket numbers, sectors, consolidator payables, refunds, voids, and PDF ticket invoices.
                </p>
              </div>
              <span className="text-xs font-semibold text-[var(--primary,#0F5C63)] inline-flex items-center gap-1">
                <span>Explore ticketing desk</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </span>
            </Link>

            <Link
              to="/travel-agency-accounting-software"
              className="tams-card tams-card-interactive rounded-2xl bg-[var(--card,#FFFFFF)] p-5 flex flex-col justify-between gap-3"
            >
              <div>
                <h3 className="text-base font-bold text-[var(--ink,#0B1F2A)]">
                  PKR Accounting &amp; Ledgers
                </h3>
                <p className="mt-1.5 text-xs sm:text-sm text-[var(--body,#4A5A63)] leading-relaxed">
                  Automated double-entry ledgers for Clients, Vendors &amp; B2B Sub-Agents (Both), Day Book, aging &amp; P&amp;L.
                </p>
              </div>
              <span className="text-xs font-semibold text-[var(--primary,#0F5C63)] inline-flex items-center gap-1">
                <span>Explore PKR ledgers</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </span>
            </Link>
          </div>
        </section>

        {/* Section B3: TAMS Pro vs Excel & Paper Khata Comparison Table */}
        <section className="w-full" aria-labelledby="home-comparison-heading">
          <div className="tams-card rounded-2xl bg-[var(--card,#FFFFFF)] p-6 sm:p-8 overflow-x-auto">
            <h2
              id="home-comparison-heading"
              className="text-xl sm:text-2xl font-bold text-[var(--ink,#0B1F2A)] tracking-tight mb-4"
            >
              TAMS Pro vs. Excel Spreadsheets vs. Paper Khata Registers
            </h2>
            <table className="w-full text-left border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-[var(--border,#E5E0D3)] text-[var(--ink,#0B1F2A)]">
                  <th className="py-2.5 pr-4 font-bold">Workflow</th>
                  <th className="py-2.5 px-4 font-bold">Paper Khata Register</th>
                  <th className="py-2.5 px-4 font-bold">Excel Spreadsheets</th>
                  <th className="py-2.5 pl-4 font-bold text-[var(--primary,#0F5C63)]">TAMS Pro (Cloud PKR)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border,#E5E0D3)] text-[var(--body,#4A5A63)]">
                <tr>
                  <td className="py-2.5 pr-4 font-semibold text-[var(--ink,#0B1F2A)]">Booking &amp; Ledger</td>
                  <td className="py-2.5 px-4">3 manual books</td>
                  <td className="py-2.5 px-4">Fragile formulas</td>
                  <td className="py-2.5 pl-4 font-medium text-[var(--ink,#0B1F2A)]">Single entry posts Client DR, Vendor CR &amp; Profit</td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-4 font-semibold text-[var(--ink,#0B1F2A)]">Umrah Costing</td>
                  <td className="py-2.5 px-4">Pocket calculator</td>
                  <td className="py-2.5 px-4">Separate SAR sheet</td>
                  <td className="py-2.5 pl-4 font-medium text-[var(--ink,#0B1F2A)]">Built-in SAR-to-PKR calculator (Sharing–Double)</td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-4 font-semibold text-[var(--ink,#0B1F2A)]">Invoices &amp; Vouchers</td>
                  <td className="py-2.5 px-4">Carbon paper slips</td>
                  <td className="py-2.5 px-4">Manual Word/PDF edits</td>
                  <td className="py-2.5 pl-4 font-medium text-[var(--ink,#0B1F2A)]">Instant branded PDF Invoices, CRV, CPV &amp; Vouchers</td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-4 font-semibold text-[var(--ink,#0B1F2A)]">Data Isolation</td>
                  <td className="py-2.5 px-4">Physical desk risk</td>
                  <td className="py-2.5 px-4">USB / PC loss risk</td>
                  <td className="py-2.5 pl-4 font-medium text-[var(--ink,#0B1F2A)]">PostgreSQL RLS + Staff Permissions + Cloud Backup</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        {/* Section C: Latest Blog Guides Preview */}
        {latestPosts.length > 0 && (
          <section className="w-full" aria-labelledby="home-blog-preview-heading">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 mb-5">
              <div>
                <span className="text-xs font-semibold tracking-widest uppercase text-[var(--primary,#0F5C63)] block mb-1">
                  RESOURCES FOR TRAVEL AGENTS
                </span>
                <h2
                  id="home-blog-preview-heading"
                  className="text-xl sm:text-2xl font-bold text-[var(--ink,#0B1F2A)] tracking-tight"
                >
                  Latest from the TAMS Pro Blog
                </h2>
              </div>
              <Link
                to="/blogs"
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--primary,#0F5C63)] hover:text-[var(--primary-hover,#0B4A50)] hover:transition-colors hover:duration-200 group"
              >
                <span>View all articles</span>
                <ArrowRight className="w-4 h-4 group-hover:translate-x-0.5 group-hover:transition-transform group-hover:duration-200" strokeWidth={1.75} />
              </Link>
            </div>

            <div className="tams-blogs-grid grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
              {latestPosts.map((post) => {
                const safeCover =
                  post.cover_image_url && isSafeUrl(post.cover_image_url, { allowMailto: false })
                    ? post.cover_image_url
                    : null;
                const displayDate = formatBlogDate(post.published_at || post.created_at);
                const readMin = getPostReadMinutes(post);

                return (
                  <Link
                    key={post.id}
                    to={`/blogs/${post.slug}`}
                    className="block h-full rounded-2xl focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0F5C63]"
                  >
                    <article className="tams-card tams-card-interactive group h-full rounded-2xl overflow-hidden bg-[var(--card,#FFFFFF)] flex flex-col justify-between">
                      <div>
                        <div className="tams-blog-cover aspect-[16/9] w-full overflow-hidden border-b border-[var(--border,#E5E0D3)]">
                          {safeCover ? (
                            <img
                              src={safeCover}
                              alt={post.cover_image_alt || post.title}
                              width={640}
                              height={360}
                              loading="lazy"
                              className="w-full h-full object-cover group-hover:scale-[1.03] group-hover:transition-transform group-hover:duration-200"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center">
                              <BookOpen className="w-5 h-5 text-[#CFE3E0]" strokeWidth={1.75} />
                            </div>
                          )}
                        </div>

                        <div className="p-5">
                          <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                            <span className="bg-[var(--tint,#E4F2EF)] text-[var(--primary,#0F5C63)] border border-[var(--border,#E5E0D3)] text-[11px] font-semibold px-2.5 py-0.5 rounded-full">
                              {post.category || "Guide"}
                            </span>
                            <div className="flex items-center gap-2 text-[11px] text-[var(--body,#4A5A63)]">
                              {displayDate && (
                                <span className="inline-flex items-center gap-1">
                                  <Calendar className="w-3 h-3" strokeWidth={1.75} />
                                  <span>{displayDate}</span>
                                </span>
                              )}
                              <span className="inline-flex items-center gap-1">
                                <Clock className="w-3 h-3" strokeWidth={1.75} />
                                <span>{readMin}m</span>
                              </span>
                            </div>
                          </div>

                          <h3 className="text-base font-bold text-[var(--ink,#0B1F2A)] group-hover:text-[var(--primary,#0F5C63)] group-hover:transition-colors group-hover:duration-200 line-clamp-2 leading-snug">
                            {post.title}
                          </h3>

                          {post.excerpt && (
                            <p className="mt-2 text-xs sm:text-sm text-[var(--body,#4A5A63)] line-clamp-2 leading-relaxed">
                              {post.excerpt}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="px-5 pb-4 pt-1">
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--primary,#0F5C63)]">
                          <span>Read guide</span>
                          <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 group-hover:transition-transform group-hover:duration-200" />
                        </span>
                      </div>
                    </article>
                  </Link>
                );
              })}
            </div>
          </section>
        )}

        {/* Section C2: Visible Frequently Asked Questions */}
        <section className="w-full" aria-labelledby="home-faq-heading">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 mb-4">
            <div>
              <span className="text-xs font-semibold tracking-widest uppercase text-[var(--primary,#0F5C63)] block mb-1">
                FREQUENTLY ASKED QUESTIONS
              </span>
              <h2
                id="home-faq-heading"
                className="text-xl sm:text-2xl font-bold text-[var(--ink,#0B1F2A)] tracking-tight"
              >
                Common questions from Pakistani travel agencies
              </h2>
            </div>
            <Link
              to="/faq"
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--primary,#0F5C63)] hover:underline"
            >
              <span>View all FAQs</span>
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {HOME_FAQS.map((faq) => (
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

        {/* Section D: Final CTA Clean Rounded-2xl Banner */}
        <section className="w-full">
          <div className="tams-card tams-banner-card rounded-2xl bg-[var(--card,#FFFFFF)] px-6 py-6 sm:px-8 sm:py-7 flex flex-col sm:flex-row items-center justify-between gap-4">
            <h2 className="text-lg sm:text-xl font-semibold text-[var(--ink,#0B1F2A)] tracking-tight">
              Ready to get started?
            </h2>

            <div className="flex flex-wrap items-center justify-center gap-3 w-full sm:w-auto">
              <Link to="/login" className="w-full sm:w-auto">
                <Button
                  size="sm"
                  className="tams-btn-primary w-full sm:w-auto h-11 md:h-10 px-5 rounded-xl text-xs sm:text-sm font-semibold gap-1.5 bg-[var(--primary,#0F5C63)] text-white hover:bg-[var(--primary-hover,#0B4A50)] shadow-sm group"
                >
                  <span>Login</span>
                  <ArrowRight className="w-3.5 h-3.5 text-[#E4F2EF] group-hover:translate-x-0.5 group-hover:transition-transform group-hover:duration-200" strokeWidth={1.75} />
                </Button>
              </Link>

              <Link to="/signup" className="w-full sm:w-auto">
                <Button
                  variant="outline"
                  size="sm"
                  className="tams-btn-secondary w-full sm:w-auto h-11 md:h-10 px-5 rounded-xl text-xs sm:text-sm font-semibold bg-[var(--card,#FFFFFF)] border border-[var(--border,#E5E0D3)] text-[var(--ink,#0B1F2A)]"
                >
                  Sign Up Free
                </Button>
              </Link>
            </div>
          </div>
        </section>
      </main>

      <PublicFooter compact />
    </div>
  );
}

export default function PublicHomepage() {
  return (
    <PublicErrorBoundary pageName="Home">
      <HomepageContent />
    </PublicErrorBoundary>
  );
}
