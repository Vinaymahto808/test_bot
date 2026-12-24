import { errorResponse, noStoreJson, rejectUnlessSessionsAllowed } from "@/lib/server-env";

/**
 * POST /lina/api/recording (multipart: file, car, callId, phone?, leadId?, durationSec?)
 *
 * Owner 2026-12-24: file the browser-captured Hyryder call in Bitrix24's Shared drive folder "Telephony - recorded
 * calls" (1847) and link it to the lead as a call activity + a comment with the playable link. Uses the SAME single
 * existing webhook as /api/lead (NEHA_BITRIX_WEBHOOK_URL or NEHA_BITRIX_ENV_FILE/KEY); no S3/R2, no extra key.
 * Safe by default: nothing is stored unless car=offer_hyryder AND NEHA_LEAD_MODE=live AND the webhook is present.
 * The webhook URL is never logged or returned; the direct download URL (which carries the webhook code) stays in
 * Bitrix only.
 */
export const runtime = "nodejs";

const FOLDER_ID = process.env.NEHA_RECORDING_FOLDER_ID || "1847";
const MAX_BYTES = 8 * 1024 * 1024; // 240 s of 16 kHz mono PCM16 + WAV header
const LIVE_ASKED = process.env.NEHA_LEAD_MODE === "live";

let hookP: Promise<string> | null = null;
function webhook(): Promise<string> {
  hookP ??= (async () => {
    if (process.env.NEHA_BITRIX_WEBHOOK_URL) return process.env.NEHA_BITRIX_WEBHOOK_URL;
    const file = process.env.NEHA_BITRIX_ENV_FILE, key = process.env.NEHA_BITRIX_ENV_KEY || "GT_BITRIX24_WEBHOOK_URL";
    if (!file) return "";
    const { readFile } = await import("node:fs/promises");
    const line = (await readFile(file, "utf8").catch(() => "")).split(/\r?\n/).find((l) => l.trim().startsWith(key + "="));
    return line ? line.slice(line.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "") : "";
  })();
  return hookP;
}

type BxReply = {
  result?: unknown;
  error?: string;
  error_description?: string;
};
async function bx(method: string, body: object, timeoutMs = 60_000): Promise<BxReply> {
  const url = (await webhook()).replace(/\/?$/, "/") + method + ".json";
  const r = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const j = (await r.json().catch(() => ({}))) as BxReply;
  if (!r.ok || j.error) throw new Error(`bitrix ${method} ${r.status} ${j.error || ""} ${j.error_description || ""}`.trim());
  return j;
}

const clean = (v: FormDataEntryValue | null, max = 120) => (typeof v === "string" ? v.trim().slice(0, max) : "");

function validWav(b: Buffer): boolean {
  if (b.length < 46 || b.length > MAX_BYTES) return false;
  if (b.toString("ascii", 0, 4) !== "RIFF" || b.toString("ascii", 8, 12) !== "WAVE") return false;
  const fmt = b.readUInt16LE(20), ch = b.readUInt16LE(22), rate = b.readUInt32LE(24), bits = b.readUInt16LE(34);
  if (fmt !== 1 || ch !== 1 || rate !== 16000 || bits !== 16) return false;
  if (b.toString("ascii", 36, 40) !== "data") return false;
  return b.readUInt32LE(40) === b.length - 44;
}

type BitrixLead = { ID?: string; PHONE?: { VALUE?: string }[]; COMMENTS?: string };
const phoneDigits = (s: string) => s.replace(/\D/g, "");

async function findLead(leadId: string, phone: string, callId: string): Promise<BitrixLead | null> {
  if (/^\d{1,12}$/.test(leadId)) {
    const r = await bx("crm.lead.get", { id: leadId });
    const l = r.result as BitrixLead | undefined;
    return l?.ID ? l : null;
  }
  if (!/^[6-9]\d{9}$/.test(phone)) return null;
  const r = await bx("crm.lead.list", {
    select: ["ID", "TITLE", "PHONE", "COMMENTS", "DATE_CREATE"],
    filter: { PHONE: "+91" + phone },
    order: { ID: "DESC" },
  });
  const list = (Array.isArray(r.result) ? r.result : []) as BitrixLead[];
  const exact = list.filter((l) => (l.PHONE || []).some((p) => phoneDigits(p.VALUE || "").endsWith(phone)));
  // If the lead's comment carries our callId, prefer it; otherwise the newest exact phone match.
  return (callId && exact.find((l) => (l.COMMENTS || "").includes(callId))) || exact[0] || null;
}

export async function POST(req: Request) {
  const refused = rejectUnlessSessionsAllowed();
  if (refused) return refused;
  const ip = (req.headers.get("x-forwarded-for") || "local").split(",")[0].trim();
  const form = await req.formData().catch(() => null);
  if (!form) return errorResponse(400, "Invalid upload.");

  const car = clean(form.get("car"), 40);
  if (car !== "offer_hyryder") return errorResponse(403, "Recording is only enabled on the Hyryder page.");
  const file = form.get("file");
  if (!(file instanceof File)) return errorResponse(400, "No WAV file.");
  const wav = Buffer.from(await file.arrayBuffer());
  if (!validWav(wav)) return errorResponse(400, "Invalid 16 kHz mono PCM16 WAV.");
  const callId = clean(form.get("callId"), 40).replace(/[^A-Za-z0-9_-]/g, "");
  const phone = clean(form.get("phone"), 20).replace(/\D/g, "").replace(/^91(?=[6-9]\d{9}$)/, "");
  const name = clean(form.get("name"), 50).replace(/[^\p{L} .'-]/gu, "").trim();
  const leadId = clean(form.get("leadId"), 20);
  const durationSec = Math.min(240, Math.max(0, Number(clean(form.get("durationSec"), 8)) || 0));

  const hook = await webhook();
  if (!LIVE_ASKED || !hook) return noStoreJson({ ok: true, stored: false, test: true });

  const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 13);
  const safe = (name || (phone ? "p_" + phone.slice(-4) : callId || "call")).replace(/[^\p{L}\d_-]+/gu, "_").slice(0, 40);
  const fileName = `Neha_Hyryder_${safe}_${stamp}.wav`;

  try {
    // 1) Store in "Telephony - recorded calls" with the one existing webhook.
    const up = await bx("disk.folder.uploadFile", {
      id: FOLDER_ID,
      data: { NAME: fileName },
      fileContent: [fileName, wav.toString("base64")],
      generateUniqueName: true,
    });
    const res = (up.result || {}) as { ID?: number | string; FILE_ID?: number | string; DOWNLOAD_URL?: string; DETAIL_URL?: string };
    const diskId = Number(res.ID || res.FILE_ID);
    if (!diskId) throw new Error("bitrix disk.folder.uploadFile returned no file id");
    const downloadUrl = String(res.DOWNLOAD_URL || "");
    const detailUrl = String(res.DETAIL_URL || "").replace(/ /g, "%20");
    const playUrl = downloadUrl || detailUrl;
    const link = playUrl ? `[url=${playUrl}]Neha call recording (Hyryder)[/url]` : "Neha call recording (Hyryder)";
    const detailLink = detailUrl ? ` [url=${detailUrl}]Open in Drive[/url]` : "";

    // 2) Link to the lead (by id, callId in comments, or exact recent phone match).
    let lead: BitrixLead | null = null;
    try { lead = await findLead(leadId, phone, callId); } catch (err) { console.warn("[recording] lead lookup:", err instanceof Error ? err.message : err); }
    const foundId = lead?.ID ? String(lead.ID) : "";
    const comm = (lead?.PHONE || []).map((p) => phoneDigits(p.VALUE || "")).find((d) => d.length >= 10) || phone;
    let activityId = "";

    // 3) Call activity with the recording (FILES is best-effort; REST does not echo it on created activities).
    if (foundId && comm) {
      try {
        const act = await bx("crm.activity.add", {
          fields: {
            OWNER_TYPE_ID: 1,
            OWNER_ID: Number(foundId),
            TYPE_ID: 2, // call
            DIRECTION: 1,
            COMPLETED: "Y",
            COMMUNICATIONS: [{ VALUE: comm.length === 10 ? "+91" + comm : "+" + comm, VALUE_TYPE: "MOBILE" }],
            SUBJECT: `Neha call recording - Hyryder${name ? " - " + name : ""}`,
            DESCRIPTION: `Neha AI voice call recording (Hyryder)\nCall ID: ${callId || "-"}\nDuration: ${durationSec}s\n${link}${detailLink}`,
            FILES: [diskId],
          },
        });
        activityId = act.result ? String(act.result) : "";
      } catch (err) {
        console.warn("[recording] activity failed:", err instanceof Error ? err.message.replace(/https?:\/\/\S+/g, "<url>") : err);
      }
      // 4) Also put the playable link in the lead's comments (survives REST's FILES quirk).
      try {
        const cur = await bx("crm.lead.get", { id: foundId });
        const comments = String((cur.result as BitrixLead | undefined)?.COMMENTS || "");
        if (!callId || !comments.includes(callId)) {
          await bx("crm.lead.update", {
            id: Number(foundId),
            fields: { COMMENTS: [comments, `${link}${detailLink} (Call ID: ${callId || "-"})`].filter(Boolean).join("\n") },
          });
        }
      } catch (err) {
        console.warn("[recording] lead comment failed:", err instanceof Error ? err.message.replace(/https?:\/\/\S+/g, "<url>") : err);
      }
    }
    console.info("[recording] filed", callId || "-", "disk", diskId, "lead", foundId || "-", "activity", activityId || "-");
    // Never return downloadUrl: it contains the webhook's auth code.
    return noStoreJson({ ok: true, fileId: diskId, leadId: foundId, activityId, detailUrl });
  } catch (err) {
    return errorResponse(502, "The recording could not be stored.", err instanceof Error ? err.message.replace(/https?:\/\/\S+/g, "<url>") : String(err));
  }
}
