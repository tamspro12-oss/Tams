import "./ts-alias-register.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const { buildSitemapXml } = await import("../api/sitemap.js");
const { buildRssXml } = await import("../api/rss.js");
const { injectBlogSeoIntoHtml, injectNotFoundSeoIntoHtml } = await import("../api/blog-seo.js");
const { filterValidIndexNowUrls } = await import("../api/indexnow.js");

const PUBLIC_ROUTES = [
  "/",
  "/features",
  "/pricing",
  "/blogs",
  "/about",
  "/faq",
  "/contact",
  "/install",
  "/privacy",
  "/terms",
  "/refund-policy",
  "/umrah-cost-calculator",
  "/umrah-agency-software",
  "/airline-ticketing-software",
  "/travel-agency-accounting-software",
];

test("index.html is clean of placeholders, legacy scripts, and has connected @id JSON-LD + RSS", () => {
  const indexHtml = fs.readFileSync(path.resolve("index.html"), "utf8");
  assert.doesNotMatch(indexHtml, /PASTE_CODE_HERE/);
  assert.doesNotMatch(indexHtml, /smtpjs\.com|apis\.google\.com|accounts\.google\.com\/gsi/);
  assert.match(indexHtml, /8-kWgmM6MkjojqsReBo0VOb3KbVz7dSJAl_GB788rVY/);
  assert.match(indexHtml, /nASTYQhi5TfLw81mBKhge8XKryjIcvWSrrZGymUL0Uo/);
  assert.match(indexHtml, /rel="alternate" type="application\/rss\+xml"/);
  assert.match(indexHtml, /https:\/\/tamspro\.online\/#organization/);
  assert.match(indexHtml, /https:\/\/tamspro\.online\/#website/);
  assert.match(indexHtml, /https:\/\/tamspro\.online\/#software/);
  assert.match(indexHtml, /\.tams-seo-sr-only\s*\{/);
  assert.doesNotMatch(indexHtml, /\.tams-seo-sr-only\s*\{[^}]*display:\s*none/i);
  assert.match(indexHtml, /\.tams-initial-loader\s*\{/);
  assert.match(indexHtml, /\.tams-initial-spinner\s*\{/);
});

test("conflicting static manifest.json and sitemap.xml are removed", () => {
  assert.equal(fs.existsSync(path.resolve("public/manifest.json")), false);
  assert.equal(fs.existsSync(path.resolve("public/sitemap.xml")), false);
});

test("robots.txt explicitly allows major AI search and assistant crawlers", () => {
  const robots = fs.readFileSync(path.resolve("public/robots.txt"), "utf8");
  for (const bot of [
    "GPTBot",
    "OAI-SearchBot",
    "ChatGPT-User",
    "PerplexityBot",
    "Perplexity-User",
    "ClaudeBot",
    "Claude-SearchBot",
    "Claude-User",
    "Google-Extended",
    "Applebot-Extended",
    "DuckAssistBot",
  ]) {
    assert.match(robots, new RegExp(`User-agent:\\s*${bot}`), `Missing robots.txt rule for ${bot}`);
  }
  assert.match(robots, /Allow:\s*\/umrah-cost-calculator/);
  assert.match(robots, /Allow:\s*\/rss\.xml/);
});

test("llms.txt and llms-full.txt exclude disallowed auth links and cover Pakistan solution pages", () => {
  const llms = fs.readFileSync(path.resolve("public/llms.txt"), "utf8");
  const llmsFull = fs.readFileSync(path.resolve("public/llms-full.txt"), "utf8");

  for (const content of [llms, llmsFull]) {
    assert.doesNotMatch(content, /https:\/\/tamspro\.online\/login/);
    assert.doesNotMatch(content, /https:\/\/tamspro\.online\/signup/);
    assert.match(content, /\/umrah-cost-calculator/);
    assert.match(content, /\/umrah-agency-software/);
    assert.match(content, /\/airline-ticketing-software/);
    assert.match(content, /\/travel-agency-accounting-software/);
    assert.match(content, /\/rss\.xml/);
  }
});

test("FaqPage.tsx has no hidden AI_EXTRA_FAQ_ENTRIES schema mismatch", () => {
  const faqSrc = fs.readFileSync(path.resolve("src/pages/FaqPage.tsx"), "utf8");
  assert.doesNotMatch(faqSrc, /AI_EXTRA_FAQ_ENTRIES/);
  assert.match(faqSrc, /forceMount/);
});

test("sitemap.js, rss.js, indexnow.js, and blog-seo.js 404 behave accurately", () => {
  const sitemap = buildSitemapXml([]);
  for (const route of PUBLIC_ROUTES) {
    assert.match(
      sitemap,
      new RegExp(`<loc>https://tamspro\\.online${route === "/" ? "/" : route}</loc>`),
      `Missing ${route} in sitemap`
    );
  }

  const rss = buildRssXml([]);
  assert.match(rss, /<rss version="2\.0"/);
  assert.match(rss, /<language>en-pk<\/language>/);
  assert.match(rss, /<item>/);

  const filtered = filterValidIndexNowUrls([
    "https://tamspro.online/pricing",
    "https://evil.example.com/phish",
    "https://tamspro.online/app/dashboard",
    "https://tamspro.online/admin",
    "/umrah-cost-calculator",
  ]);
  assert.deepEqual(filtered, [
    "https://tamspro.online/pricing",
    "https://tamspro.online/umrah-cost-calculator",
  ]);

  const indexHtml = fs.readFileSync(path.resolve("index.html"), "utf8");
  const notFoundHtml = injectNotFoundSeoIntoHtml(indexHtml);
  assert.match(notFoundHtml, /<meta name="robots" content="noindex, nofollow" \/>/);
  assert.match(notFoundHtml, /<h1>Article not found<\/h1>/);

  const blogHtml = injectBlogSeoIntoHtml(indexHtml, {
    slug: "best-travel-agency-management-software-pakistan",
    title: "Best travel agency management software in Pakistan",
    seo_title: "Complete Guide — TAMS Pro",
    seo_description: "Guide description.",
    content: "<p>Full body content here.</p>",
  });
  assert.match(blogHtml, /<title>Complete Guide — TAMS Pro<\/title>/);
  assert.doesNotMatch(blogHtml, /TAMS Pro \| TAMS Pro Blog/);
});

test("pre-rendered dist/ HTML exists for all 15 public routes after build without dist/sitemap.xml", () => {
  const distDir = path.resolve("dist");
  assert.equal(fs.existsSync(distDir), true, "dist/ must exist (run vite build first)");
  assert.equal(
    fs.existsSync(path.join(distDir, "sitemap.xml")),
    false,
    "dist/sitemap.xml must NOT exist so Vercel routes /sitemap.xml to /api/sitemap"
  );

  const seenTitles = new Set();
  for (const route of PUBLIC_ROUTES) {
    const filePath =
      route === "/"
        ? path.join(distDir, "index.html")
        : path.join(distDir, route.replace(/^\/+/, ""), "index.html");
    assert.equal(fs.existsSync(filePath), true, `Missing pre-rendered file for ${route}`);

    const html = fs.readFileSync(filePath, "utf8");
    const expectedCanonical = `https://tamspro.online${route}`;
    assert.match(
      html,
      new RegExp(`<link rel="canonical" href="${expectedCanonical.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}" />`)
    );
    assert.match(
      html,
      /<!--TAMS_SSR_ROOT_START--><div class="tams-initial-loader"[\s\S]*<div class="tams-initial-spinner"[\s\S]*<div class="tams-seo-sr-only"><main>[\s\S]*<h1>[\s\S]*<!--TAMS_SSR_ROOT_END-->/
    );
    assert.doesNotMatch(html, /<noscript>/);

    const titleMatch = html.match(/<title>([^<]+)<\/title>/);
    assert.ok(titleMatch && titleMatch[1], `Missing <title> on ${route}`);
    assert.equal(seenTitles.has(titleMatch[1]), false, `Duplicate <title> on ${route}: ${titleMatch[1]}`);
    seenTitles.add(titleMatch[1]);
  }
});

