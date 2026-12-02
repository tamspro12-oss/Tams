import { submitUrlsToIndexNow } from "../api/indexnow.js";
import { ALL_BUILTIN_SERVER_POSTS } from "../api/_blog-data.js";

const PRODUCTION_ORIGIN = "https://tamspro.online";

const CORE_PATHS = [
  "/",
  "/umrah-cost-calculator",
  "/umrah-agency-software",
  "/airline-ticketing-software",
  "/travel-agency-accounting-software",
  "/features",
  "/pricing",
  "/blogs",
  "/about",
  "/faq",
  "/contact",
  "/install",
];

const urls = [
  ...CORE_PATHS.map((p) => `${PRODUCTION_ORIGIN}${p}`),
  ...ALL_BUILTIN_SERVER_POSTS.map((p) => `${PRODUCTION_ORIGIN}/blogs/${encodeURIComponent(p.slug)}`),
];

const result = await submitUrlsToIndexNow(urls);
console.log("[IndexNow] Submission result:", JSON.stringify(result, null, 2));
if (!result.ok) {
  process.exitCode = 1;
}

