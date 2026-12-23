/**
 * /lina/api/site/form: on the demo page the website's own form lands here and goes NOWHERE (not to
 * the real site, not to the CRM). Only the field names are logged, never the values (they are a person's details).
 */
export const runtime = "nodejs";
const PAGE = "<p style='font:16px sans-serif;padding:20px'>Test mode: ye form kahin nahi bheja gaya.</p>";
export async function POST(req: Request) {
  const fd = await req.formData().catch(() => null);
  console.log("demo form blocked, fields:", fd ? [...fd.keys()].join(",") : "-");
  return new Response(PAGE, { headers: { "content-type": "text/html; charset=utf-8" } });
}
export function GET() {
  return new Response(PAGE, { headers: { "content-type": "text/html; charset=utf-8" } });
}
