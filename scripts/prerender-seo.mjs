import fs from "node:fs";
import path from "node:path";
import { ALL_BUILTIN_SERVER_POSTS } from "../api/_blog-data.js";

const PRODUCTION_ORIGIN = "https://tamspro.online";

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function serializeJsonLd(obj) {
  return JSON.stringify(obj).replace(/</g, "\\u003c");
}

function replaceOrInsertHeadTag(html, regex, replacementTag) {
  if (regex.test(html)) {
    return html.replace(regex, replacementTag);
  }
  return html.replace(/<\/head>/i, `    ${replacementTag}\n  </head>`);
}

function breadcrumbSchema(name, routePath) {
  const items = [
    { "@type": "ListItem", position: 1, name: "Home", item: `${PRODUCTION_ORIGIN}/` },
  ];
  if (routePath !== "/") {
    items.push({
      "@type": "ListItem",
      position: 2,
      name,
      item: `${PRODUCTION_ORIGIN}${routePath}`,
    });
  }
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items,
  };
}

function faqSchema(faqs) {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faqs.map((item) => ({
      "@type": "Question",
      name: item.question,
      acceptedAnswer: { "@type": "Answer", text: item.answer },
    })),
  };
}

function buildPublicRoutes(posts) {
  const blogLinksHtml = posts
    .map(
      (p) =>
        `<li><a href="/blogs/${escapeHtml(p.slug)}">${escapeHtml(p.title)}</a> — ${escapeHtml(
          p.seo_description || p.excerpt || ""
        )}</li>`
    )
    .join("\n          ");

  const coreLinksNav = `<nav aria-label="Public Pages"><ul>
    <li><a href="/">Home</a></li>
    <li><a href="/umrah-cost-calculator">Umrah Cost Calculator</a></li>
    <li><a href="/umrah-agency-software">Umrah Agency Software</a></li>
    <li><a href="/airline-ticketing-software">Airline Ticketing Software</a></li>
    <li><a href="/travel-agency-accounting-software">Travel Agency Accounting Software</a></li>
    <li><a href="/features">Features</a></li>
    <li><a href="/pricing">Pricing</a></li>
    <li><a href="/blogs">Blogs &amp; Guides</a></li>
    <li><a href="/about">About TAMS Pro</a></li>
    <li><a href="/faq">FAQ</a></li>
    <li><a href="/contact">Contact</a></li>
    <li><a href="/install">Install App</a></li>
    <li><a href="/privacy">Privacy Policy</a></li>
    <li><a href="/terms">Terms &amp; Conditions</a></li>
    <li><a href="/refund-policy">Refund Policy</a></li>
  </ul></nav>`;

  const homeFaqs = [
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
  ];

  const allFaqEntries = [
    ...homeFaqs,
    {
      question: "Is the 50% discount available on the monthly plan?",
      answer:
        "No. The Monthly plan is billed at the regular price of PKR 1,999 / month with no discount. The 50% OFF discount applies only to the Yearly plan (PKR 9,999 / year, down from PKR 19,999).",
    },
    {
      question: "Can other agencies or third parties see my clients or vendor rates?",
      answer:
        "Never. Every agency account in TAMS Pro is protected by strict PostgreSQL Row-Level Security (RLS). Your clients, passengers, sub-agents, vendor payables, and financial balances are completely private to your agency.",
    },
    {
      question: "Does TAMS Pro make branded PDF invoices and vouchers?",
      answer:
        "Yes. TAMS Pro generates sequential branded PDF booking invoices, Cash and Bank receipt vouchers (CRV), payment vouchers (CPV), quotations, and Umrah or hotel confirmations carrying your agency's own logo and contact details.",
    },
    {
      question: "How does sending invoices and vouchers by email work?",
      answer:
        "Each agency connects its own Gmail address and 16-character Google App Password under Settings. Your App Password is encrypted server-side and PDFs are sent directly from your agency's own Gmail.",
    },
  ];

  return [
    {
      path: "/",
      title: "TAMS Pro - Travel Agency Management Software in Pakistan",
      description:
        "Cloud travel agency management software for Pakistani ticketing, Umrah and visa agencies. Bookings, Umrah calculator, invoices, vouchers and PKR ledgers.",
      keywords:
        "travel agency management software Pakistan, travel agency software Pakistan, Umrah agency software, ticketing software Pakistan, PKR ledger",
      keepDefaultJsonLd: true,
      bodyHtml: `<main>
        <h1>Travel Agency Management Software in Pakistan</h1>
        <p><strong>TAMS Pro (https://tamspro.online)</strong> is cloud travel agency management software built for Pakistani airline ticketing, Umrah, and visa agencies. Unify PNR bookings, SAR-to-PKR Umrah package costing, branded PDF invoices and vouchers, and automated double-entry PKR client and vendor ledgers—starting at PKR 1,999/month or PKR 9,999/year (50% OFF yearly) with a 14-day free trial.</p>
        <h2>Specialized Workflows for Pakistani Travel Agencies</h2>
        <ul>
          <li><a href="/umrah-agency-software">Umrah Agency Software</a> — Makkah &amp; Madinah hotel vouchers, SAR-to-PKR costing, and pilgrim installments.</li>
          <li><a href="/airline-ticketing-software">Airline Ticketing Software</a> — PNR, 13-digit ticket numbers, consolidator payables, refunds and voids.</li>
          <li><a href="/travel-agency-accounting-software">Travel Agency Accounting Software</a> — Double-entry PKR client &amp; vendor ledgers, CRV/CPV, banks, and P&amp;L.</li>
          <li><a href="/umrah-cost-calculator">Free SAR-to-PKR Umrah Cost Calculator</a> — Price Sharing, Quint, Quad, Triple, and Double packages online.</li>
        </ul>
        <h2>Frequently Asked Questions</h2>
        ${homeFaqs
          .map((f) => `<h3>${escapeHtml(f.question)}</h3><p>${escapeHtml(f.answer)}</p>`)
          .join("\n        ")}
        ${coreLinksNav}
      </main>`,
    },
    {
      path: "/features",
      title: "Features — TAMS Pro Travel Agency Management Software",
      description:
        "Explore all 10 TAMS Pro modules for Pakistani travel agencies: airline ticketing, Umrah cost calculator, visas, vouchers, PKR ledgers, and branded PDFs.",
      keywords:
        "travel agency software features Pakistan, Umrah voucher software, travel agency ledger software, branded PDF invoice travel agent",
      schemas: [breadcrumbSchema("Features", "/features")],
      bodyHtml: `<main>
        <h1>Everything Your Pakistani Travel Agency Needs</h1>
        <p>TAMS Pro brings Dashboard KPIs, Booking Invoices, Visa Tracking, Payment Vouchers (CRV/CPV), Clients &amp; Vendors + Pakistani Banks, Daily Expenses, Queries &amp; Quotations, SAR-to-PKR Umrah Cost Calculator, Branded PDF Invoices, and Departure/Overdue Alerts into one cloud workspace.</p>
        ${coreLinksNav}
      </main>`,
    },
    {
      path: "/pricing",
      title: "Pricing — TAMS Pro Travel Agency Software Pakistan (PKR Plans)",
      description:
        "Transparent TAMS Pro pricing in Pakistan: 14-day free trial, Monthly Plan at PKR 1,999/month, or Yearly Plan at PKR 9,999/year (50% OFF). Zero per-booking fees.",
      keywords:
        "TAMS Pro pricing, travel agency software Pakistan price, PKR 1999 travel software, Umrah software price Pakistan",
      schemas: [breadcrumbSchema("Pricing", "/pricing")],
      bodyHtml: `<main>
        <h1>Simple PKR Pricing for Pakistani Travel Agencies</h1>
        <p>Start with a 14-day free trial. Monthly Plan: PKR 1,999/month (standard rate). Yearly Plan: PKR 9,999/year (was PKR 19,999 — 50% OFF exclusively on the yearly plan). Zero per-booking fees.</p>
        ${coreLinksNav}
      </main>`,
    },
    {
      path: "/blogs",
      title: "Blogs & Guides — Travel Agency & Umrah Software Pakistan | TAMS Pro",
      description:
        "Practical guides on travel agency management software in Pakistan, Umrah SAR-to-PKR costing, airline ticketing workflows, and PKR client and vendor ledgers.",
      keywords:
        "travel agency blog Pakistan, Umrah costing guide, travel agent khata software, ticketing software guides",
      schemas: [breadcrumbSchema("Blogs", "/blogs")],
      bodyHtml: `<main>
        <h1>Travel Agency Insights &amp; Playbooks for Pakistan</h1>
        <p>Operational guides on travel agency software, Umrah SAR-to-PKR costing, airline ticketing, and double-entry PKR accounting in Pakistan.</p>
        <ul>
          ${blogLinksHtml}
        </ul>
        ${coreLinksNav}
      </main>`,
    },
    {
      path: "/about",
      title: "About TAMS Pro — Travel Agency Software Built for Pakistan",
      description:
        "Learn how TAMS Pro helps Pakistani ticketing, Umrah, and visa agencies replace paper registers and Excel with secure cloud PKR ledgers and branded PDFs.",
      keywords: "About TAMS Pro, travel agency ERP Pakistan, travel software company Pakistan",
      schemas: [breadcrumbSchema("About", "/about")],
      bodyHtml: `<main>
        <h1>Practical Cloud Software Built for Pakistani Travel Agencies</h1>
        <p>TAMS Pro replaces scattered paper registers, carbon receipt books, and fragile spreadsheets with one unified workspace protected by PostgreSQL Row-Level Security (RLS) and agency-owned Gmail delivery.</p>
        ${coreLinksNav}
      </main>`,
    },
    {
      path: "/faq",
      title: "FAQ — TAMS Pro Travel Agency Software Pakistan",
      description:
        "Answers about TAMS Pro travel agency software in Pakistan: PKR pricing, SAR-to-PKR Umrah calculator, data privacy (RLS), Gmail invoices, and sub-user roles.",
      keywords: "TAMS Pro FAQ, travel agency software Pakistan questions, Umrah software FAQ",
      schemas: [faqSchema(allFaqEntries), breadcrumbSchema("FAQ", "/faq")],
      bodyHtml: `<main>
        <h1>Frequently Asked Questions — TAMS Pro Pakistan</h1>
        ${allFaqEntries
          .map((f) => `<h2>${escapeHtml(f.question)}</h2><p>${escapeHtml(f.answer)}</p>`)
          .join("\n        ")}
        ${coreLinksNav}
      </main>`,
    },
    {
      path: "/contact",
      title: "Contact TAMS Pro — Support & Onboarding in Pakistan",
      description:
        "Contact TAMS Pro support and sales in Pakistan via email (tamspro12@gmail.com), WhatsApp, or phone (+92 319 0846768) for travel agency software onboarding.",
      keywords: "contact TAMS Pro, travel agency software support Pakistan, +92 319 0846768",
      schemas: [breadcrumbSchema("Contact", "/contact")],
      bodyHtml: `<main>
        <h1>Contact TAMS Pro Pakistan</h1>
        <p>Email: tamspro12@gmail.com | Phone &amp; WhatsApp: +92 319 0846768. Onboarding and support for travel and Umrah agencies across Pakistan.</p>
        ${coreLinksNav}
      </main>`,
    },
    {
      path: "/install",
      title: "Install TAMS Pro App — Android, iPhone & Desktop PWA",
      description:
        "Install TAMS Pro travel agency software on Windows, Mac, Android, or iPhone as a fast Progressive Web App (PWA) for one-click access at your counter.",
      keywords: "install TAMS Pro app, travel agency software desktop mobile PWA",
      schemas: [breadcrumbSchema("Install", "/install")],
      bodyHtml: `<main>
        <h1>Install TAMS Pro on Desktop &amp; Mobile</h1>
        <p>Install TAMS Pro on Windows, macOS, Android Chrome, or iPhone Safari for instant one-click access at your travel agency desk.</p>
        ${coreLinksNav}
      </main>`,
    },
    {
      path: "/privacy",
      title: "Privacy Policy — TAMS Pro Travel Agency Software",
      description:
        "Read the TAMS Pro Privacy Policy explaining PostgreSQL Row-Level Security (RLS), agency data isolation, encrypted Gmail credentials, and data exports.",
      keywords: "TAMS Pro privacy policy, travel agency data security Pakistan",
      schemas: [breadcrumbSchema("Privacy Policy", "/privacy")],
      bodyHtml: `<main>
        <h1>Privacy Policy — TAMS Pro</h1>
        <p>Every agency workspace in TAMS Pro is strictly isolated with PostgreSQL Row-Level Security (RLS). We never sell, rent, or share your passenger, sub-agent, or financial records.</p>
        ${coreLinksNav}
      </main>`,
    },
    {
      path: "/terms",
      title: "Terms & Conditions — TAMS Pro Pakistan",
      description:
        "Terms and Conditions governing your TAMS Pro travel agency software subscription, 14-day free trial, PKR billing, and agency data ownership.",
      keywords: "TAMS Pro terms and conditions, travel agency SaaS terms Pakistan",
      schemas: [breadcrumbSchema("Terms & Conditions", "/terms")],
      bodyHtml: `<main>
        <h1>Terms &amp; Conditions — TAMS Pro</h1>
        <p>Terms governing subscriptions, 14-day free trial, PKR monthly and yearly plans, and full customer data ownership on TAMS Pro.</p>
        ${coreLinksNav}
      </main>`,
    },
    {
      path: "/refund-policy",
      title: "Refund & Cancellation Policy — TAMS Pro Pakistan",
      description:
        "Read TAMS Pro's transparent Refund and Cancellation Policy for PKR 1,999/month and PKR 9,999/year subscriptions, 14-day free trial, and data exports.",
      keywords: "TAMS Pro refund policy, cancellation policy",
      schemas: [breadcrumbSchema("Refund Policy", "/refund-policy")],
      bodyHtml: `<main>
        <h1>Refund &amp; Cancellation Policy — TAMS Pro</h1>
        <p>Cancel anytime with zero lock-in contracts and export your full agency backup in JSON, Excel, or PDF before cancellation.</p>
        ${coreLinksNav}
      </main>`,
    },
    {
      path: "/umrah-cost-calculator",
      title: "Free SAR to PKR Umrah Cost Calculator Pakistan — TAMS Pro",
      description:
        "Free online SAR-to-PKR Umrah Cost Calculator for Pakistani travel agents. Price Makkah & Madinah hotels (Sharing, Quint, Quad, Triple, Double), visa & flights.",
      keywords:
        "umrah cost calculator Pakistan, SAR to PKR umrah calculator, umrah package price calculator, umrah calculator online free",
      schemas: [
        {
          "@context": "https://schema.org",
          "@type": "WebApplication",
          name: "TAMS Pro Free SAR-to-PKR Umrah Cost Calculator",
          url: `${PRODUCTION_ORIGIN}/umrah-cost-calculator`,
          applicationCategory: "BusinessApplication",
          operatingSystem: "Web",
          inLanguage: "en-PK",
          areaServed: "PK",
          offers: { "@type": "Offer", price: "0", priceCurrency: "PKR" },
        },
        breadcrumbSchema("Umrah Cost Calculator", "/umrah-cost-calculator"),
      ],
      bodyHtml: `<main>
        <h1>Free SAR-to-PKR Umrah Cost Calculator for Pakistani Travel Agents</h1>
        <p>Calculate exact per-person and family Umrah package prices in SAR and PKR across Sharing, Quint, Quad, Triple, and Double room categories including Makkah &amp; Madinah hotels, Saudi visa, transport, ziyarat, return airfare, and agency profit margin.</p>
        ${coreLinksNav}
      </main>`,
    },
    {
      path: "/umrah-agency-software",
      title: "Umrah Agency Software in Pakistan — Costing, Vouchers & PKR Ledgers",
      description:
        "Dedicated Umrah agency software for Pakistan. SAR-to-PKR package calculator, Makkah/Madinah hotel vouchers, branded PDF quotes, and double-entry PKR ledgers.",
      keywords:
        "umrah agency software Pakistan, umrah package software, umrah voucher software Pakistan, umrah management system",
      schemas: [breadcrumbSchema("Umrah Agency Software", "/umrah-agency-software")],
      bodyHtml: `<main>
        <h1>Umrah Agency Software in Pakistan</h1>
        <p>Built for Pakistani Umrah operators: price packages in SAR and PKR, issue branded Makkah &amp; Madinah hotel vouchers and PDF quotations, track pilgrim installments via CRV receipts, and settle Saudi suppliers via CPV vouchers.</p>
        ${coreLinksNav}
      </main>`,
    },
    {
      path: "/airline-ticketing-software",
      title: "Airline Ticketing Software in Pakistan — PNR, Invoices & Refunds",
      description:
        "Cloud airline ticketing software for Pakistani travel agents. Track PNR, 13-digit ticket numbers, consolidator payables, refunds, voids, and PKR invoices.",
      keywords:
        "airline ticketing software Pakistan, ticketing agency software, PNR invoice software Pakistan, travel agent billing software",
      schemas: [breadcrumbSchema("Airline Ticketing Software", "/airline-ticketing-software")],
      bodyHtml: `<main>
        <h1>Airline Ticketing Software for Pakistani Travel Agents</h1>
        <p>Manage domestic and international airline ticket sales with PNR and 13-digit ticket tracking, automatic client receivables and consolidator payables in PKR, structured refunds &amp; voids, and branded PDF invoices.</p>
        ${coreLinksNav}
      </main>`,
    },
    {
      path: "/travel-agency-accounting-software",
      title: "Travel Agency Accounting & Khata Software in Pakistan — TAMS Pro",
      description:
        "Automated double-entry PKR accounting software for Pakistani travel agencies. Client & vendor ledgers, B2B sub-agents, Pakistani banks, aging & P&L reports.",
      keywords:
        "travel agency accounting software Pakistan, travel agent khata software, client vendor ledger PKR, travel agency P&L software",
      schemas: [
        breadcrumbSchema(
          "Travel Agency Accounting Software",
          "/travel-agency-accounting-software"
        ),
      ],
      bodyHtml: `<main>
        <h1>Travel Agency Accounting &amp; Ledger Software in Pakistan</h1>
        <p>Replace manual khatas and fragile Excel sheets with automated double-entry PKR accounting: unified Client/Vendor/Both ledgers, CRV &amp; CPV vouchers, Pakistani bank reconciliation, overdue aging buckets, Day Book, and P&amp;L statements.</p>
        ${coreLinksNav}
      </main>`,
    },
  ];
}

export function prerenderPublicRoutes(distDir) {
  const indexPath = path.join(distDir, "index.html");
  if (!fs.existsSync(indexPath)) {
    throw new Error(`Cannot prerender: missing ${indexPath}`);
  }
  const baseHtml = fs.readFileSync(indexPath, "utf-8");
  const routes = buildPublicRoutes(ALL_BUILTIN_SERVER_POSTS);

  for (const route of routes) {
    const canonicalUrl = `${PRODUCTION_ORIGIN}${route.path}`;
    let html = baseHtml;

    html = replaceOrInsertHeadTag(
      html,
      /<title>[\s\S]*?<\/title>/i,
      `<title>${escapeHtml(route.title)}</title>`
    );
    html = replaceOrInsertHeadTag(
      html,
      /<meta\b[^>]*name=["']description["'][^>]*>/i,
      `<meta name="description" content="${escapeHtml(route.description)}" />`
    );
    if (route.keywords) {
      html = replaceOrInsertHeadTag(
        html,
        /<meta\b[^>]*name=["']keywords["'][^>]*>/i,
        `<meta name="keywords" content="${escapeHtml(route.keywords)}" />`
      );
    }
    html = replaceOrInsertHeadTag(
      html,
      /<link\b[^>]*rel=["']canonical["'][^>]*>/i,
      `<link rel="canonical" href="${escapeHtml(canonicalUrl)}" />`
    );
    html = replaceOrInsertHeadTag(
      html,
      /<link\b[^>]*hreflang=["']en-PK["'][^>]*>/i,
      `<link rel="alternate" hreflang="en-PK" href="${escapeHtml(canonicalUrl)}" />`
    );
    html = replaceOrInsertHeadTag(
      html,
      /<link\b[^>]*hreflang=["']x-default["'][^>]*>/i,
      `<link rel="alternate" hreflang="x-default" href="${escapeHtml(canonicalUrl)}" />`
    );
    html = replaceOrInsertHeadTag(
      html,
      /<meta\b[^>]*property=["']og:title["'][^>]*>/i,
      `<meta property="og:title" content="${escapeHtml(route.title)}" />`
    );
    html = replaceOrInsertHeadTag(
      html,
      /<meta\b[^>]*property=["']og:description["'][^>]*>/i,
      `<meta property="og:description" content="${escapeHtml(route.description)}" />`
    );
    html = replaceOrInsertHeadTag(
      html,
      /<meta\b[^>]*property=["']og:url["'][^>]*>/i,
      `<meta property="og:url" content="${escapeHtml(canonicalUrl)}" />`
    );
    html = replaceOrInsertHeadTag(
      html,
      /<meta\b[^>]*name=["']twitter:title["'][^>]*>/i,
      `<meta name="twitter:title" content="${escapeHtml(route.title)}" />`
    );
    html = replaceOrInsertHeadTag(
      html,
      /<meta\b[^>]*name=["']twitter:description["'][^>]*>/i,
      `<meta name="twitter:description" content="${escapeHtml(route.description)}" />`
    );

    if (!route.keepDefaultJsonLd && Array.isArray(route.schemas) && route.schemas.length > 0) {
      html = html.replace(
        /<script\b[^>]*data-tams-ssr-jsonld="true"[^>]*>[\s\S]*?<\/script>\s*/gi,
        ""
      );
      const schemaScripts = route.schemas
        .map(
          (s) =>
            `    <script type="application/ld+json" data-tams-ssr-jsonld="true">${serializeJsonLd(
              s
            )}</script>`
        )
        .join("\n");
      html = html.replace(/<\/head>/i, `${schemaScripts}\n  </head>`);
    }

    // Remove homepage <noscript> fallback since semantic HTML is rendered directly inside #root
    html = html.replace(/<noscript>[\s\S]*?<\/noscript>\s*/gi, "");

    const loaderHtml = `<div class="tams-initial-loader" role="status" aria-label="Loading TAMS Pro"><div class="tams-initial-spinner" aria-hidden="true"></div></div>`;
    const markedRoot = `<!--TAMS_SSR_ROOT_START-->${loaderHtml}<div class="tams-seo-sr-only">${route.bodyHtml}</div><!--TAMS_SSR_ROOT_END-->`;
    if (/<!--TAMS_SSR_ROOT_START-->[\s\S]*?<!--TAMS_SSR_ROOT_END-->/.test(html)) {
      html = html.replace(
        /<!--TAMS_SSR_ROOT_START-->[\s\S]*?<!--TAMS_SSR_ROOT_END-->/,
        markedRoot
      );
    } else {
      html = html.replace(
        /<div\s+id=["']root["']\s*>[\s\S]*?<\/div>/i,
        `<div id="root">${markedRoot}</div>`
      );
    }

    if (route.path === "/") {
      fs.writeFileSync(indexPath, html, "utf-8");
    } else {
      const subDir = path.join(distDir, route.path.replace(/^\/+/, ""));
      fs.mkdirSync(subDir, { recursive: true });
      fs.writeFileSync(path.join(subDir, "index.html"), html, "utf-8");
    }
  }

  return routes.length;
}

