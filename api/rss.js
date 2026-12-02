import { ALL_BUILTIN_SERVER_POSTS } from "./_blog-data.js";

const PRODUCTION_ORIGIN = "https://tamspro.online";
const FALLBACK_SUPABASE_URL = "https://mwpbschzwjxeioyrzskv.supabase.co";
const FALLBACK_SUPABASE_KEY = "sb_publishable_0sFy40NHfnRGnNz07iOF7g_lRqo6_hf";

function escapeXml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function toRfc822(value) {
  const d = value ? new Date(value) : new Date("2026-12-02T09:00:00.000Z");
  if (Number.isNaN(d.getTime())) {
    return new Date("2026-12-02T09:00:00.000Z").toUTCString();
  }
  return d.toUTCString();
}

export function buildRssXml(publishedPosts = [], origin = PRODUCTION_ORIGIN) {
  const cleanOrigin = String(origin || PRODUCTION_ORIGIN).replace(/\/+$/, "");
  const seen = new Set();
  const merged = [];

  for (const post of [...(Array.isArray(publishedPosts) ? publishedPosts : []), ...ALL_BUILTIN_SERVER_POSTS]) {
    if (!post || typeof post.slug !== "string") continue;
    const slug = post.slug.trim();
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    merged.push(post);
  }

  merged.sort((a, b) => {
    const ta = new Date(a.published_at || a.updated_at || 0).getTime();
    const tb = new Date(b.published_at || b.updated_at || 0).getTime();
    return tb - ta;
  });

  const itemsXml = merged
    .slice(0, 50)
    .map((post) => {
      const link = `${cleanOrigin}/blogs/${encodeURIComponent(post.slug.trim())}`;
      const description = post.seo_description || post.excerpt || "";
      const pubDate = toRfc822(post.published_at || post.updated_at);
      const category = post.category || "Travel Agency Software";

      return [
        "    <item>",
        `      <title>${escapeXml(post.title || post.seo_title || "TAMS Pro Guide")}</title>`,
        `      <link>${escapeXml(link)}</link>`,
        `      <guid isPermaLink="true">${escapeXml(link)}</guid>`,
        `      <pubDate>${escapeXml(pubDate)}</pubDate>`,
        `      <category>${escapeXml(category)}</category>`,
        `      <description>${escapeXml(description)}</description>`,
        "    </item>",
      ].join("\n");
    })
    .join("\n");

  const lastBuildDate = merged[0]
    ? toRfc822(merged[0].updated_at || merged[0].published_at)
    : toRfc822(null);

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    "  <channel>",
    "    <title>TAMS Pro — Travel Agency Management Software Pakistan</title>",
    `    <link>${escapeXml(`${cleanOrigin}/blogs`)}</link>`,
    `    <atom:link href="${escapeXml(`${cleanOrigin}/rss.xml`)}" rel="self" type="application/rss+xml" />`,
    "    <description>Guides on Umrah agency software, airline ticketing workflows, PKR double-entry ledgers, and travel agency operations in Pakistan.</description>",
    "    <language>en-pk</language>",
    `    <lastBuildDate>${escapeXml(lastBuildDate)}</lastBuildDate>`,
    itemsXml,
    "  </channel>",
    "</rss>",
  ].join("\n");
}

async function fetchPublishedPostsForRss() {
  const supabaseUrl = (
    process.env.VITE_SUPABASE_URL ||
    process.env.SUPABASE_URL ||
    FALLBACK_SUPABASE_URL
  ).replace(/\/+$/, "");
  const supabaseKey =
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    FALLBACK_SUPABASE_KEY;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 4000);

  try {
    const endpoint = `${supabaseUrl}/rest/v1/blog_posts?select=title,slug,excerpt,seo_title,seo_description,category,published_at,updated_at&status=eq.published&order=published_at.desc.nullslast,created_at.desc&limit=50`;
    const response = await fetch(endpoint, {
      headers: {
        apikey: supabaseKey,
        Authorization: `Bearer ${supabaseKey}`,
        Accept: "application/json",
      },
      signal: controller.signal,
    });
    if (!response.ok) return [];
    const rows = await response.json();
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function GET() {
  const posts = await fetchPublishedPostsForRss();
  const xml = buildRssXml(posts, PRODUCTION_ORIGIN);
  return new Response(xml, {
    status: 200,
    headers: {
      "Content-Type": "application/rss+xml; charset=utf-8",
      "Cache-Control": "public, s-maxage=300, stale-while-revalidate=600",
    },
  });
}

