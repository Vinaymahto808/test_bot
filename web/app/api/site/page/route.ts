import fs from "node:fs";
import path from "node:path";

/**
 * GET /lina/api/site/page (also / and /offer/uchyryder/newoffer.php, redirected here) -> the real Galaxy Toyota Hyryder page with
 * Neha's bubble and popup added. Deploy copy of gate_neha_live.mjs (2026-12-23): same origin as the card, so the page
 * and the card can talk. TEST MODE: the page's own forms post to /lina/api/site/form, never to the real site.
 * On the real website this route is not needed: the site adds the two script tags itself (see README).
 */
export const runtime = "nodejs";
const NAME = process.env.BOT_NAME || "Neha";
const WARM = process.env.WARM_START === "0" ? 0 : 1;

type Page = { key: string; path: string; url: string; hello: string };
function hyryder(): Page {
  const list = JSON.parse(fs.readFileSync(path.join(process.cwd(), "kb", "pages.json"), "utf8")) as Page[];
  return list.find((p) => p.key === "offer_hyryder")!;
}
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

let cache: { t: number; html: string } | null = null;   // the real page, kept 5 min
async function realPage(url: string) {
  if (cache && Date.now() - cache.t < 300_000) return cache.html;
  const r = await fetch(url, { headers: { "user-agent": "Mozilla/5.0 (Neha demo page)" }, signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error(`page ${r.status}`);
  const html = await r.text();
  cache = { t: Date.now(), html };
  return html;
}

export async function GET(req: Request) {
  const p = hyryder();
  const proto = req.headers.get("x-forwarded-proto") || "http";
  const me = `${proto}://${req.headers.get("x-forwarded-host") || req.headers.get("host")}`;
  try {
    let html = await realPage(p.url);
    html = html.replace(/<head([^>]*)>/i, `<head$1><base href="${p.url.replace(/[^/]*$/, "")}">`);
    html = html.replace(/action="[^"]*"/gi, `action="${me}/lina/api/site/form"`);
    const tag = `<script src="${me}/lina/api/site/bubble?car=${p.key}" async></script>` +
      `<script src="${me}/lina/api/site/auto" data-car="${p.key}" data-name="${NAME}" ` +
      `data-hello="${esc("Hi! Main " + NAME + " hoon. " + p.hello)}" data-photo="${me}/lina/neha/poster.jpg" data-warm="${WARM}" async></script>`;
    html = /<body[^>]*>/i.test(html) ? html.replace(/<body[^>]*>/i, (m) => m + tag) : html + tag;
    return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
  } catch (err) {
    console.error("demo page:", err instanceof Error ? err.message : err);
    return new Response("page fetch failed", { status: 502 });
  }
}
