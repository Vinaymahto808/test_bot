import { appendFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { errorResponse, noStoreJson, rejectUnlessSessionsAllowed } from "@/lib/server-env";
import { INTERESTS, SHOWROOMS, TIMELINES, YES_NO, type Lead } from "@/app/utils/leadForm";

/**
 * POST /api/lead { car, lead, page } -> { ok, id?, test? }
 *
 * Owner 2026-12-23: the details Neha took by voice go straight to Bitrix24 as a lead, like the website form's lead,
 * when the page's own form could not be sent. SAFE BY DEFAULT: unless NEHA_LEAD_MODE=live AND a webhook is found
 * (NEHA_BITRIX_WEBHOOK_URL, or NEHA_BITRIX_ENV_FILE + NEHA_BITRIX_ENV_KEY), no lead is created; in the dry run only GT's
 * field list is read (read-only) so the test file shows the exact lead that would be filed: the lead is written to a local test file (NEHA_LEAD_TEST_FILE, default
 * data/test_leads.jsonl, git-ignored). The webhook URL carries the credential: env only, never logged or returned.
 */
export const runtime = "nodejs";

const LIVE_ASKED = process.env.NEHA_LEAD_MODE === "live";
const SOURCE_ID = process.env.NEHA_LEAD_SOURCE || "WEB";   // "Landing Pages - Digital", like the website form; "UC_Z3O03G" = AI - Digital

/** The GT webhook: NEHA_BITRIX_WEBHOOK_URL, or read from the env file that already holds it (owner 2026-12-23: "gt ka env
 *  me hoga" = GT_BITRIX24_WEBHOOK_URL in the call-recording transcriber's .env). Never logged, never returned. */
let hookP: Promise<string> | null = null;
function webhook(): Promise<string> {
  hookP ??= (async () => {
    if (process.env.NEHA_BITRIX_WEBHOOK_URL) return process.env.NEHA_BITRIX_WEBHOOK_URL;
    const file = process.env.NEHA_BITRIX_ENV_FILE, key = process.env.NEHA_BITRIX_ENV_KEY || "GT_BITRIX24_WEBHOOK_URL";
    if (!file) return "";
    const line = (await readFile(file, "utf8").catch(() => "")).split(/\r?\n/).find((l) => l.trim().startsWith(key + "="));
    return line ? line.slice(line.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "") : "";
  })();
  return hookP;
}
async function bx(method: string, body: object): Promise<{ result?: unknown; error?: string }> {
  const url = (await webhook()).replace(/\/?$/, "/") + method + ".json";
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) });
  const j = (await r.json().catch(() => ({}))) as { result?: unknown; error?: string; error_description?: string };
  if (!r.ok || j.error) throw new Error(`bitrix ${method} ${r.status} ${j.error || ""} ${j.error_description || ""}`.trim());
  return j;
}

/** GT's own lead fields (read once, read-only): the dropdown ids are looked up by name, so every car / showroom matches. */
const UF = { model: "UF_CRM_1750740691887", enquiry: "UF_CRM_1750740930672", showroom: "UF_CRM_1750741720006",
  exchange: "UF_CRM_1750742717756", finance: "UF_CRM_1750742774405", testDrive: "UF_CRM_1752124641897", formName: "UF_CRM_1751884499" };
type Enum = { ID: string; VALUE: string }[];
let enumsP: Promise<Record<string, Enum>> | null = null;
function enums(): Promise<Record<string, Enum>> {
  enumsP ??= bx("crm.lead.fields", {}).then((j) => {
    const f = j.result as Record<string, { items?: Enum }>;
    return Object.fromEntries(Object.entries(UF).map(([k, id]) => [k, f[id]?.items || []]));
  }).catch((err) => { enumsP = null; throw err; });
  return enumsP;
}
const idOf = (list: Enum | undefined, name: string) =>
  name ? list?.find((i) => i.VALUE.trim().toLowerCase() === name.toLowerCase())?.ID ?? list?.find((i) => i.VALUE.toLowerCase().includes(name.toLowerCase()))?.ID : undefined;
const TEST_FILE = process.env.NEHA_LEAD_TEST_FILE || (process.env.VERCEL ? "/tmp/test_leads.jsonl" : path.join(process.cwd(), "data", "test_leads.jsonl"));
const CARS: Record<string, string> = { uchyryder: "Toyota Urban Cruiser Hyryder" };

// one lead per mobile per 10 minutes (a repeated "haan bhej do" must not make two leads); a few per minute per caller
const recent = new Map<string, { at: number; id: string }>();
const hits = new Map<string, number[]>();

const oneOf = (list: string[], v: unknown) => (typeof v === "string" && list.includes(v) ? v : "");

export async function POST(req: Request) {
  const refused = rejectUnlessSessionsAllowed();
  if (refused) return refused;
  const ip = (req.headers.get("x-forwarded-for") || "local").split(",")[0].trim();
  const now = Date.now();
  const h = (hits.get(ip) || []).filter((t) => now - t < 60_000);
  if (h.length >= 5) return errorResponse(429, "Too many requests.");
  hits.set(ip, [...h, now]);

  const body = (await req.json().catch(() => null)) as { car?: unknown; lead?: Lead; page?: unknown; callId?: unknown } | null;
  const l = body?.lead || {};
  const mobile = String(l.mobile || "").replace(/\D/g, "");
  const name = String(l.name || "").replace(/[^\p{L} .'-]/gu, "").trim().slice(0, 50);
  if (!/^[6-9]\d{9}$/.test(mobile) || name.length < 2) return errorResponse(400, "Name and a 10-digit mobile number are needed.");
  const email = /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(String(l.email || "")) ? String(l.email).slice(0, 80) : "";
  const carKey = String(body?.car || "").toLowerCase().slice(0, 40);
  const car = CARS[carKey] || CARS[carKey.replace(/^offer_/, "uc")] || carKey.replace(/^offer_/, "") || "car";
  const interest = oneOf(INTERESTS, l.interest) || INTERESTS[0];
  const showroom = oneOf(SHOWROOMS, l.showroom);
  const page = String(body?.page || "").slice(0, 250);
  const rawCallId = body ? String(body.callId || "") : "";
  const callId = /^[A-Za-z0-9_-]{4,40}$/.test(rawCallId) ? rawCallId : "";

  const last = recent.get(mobile);
  const hook = await webhook();
  const LIVE = LIVE_ASKED && !!hook;
  if (last && now - last.at < 600_000) return noStoreJson({ ok: true, id: last.id, test: !LIVE, repeat: true });

  // the same shape as the website form's own lead (read from GT's Bitrix 2026-12-23): "New <car> Enquiry - <name>",
  // source Landing Pages, "Source URL: ..." in the comments, and GT's model / enquiry / showroom / exchange / finance fields
  const finance = oneOf(YES_NO, l.finance), exchange = oneOf(YES_NO, l.exchange), timeline = oneOf(TIMELINES, l.timeline);
  const uf: Record<string, string> = { [UF.formName]: "Neha AI Voice Form" };
  if (hook) {
    try {
      const e = await enums();
      const set = (k: keyof typeof UF, id: string | undefined) => { if (id) uf[UF[k]] = id; };
      set("model", idOf(e.model, car.replace(/^Toyota /, "")));
      set("enquiry", idOf(e.enquiry, "New Car"));
      set("showroom", idOf(e.showroom, showroom));
      set("exchange", exchange === "Yes" || exchange === "No" ? idOf(e.exchange, exchange) : undefined);
      set("finance", finance === "Yes" || finance === "No" ? idOf(e.finance, finance) : undefined);
      set("testDrive", interest === "Test drive" ? idOf(e.testDrive, "Yes") : undefined);
    } catch (err) {
      console.warn("[lead] GT field ids not read:", err instanceof Error ? err.message.replace(/https?:\/\/\S+/g, "<hook>") : err);
    }
  }

  const fields = {
    ...uf,
    TITLE: `New ${car.replace(/^Toyota /, "")} Enquiry - ${name}`,
    NAME: name,
    PHONE: [{ VALUE: "+91" + mobile, VALUE_TYPE: "MOBILE" }],
    ...(email ? { EMAIL: [{ VALUE: email, VALUE_TYPE: "WORK" }] } : {}),
    SOURCE_ID: SOURCE_ID,
    SOURCE_DESCRIPTION: page,
    OPENED: "Y",
    COMMENTS: [
      ...(page ? [`Source URL: [url=${page}]${page}[/url]`] : []),
      "Form: filled by voice with Neha (AI assistant on the website)",
      ...(callId ? [`Call ID: ${callId}`] : []),
      `Interest: ${interest}`, `Car: ${car}`,
      ...(["variant", "budget", "fuel", "appointment"] as const).flatMap(k =>
        l[k] ? [k + " - " + String(l[k]).replace(/[<>[\]\r\n]/g, " ").slice(0, 80)] : []),
      `Showroom: ${showroom || "-"}`,
      `Buying timeline: ${timeline || "-"}`,
      `Finance: ${finance || "-"}`, `Exchange: ${exchange || "-"}`,
    ].join("\n"),
  };

  if (!LIVE) {
    const id = "TEST-" + now.toString(36).toUpperCase();
    try {
      await mkdir(path.dirname(TEST_FILE), { recursive: true });
      await appendFile(TEST_FILE, JSON.stringify({ at: new Date(now).toISOString(), id, fields }) + "\n", "utf8");
    } catch (err) {
      return errorResponse(500, "Could not save.", err instanceof Error ? err.message : String(err));
    }
    recent.set(mobile, { at: now, id });
    return noStoreJson({ ok: true, id, test: true });
  }

  try {
    const j = await bx("crm.lead.add", { fields, params: { REGISTER_SONET_EVENT: "Y" } });
    if (!j.result) return errorResponse(502, "The lead could not be filed.", "bitrix: no lead id");
    const id = String(j.result);
    console.info("[lead] filed in Bitrix, lead", id);
    recent.set(mobile, { at: now, id });
    return noStoreJson({ ok: true, id });
  } catch (err) {
    return errorResponse(502, "The lead could not be filed.", err instanceof Error ? err.message.replace(/https?:\/\/\S+/g, "<hook>") : String(err));
  }
}
