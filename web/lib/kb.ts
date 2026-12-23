import "server-only";
import path from "node:path";

/**
 * Galaxy Toyota knowledge tools (2026-12-20): relayed to the TEST bot (/rt/tool, default 4063), which answers from the
 * dealer data first and then the website knowledge base. Never the live bot on 4060. Used by app/api/kb (Gemini's tool
 * calls from the browser) and app/api/groq/chat (Groq's tool calls on the server).
 */
const KB_URL = process.env.GT_TOOL_URL || "http://127.0.0.1:4063/rt/tool";
export const KB_TOOLS = new Set(["toyota_info", "initiate_phone_call", "kb_search"]);

// ------------------------------------------------------------------ "Moti Nagar se connect karo" (owner 2026-12-23)
// Resolved here from the dealer data (the same numbers the bot dials), so it works without the test bot. The page shows a
// small Call card; one tap opens the phone's dialer with the number.
const DEALERS = path.join(process.cwd(), "kb", "dealers.json");   // deploy copy: bundled file
type Dealer = { business_unit?: string; category?: string; area?: string; name?: string; phones?: string[]; map_url?: string; hours?: string; active?: boolean };
const squash = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "")
  .replace(/chhatt?arpur|chatt?arpur/g, "chattarpur").replace(/gokul?puri|gokalpuri/g, "gokalpuri").replace(/motinagar/g, "motinagar");
const KIND_LABEL: Record<string, string> = { Sales: "Showroom", Service: "Service Centre", UsedCars: "U-Trust", Bodyshop: "Bodyshop" };
async function findLocation(asked: string): Promise<Dealer | null> {
  const { readFile } = await import("node:fs/promises");
  const list = (JSON.parse(await readFile(DEALERS, "utf8")) as Dealer[])
    .filter((d) => d.active !== false && d.business_unit === "galaxy_toyota" && d.phones?.[0]);
  const q = squash(asked);
  const core = q.replace(/(showroom|service|centre|center|branch|galaxy|toyota|utrust|bodyshop|connect|karo|karna|call|wala|wali)/g, "");
  const kind = /servic|workshop|repair/.test(q) ? "Service" : /body|dent|paint|accident|claim/.test(q) ? "Bodyshop" : /utrust|used|purani|oldcar|secondhand/.test(q) ? "UsedCars" : "Sales";
  const areaHit = list.filter((d) => {
    const a = squash(String(d.area ?? "").replace(/ (Industrial Estate|District Centre|Bagh|Place)$/i, ""));
    return a.length > 3 && (q.includes(a) || (core.length > 3 && a.includes(core)));
  });
  return areaHit.find((d) => d.category === kind) ?? areaHit.find((d) => d.category === "Sales") ?? areaHit[0] ?? null;
}
export async function phoneCall(args: Record<string, unknown>): Promise<{ output: string; actions?: unknown }> {
  const d = await findLocation(String(args.location ?? "")).catch(() => null);
  if (!d) return { output: "That location was not found. Ask which Galaxy Toyota location they want: Moti Nagar, Lajpat Nagar, Dwarka, Okhla, Chattarpur, Shalimar, Narela, Najafgarh, Gokalpuri, Mundka or Rajapuri; service at Moti Nagar, Okhla, Azadpur or Narela.", actions: [] };
  const num = "+91" + String(d.phones![0]).replace(/\D/g, "").slice(-10);
  const place = `${String(d.area ?? "").replace(/ (Industrial Estate|District Centre)$/i, "")} ${KIND_LABEL[d.category ?? ""] ?? ""}`.trim();
  const actions = [
    { kind: "dial", label: place, href: "tel:" + num, hours: String(d.hours ?? "").replace(/\uFFFD/g, "-") },
    ...(typeof d.map_url === "string" && d.map_url.startsWith("https://") ? [{ kind: "map", label: "Map", href: d.map_url }] : []),
  ];
  return {
    output: `A Call button for Galaxy Toyota ${place} (${num.replace(/^\+91/, "")}) is now on the customer's screen; one tap dials it. ` +
      `Say only this, in the customer's language (Hinglish by default): "${place} ka Call button aapki screen par hai, tap karke seedha call kar lijiye." ` +
      "Do not read the number unless they ask for it.",
    actions,
  };
}

/** "connect karo / call karo / number do": the customer wants to call a location (the Groq route's safety net). */
export const wantsCall = (t: string) => /(connect|call|phone|number|nambar|baat kara|baat karwa|dial|contact)/i.test(t);
export async function locationIn(t: string): Promise<boolean> { return !!(await findLocation(t).catch(() => null)); }

export async function runKbTool(name: string, args: Record<string, unknown>): Promise<{ output: string; actions?: unknown }> {
  if (!KB_TOOLS.has(name)) return { output: "Unknown tool." };
  if (name === "initiate_phone_call") return phoneCall(args);
  try {
    const r = await fetch(KB_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, arguments: args }),
      signal: AbortSignal.timeout(9000),
    });
    const j = (await r.json()) as Record<string, unknown>;
    if (name === "initiate_phone_call") {
      const say = typeof j.say === "string" ? j.say : "";
      const num = typeof j.number === "string" ? j.number : "";
      const out = j.ok
        ? `${say || "The dialer is opening."} The number is ${num} (${String(j.location ?? "")}). Say the line and read out the number; a Call button with it is on the customer's screen.`
        : say || "That location was not found. Ask which Galaxy Toyota location they want.";
      return { output: out, actions: j.actions ?? [] };
    }
    if (name === "kb_search") return { output: String(j.passages || j.note || "Nothing found: say the team will confirm and offer a call back.") };
    return { output: typeof j.output === "string" ? j.output : "Not in the dealership data. Offer a callback from the team." };
  } catch {
    return { output: "The dealership data could not be reached right now. Offer a callback from the team." };
  }
}
