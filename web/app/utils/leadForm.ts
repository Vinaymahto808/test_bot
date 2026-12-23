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

export type Lead = {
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
  const output = [
    got.length ? `Noted on the customer's screen: ${got.join(", ")}.` : "",
    ...notes,
    miss.length ? `Still needed: ${miss.map((f) => LABEL[f]).join(" and ")}.` : "Name and mobile are there.",
    !miss.length && notAsked(l).length ? `If not asked yet, ask once in one short question: ${notAsked(l).join(" and ")}.` : "",
    got.some((g) => g.startsWith("mobile")) ? "Read the mobile number back in two groups of five digits to confirm it." : "",
    !miss.length ? "When it is confirmed, ask: Ye details team ko bhej doon? On yes call submit_details." : "",
  ].filter(Boolean).join(" ");
  return { lead: l, output };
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
  "them by voice, one short question at a time: name, then 10-digit mobile number (both needed); then in ONE question the " +
  "nearest showroom and when they plan to buy; finance and exchange only if they come up. Every time they say a detail, " +
  "call fill_details at once with just that, and follow what it returns. Never ask again for something already noted. " +
  "Never say form, field or popup: say 'main note kar rahi hoon'. Never make up a detail. When name and mobile are " +
  "confirmed ask 'Ye details team ko bhej doon?'; only on yes call submit_details, then say what it returns. If the " +
  "customer only asks questions, just answer: never push for details before they want something.";

/** Runs fill_details / submit_details for the model; returns what the model should know (never shown). */
export async function runFormTool(name: string, args: Record<string, unknown>, car: string): Promise<string> {
  install();
  if (name === "fill_details") {
    const m = mergeLead(lead, args);
    lead = m.lead; sentKey = "";
    toPage({ type: "lina:form", op: "fill", fields: lead, car });
    return m.output;
  }
  if (name === "submit_details") {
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
    let ok = site.ok, ref = "", test = false;
    // 2) otherwise straight to the CRM
    if (!ok) {
      try {
        const r = await fetch("/lina/api/lead", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ car, lead, page: site.page || document.referrer || "" }),
        });
        const j = (await r.json().catch(() => ({}))) as { ok?: boolean; id?: string; test?: boolean };
        ok = r.ok && !!j.ok; ref = j.id || ""; test = !!j.test;
      } catch { ok = false; }
    }
    toPage({ type: "lina:form", op: ok ? "done" : "failed", fields: lead, car, test });
    if (!ok) return "Sending failed. Apologise briefly and say the team can also be reached on the showroom number; offer to try again.";
    sentKey = key;
    return `Sent to the Galaxy Toyota team${ref ? ` (reference ${ref})` : ""}. Tell the customer in one short sentence that the team will call them soon on the number ending ${lead.mobile!.slice(-4)}.`;
  }
  return "Unknown tool.";
}
