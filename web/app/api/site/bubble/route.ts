import fs from "node:fs";
import path from "node:path";

/**
 * GET /lina/api/site/bubble?car=offer_hyryder: the corner bubble (public/bubble.js) for the demo page, changed as
 * gate_neha_live.mjs did: absolute URLs (the page has a <base> to galaxytoyota.in), the page key on the card's URL,
 * and no page-swapping (the visitor stays on the Hyryder page).
 */
export const runtime = "nodejs";
export function GET(req: Request) {
  const url = new URL(req.url);
  const proto = req.headers.get("x-forwarded-proto") || url.protocol.replace(":", "");
  const me = `${proto}://${req.headers.get("x-forwarded-host") || req.headers.get("host")}`;
  const key = (url.searchParams.get("car") || "").replace(/[^a-z0-9_]/g, "").slice(0, 40);
  let b = fs.readFileSync(path.join(process.cwd(), "public", "bubble.js"), "utf8");
  b = b.split('"/lina/embed"').join(JSON.stringify(`${me}/lina/embed?car=${key}`));
  b = b.split('"/lina/').join(`"${me}/lina/`).split("'/lina/").join(`'${me}/lina/`).split("(/lina/").join(`(${me}/lina/`);
  b = b.replace('e.data.type === "lina:nav"', 'false && e.data.type === "lina:nav"')
       .replace('e.data.type === "lina:page"', 'false && e.data.type === "lina:page"');
  return new Response(b, { headers: { "content-type": "application/javascript; charset=utf-8", "cache-control": "no-store" } });
}
