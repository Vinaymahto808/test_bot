import { readFile } from "node:fs/promises";
import path from "node:path";
import { noStoreJson } from "@/lib/server-env";

/**
 * Galaxy Toyota locations for Lina's "Call" sheet (2026-12-20): read-only from the bot's own dealer data, the same
 * numbers Neha dials. Name, area, kind, phone, map, hours: nothing else leaves the server.
 */
const FILE = path.join(process.cwd(), "kb", "dealers.json");   // deploy copy: bundled file

type Dealer = { business_unit?: string; category?: string; area?: string; name?: string; phones?: string[]; map_url?: string; hours?: string; active?: boolean; slug?: string };

export async function GET() {
  try {
    const list = JSON.parse(await readFile(FILE, "utf8")) as Dealer[];
    const out = list
      .filter((d) => d.active !== false && d.business_unit === "galaxy_toyota" && d.phones?.[0])
      .map((d) => ({
        kind: d.category === "Sales" ? "Showroom" : d.category === "Service" ? "Service" : d.category === "UsedCars" ? "U-Trust" : d.category === "Bodyshop" ? "Bodyshop" : String(d.category ?? ""),
        area: String(d.area ?? "").replace(" Industrial Estate", "").replace(" District Centre", ""),
        phone: "+91" + String(d.phones![0]).replace(/\D/g, "").slice(-10),
        map: typeof d.map_url === "string" && d.map_url.startsWith("https://") ? d.map_url : "",
        hours: String(d.hours ?? "").replace(/\uFFFD/g, "-"),
        path: d.slug ? "/locations/" + d.slug : "",
      }));
    return noStoreJson({ locations: out });
  } catch (err) {
    console.error("locations failed:", err);
    return noStoreJson({ locations: [] });
  }
}
