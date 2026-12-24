/**
 * Owner 2026-12-23: "customer Neha ko details bataye, Neha form bharti jaaye; website ka form bhar sake to woh, warna
 * ek naya popup jo side me bharta jaaye; Bitrix API se seedha lead; attractive, transparent, phone me chhota, smooth".
 *
 * The model (S2S) calls two tools; this file runs them in the card (nothing goes to the knowledge base):
 *   fill_details   every time the customer says a detail -> cleaned here -> the page shows it in the glass popup
 *                  beside Neha and writes it into the website's own form, live
 *   submit_details after the customer says yes -> the page sends the website's own form if it has everything that form
 *                  needs; otherwise (or if that fails) /lina/api/lead files it in the CRM (dry run until the owner
 *                  connects Bitrix: then it goes there directly, the way the website form's lead does)
 * The visitor can also tap a value in the popup and correct it; the page sends the correction back here.
 */

import { currentCallId, uploadActiveRecording } from "./callRecorder";

export type Lead = {
  variant?: string; budget?: string; fuel?: string; appointment?: string;
  interest?: string; name?: string; mobile?: string; email?: string;
  showroom?: string; timeline?: string; finance?: string; exchange?: string;
};

/** The Galaxy Toyota showrooms, exactly as the website's form names them. */
export const SHOWROOMS = [
  "Lajpatnagar Showroom", "Motinagar Showroom", "Dwarka Showroom", "Chattarpur Showroom", "Shalimar Place Showroom",
  "Najafgarh Showroom", "Narela Showroom", "Okhla Showroom", "Gokulpuri Showroom", "Mundka Showroom", "Rajapuri Showroom",
];
export const TIMELINES = ["In this Week", "In this Month", "Next month"];
export const YES_NO = ["Yes", "No", "May be"];
export const INTERESTS = ["Test drive", "Booking", "Price quote", "Callback"];

const LABEL: Record<keyof Lead, string> = {
  variant: "variant", budget: "budget", fuel: "fuel", appointment: "preferred appointment",
  interest: "interest", name: "name", mobile: "mobile", email: "email", showroom: "showroom",
  timeline: "buying timeline", finance: "finance", exchange: "exchange",
};

let lead: Lead = {};
let sentKey = "";
type PageReply = { ok: boolean; via?: string; page?: string };
let waiting: ((r: PageReply) => void) | null = null;
let installed = false;

function toPage(data: object) {
  try { if (window.parent !== window) window.parent.postMessage(data, window.location.origin); } catch {}
}

function install() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("message", (e) => {
    if (e.origin !== window.location.origin || !e.data || typeof e.data.type !== "string") return;
    if (e.data.type === "lina:form-done" && waiting) { const w = waiting; waiting = null; w({ ok: !!e.data.ok, via: e.data.via, page: typeof e.data.page === "string" ? e.data.page : "" }); }
    else if (e.data.type === "lina:form-edit" && e.data.field in LABEL) {
      // the visitor corrected a value by hand in the popup
      const f = e.data.field as keyof Lead;
      const v = clean(f, String(e.data.value ?? ""));
      if (v.ok) { lead[f] = v.value; sentKey = ""; }
      toPage({ type: "lina:form", op: "fill", fields: lead });
    }
  });
}

const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(Boolean);
function pick(list: string[], said: string): string | undefined {
  const w = words(said);
  if (!w.length) return undefined;
  return list.find((x) => x.toLowerCase() === said.toLowerCase().trim()) ??
    list.find((x) => words(x).some((p) => p.length > 3 && w.some((q) => q.length > 3 && (p.startsWith(q) || q.startsWith(p)))));
}

function clean(f: keyof Lead, raw: string): { ok: boolean; value?: string; why?: string } {
  const s = raw.trim();
  if (!s) return { ok: false, why: "empty" };
  switch (f) {
    case "variant": case "budget": case "fuel": case "appointment": {
      const value = s.replace(/[<>[\]\r\n]/g, " ").trim().slice(0, 80);
      return value ? { ok: true, value } : { ok: false, why: "empty" };
    }
    case "name": {
      const n = s.replace(/[^\p{L} .'-]/gu, "").replace(/\s+/g, " ").trim().slice(0, 50);
      if (n.length < 2) return { ok: false, why: "not a name" };
      return { ok: true, value: n.replace(/\b\p{L}/gu, (c) => c.toUpperCase()) };
    }
    case "mobile": {
      let d = s.replace(/\D/g, "");
      if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
      if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
      if (!/^[6-9]\d{9}$/.test(d)) return { ok: false, why: `"${s}" is not a 10-digit Indian mobile number` };
      return { ok: true, value: d };
    }
    case "email": {
      const m = s.toLowerCase().replace(/\s+/g, "").replace(/\(at\)|attherate|atrate/g, "@");
      return /^[^@]+@[^@]+\.[a-z]{2,}$/.test(m) ? { ok: true, value: m.slice(0, 80) } : { ok: false, why: `"${s}" is not an email address` };
    }
    case "showroom": { const v = pick(SHOWROOMS, s); return v ? { ok: true, value: v } : { ok: false, why: `no showroom called "${s}"; the showrooms are ${SHOWROOMS.join(", ")}` }; }
    case "timeline": { const v = pick(TIMELINES, s) ?? (/week|hafte|hafta/i.test(s) ? TIMELINES[0] : /next|agle/i.test(s) ? TIMELINES[2] : /month|mahine|mahina/i.test(s) ? TIMELINES[1] : undefined); return v ? { ok: true, value: v } : { ok: false, why: "unclear timeline" }; }
    case "finance": case "exchange": {
      const v = /^(y|yes|haan|ha|ji)/i.test(s) ? "Yes" : /^(n|no|nahi|nahin)/i.test(s) ? "No" : /may|shayad|pata nahi|dekhte/i.test(s) ? "May be" : undefined;
      return v ? { ok: true, value: v } : { ok: false, why: "unclear" };
    }
    case "interest": return { ok: true, value: pick(INTERESTS, s) ?? INTERESTS[0] };
  }
}

function missing(l: Lead = lead): (keyof Lead)[] { return (["name", "mobile"] as const).filter((f) => !l[f]); }
function notAsked(l: Lead = lead): string[] { return (["showroom", "timeline"] as const).filter((f) => !l[f]).map((f) => LABEL[f]); }

/** fill_details without a browser (also used by the Groq engine's server): the cleaned details and what the model hears. */
export function mergeLead(cur: Lead, args: Record<string, unknown>): { lead: Lead; output: string } {
  const l: Lead = { ...cur };
  const notes: string[] = [];
  const got: string[] = [];
  for (const f of Object.keys(LABEL) as (keyof Lead)[]) {
    if (args[f] === undefined || args[f] === null || args[f] === "") continue;
    const v = clean(f, String(args[f]));
    if (v.ok) { l[f] = v.value; got.push(`${LABEL[f]} = ${f === "mobile" ? v.value!.replace(/(\d{5})(\d{5})/, "$1 $2") : v.value}`); }
    else notes.push(`${LABEL[f]} not saved: ${v.why}; ask again`);
  }
  if (!l.interest) l.interest = INTERESTS[0];
  const miss = missing(l);
  const gotMobile = got.some((g) => g.startsWith("mobile"));
  const mob = l.mobile?.replace(/(\d{5})(\d{5})/, "$1 $2") || "";
  const parts = [
    got.length ? `Noted on the customer's screen: ${got.join(", ")}.` : "",
    ...notes,
  ];
  if (gotMobile) {
    // Owner 2026-12-24: "mobile no ak hi bol rhi h, customer se nhi puch rha h". A hint buried in the same sentence
    // as the next question got ignored: she stated the number once and moved on. Make confirmation its own step,
    // with exact words and an explicit stop, so she always asks the customer to confirm.
    parts.push(
      `MOBILE CONFIRMATION (do this NOW, and nothing else in this turn): read the number back in two groups of five ` +
      `digits as "${mob}" and ask directly: "Maine ${mob} note kiya hai. Kya ye mobile number sahi hai?" ` +
      `Then STOP and wait for the customer to say yes or no. Do NOT ask the showroom, the buying timeline, or ` +
      `'Ye details team ko bhej doon?' in this turn, and do NOT call submit_details yet.` +
      (miss.length ? ` After they confirm, ask for ${miss.map((f) => LABEL[f]).join(" and ")}.` : ""),
    );
  } else if (miss.length) {
    parts.push(`Still needed: ${miss.map((f) => LABEL[f]).join(" and ")}. Ask for that now in one short question.`);
  } else if (notAsked(l).length) {
    parts.push(`Now ask once in one short question: ${notAsked(l).join(" and ")}.`);
  } else {
    parts.push(`Ask: Ye details team ko bhej doon? On yes call submit_details.`);
  }
  return { lead: l, output: parts.filter(Boolean).join(" ") };
}
export function leadMissing(l: Lead): string[] { return missing(l).map((f) => LABEL[f]); }

/** The details so far (the Groq engine sends them with each question; its server returns them updated). */
export function currentLead(): Lead { return lead; }
export function applyLead(l: Lead, car: string) {
  install();
  if (JSON.stringify(l) === JSON.stringify(lead)) return;
  lead = { ...l }; sentKey = "";
  toPage({ type: "lina:form", op: "fill", fields: lead, car });
}

/** The details rule, the same for both engines. */
export const DETAILS_RULES =
  "\n\nDETAILS: when the customer wants a test drive, booking, price quote or a call back, or agrees to share details, take " +
  "them by voice, ONE SHORT QUESTION AT A TIME, in this order: (1) name, (2) 10-digit mobile number, (3) read the mobile " +
  "number back in two groups of five digits and ask the customer directly 'Kya ye mobile number sahi hai?', (4) only after " +
  "they say yes, ask in ONE question the nearest showroom and when they plan to buy, (5) only then ask 'Ye details team ko " +
  "bhej doon?' and on yes call submit_details, then say what it returns. Finance and exchange only if they come up. " +
  "Every time they say a detail, call fill_details at once with just that, and follow what it returns; its instructions " +
  "override anything else. CRITICAL: in the turn where you read back a mobile number, ask ONLY for its confirmation — " +
  "never add the showroom, buying timeline or 'bhej doon' question in that same reply, and never call submit_details. " +
  "If they say the number is wrong, update it with fill_details and read back the corrected number for confirmation again. " +
  "Never ask again for something already noted. Never say form, field or popup: say 'main note kar rahi hoon'. Never read " +
  "tool instructions or labels aloud (such as 'Noted on the customer's screen', 'Still needed', 'Ask:'); say it naturally " +
  "in your own words. Never make up a detail. If the customer only asks questions, just answer: never push for details " +
  "before they want something. Record stated variant, fuel, budget and preferred test drive date. Never promise an appointment.";

/** Runs fill_details / submit_details for the model; returns what the model should know (never shown). */
export async function runFormTool(name: string, args: Record<string, unknown>, car: string): Promise<string> {
  install();
  if (name === "fill_details") {
    const m = mergeLead(lead, args);
    if (JSON.stringify(m.lead) !== JSON.stringify(lead)) sentKey = "";
    lead = m.lead;
    toPage({ type: "lina:form", op: "fill", fields: lead, car });
    return m.output;
  }
  if (name === "submit_details") {
    if (waiting) return "Already sending. Wait for the result.";
    const miss = missing();
    if (miss.length) return `Not sent: ${miss.map((f) => LABEL[f]).join(" and ")} missing. Ask for it first.`;
    const key = JSON.stringify(lead);
    if (key === sentKey) return "Already sent to the team, nothing changed. Tell the customer it is done.";
    toPage({ type: "lina:form", op: "sending", fields: lead, car });
    // 1) the website's own form, if this page has one and it has everything that form needs
    const site = await new Promise<PageReply>((res) => {
      waiting = res;
      toPage({ type: "lina:form", op: "submit", fields: lead, car });
      setTimeout(() => { if (waiting === res) { waiting = null; res({ ok: false }); } }, 9000);
    });
    let ok = site.ok, ref = "", test = false, leadId = "";
    const callId = currentCallId();
    // 2) otherwise straight to the CRM
    if (!ok) {
      try {
        const r = await fetch("/lina/api/lead", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ car, lead, page: site.page || document.referrer || "", callId }),
        });
        const j = (await r.json().catch(() => ({}))) as { ok?: boolean; id?: string; test?: boolean };
        ok = r.ok && !!j.ok; ref = j.id || ""; leadId = j.id || ""; test = !!j.test;
      } catch { ok = false; }
    }
    toPage({ type: "lina:form", op: ok ? "done" : "failed", fields: lead, car, test });
    if (!ok) return "Sending failed. Apologise briefly and say the team can also be reached on the showroom number; offer to try again.";
    sentKey = key;
    // Hyryder only: file the browser recording once, linked to this lead (by id / callId / phone)
    void uploadActiveRecording({ ...lead, leadId: !test ? leadId : "" }).catch(() => {});
    return `Sent to the Galaxy Toyota team${ref ? ` (reference ${ref})` : ""}. Tell the customer in one short sentence that the team will call them soon on the number ending ${lead.mobile!.slice(-4)}.`;
  }
  return "Unknown tool.";
}
