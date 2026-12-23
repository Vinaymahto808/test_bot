import fs from "node:fs";
import path from "node:path";

/** GET /lina/api/site/auto: Neha's popup script for the page (site/page_auto.js). */
export const runtime = "nodejs";
export function GET() {
  return new Response(fs.readFileSync(path.join(process.cwd(), "site", "page_auto.js")), {
    headers: { "content-type": "application/javascript; charset=utf-8", "cache-control": "no-store" },
  });
}
