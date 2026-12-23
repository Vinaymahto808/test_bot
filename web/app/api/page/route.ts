import { getPage } from "@/lib/pages";

export const runtime = "nodejs";

/** GET /api/page?key=offer_hyryder -> what the card shows for that page (no secrets: label, chips, test drive line). */
export async function GET(req: Request) {
  const p = getPage(new URL(req.url).searchParams.get("key") ?? "");
  if (!p) return Response.json({}, { headers: { "cache-control": "no-store" } });
  return Response.json({ label: p.label, kind: p.kind, chips: p.chips, testdrive: p.testdrive }, { headers: { "cache-control": "public, max-age=60" } });
}
