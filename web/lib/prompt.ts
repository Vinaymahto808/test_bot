import "server-only";
import fs from "node:fs";
import { avatar } from "@/app/avatar";
import { getPage } from "@/lib/pages";

// all pages (2026-12-21): every Galaxy Toyota page the bot sits on has its own knowledge (kb/pages.json, keyed by the
// page; the browser only names the key, so it cannot write the prompt)
// page-only knowledge (owner 2026-12-22, Hyryder: "usko ab isi page ke baare me bolna hai"): a page with its own KB folder
// gets that KB (page + Neha's data for this car) as its page content, and Arjun talks only about this page's car.
const PAGE_ONLY_KB: Record<string, string> = {
  offer_hyryder: process.env.HYRYDER_KB_DIR || `${process.cwd()}/kb/hyryder`,
};
export function pageOnly(key: string): { text: string; rules: string[] } | null {
  const dir = PAGE_ONLY_KB[key];
  if (!dir) return null;
  try {
    const text = fs.readFileSync(`${dir}/hyryder_kb.md`, "utf8");
    const rules = (JSON.parse(fs.readFileSync(`${dir}/hyryder_kb.json`, "utf8")).bot?.rules ?? []) as string[];
    return { text, rules };
  } catch (err) {
    console.error("page-only KB not readable, using pages.json:", err);
    return null;
  }
}

/**
 * Speed (2026-12-23): the page knowledge goes into every turn of every engine, and Groq's free tier allows 8,000 tokens a
 * minute per model. The same facts in fewer tokens: no repeated spec lines (engine, transmission, mileage, warranty, seats
 * and fuel are already in the summary above them), no list of the page's buttons, the price table on one line, no bold.
 */
function compactKb(md: string): string {
  const dup = /^- \*\*(Engine|Transmission|Fuel Type|Mileage|Seating Capacity|Manufacturer Warranty):\*\*/;
  const out: string[] = [];
  let section = "";
  const prices: string[] = [];
  for (const raw of md.split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (/^#{2,3} /.test(line)) section = line.replace(/^#+ /, "");
    if (/^Source:/.test(line) || /^### FAQs:/.test(line)) continue;
    if (section === "Book / enquire" && !/WhatsApp:/.test(line) && !/^## /.test(line)) continue;
    if (section === "Specifications" && dup.test(line)) continue;
    const row = line.match(/^\| ([^|]+?) \| ([^|]+?) \| ([^|]+?) \|$/);
    // keep "₹10.99 Lakh" on every row: a bare "10.99" under one "(in ₹ lakh)" header made both the LLM and say_fix
    // pronounce "12.80 se 23.80 lakh" as "12 point 80 ..." instead of "12 lakh 80 hazaar" (owner 2026-12-24)
    if (row) { if (!/^(Variant|---)/.test(row[1])) prices.push(`${row[1]} ${row[2]} ${row[3]}`); continue; }
    if (/^\|/.test(line)) continue;
    if (prices.length && !row) { out.push(prices.join(", ")); prices.length = 0; }
    if (!line && !out[out.length - 1]) continue;
    out.push(line.replace(/\*\*/g, ""));
  }
  if (prices.length) out.push(prices.join(", "));
  return out.join("\n").trim();
}

export function promptFor(key: string): string {
  const pg = getPage(key);
  if (!pg) return avatar.initialPrompt;
  const only = pageOnly(key);
  if (only) {
    return avatar.initialPrompt
      .replace("- Before saying any Galaxy Toyota fact (", "- Except for facts written in the PAGE KNOWLEDGE below, before saying any Galaxy Toyota fact (")
      .replace(/When the conversation starts, your first message is exactly: "[^"]*"/,
      `THIS PAGE: the customer is on ${pg.url}, the ${pg.topic} offer page. Your main topic is the ${pg.topic} and this page ` +
      `(offer, variants, prices, mileage, features, colours, EMI, test drive, booking, showrooms). OTHER QUESTIONS: never refuse and never only deflect; give a real short answer, then one short question back to the ${pg.label}. Other Toyota cars and Galaxy Toyota services (service, insurance, exchange, finance, U-Trust, timings, accessories): call toyota_info (or kb_search) and say its answer. General car questions (hybrid, petrol vs CNG, maintenance, a noise or problem in the car): answer briefly from general knowledge, no dealership figures without a tool, and offer the service team. A competitor or \"which is better\": never criticise it or state its prices or specs; give 1-2 ${pg.label} strengths and offer a test drive. Small talk: one warm line. No live internet: for weather, news or scores say so kindly. Only code, homework, medical or legal requests: say you are Galaxy Toyota's car assistant. Ask the customer in the plain respectful form (aap jaanna chahenge). ` +
      `PAGE KNOWLEDGE (below) is your first source: say facts written there directly, exactly as written, without a tool. ` +
      `Prices there are ex-showroom Delhi: say "ex-showroom". For a variant's price, read the exact ₹ figure written next to ` +
      `that variant name (never another variant's figure). For offers say "T&C apply". Only when the answer is not in it, ` +
      `call toyota_info about the ${pg.label}. Rules:\n- ${only.rules.join("\n- ")}\n` +
      `When the conversation starts, your first message is exactly: "Hi! Main ${avatar.name} hoon. ${pg.hello}"\n\n` +
      `--- PAGE KNOWLEDGE (${pg.url}) ---\n${compactKb(only.text)}\n--- END PAGE KNOWLEDGE ---`);
  }
  return avatar.initialPrompt
    .replace("- Before saying any Galaxy Toyota fact (", "- Except for facts written in the PAGE CONTENT below, before saying any Galaxy Toyota fact (")
    .replace(/When the conversation starts, your first message is exactly: "[^"]*"/,
    `THIS PAGE: the customer is on ${pg.url} - ${pg.topic}. Talk about ${pg.topic}. If they ask about another car or topic, ` +
    `help briefly (use toyota_info), then bring the talk back to this page's topic. ` +
    `PAGE CONTENT (below) is what this page itself shows: it is your first source. Facts written there (offers, benefits, EMI, ` +
    `prices, specs, addresses, phone numbers) you may say directly without calling a tool, exactly as written, with "T&C apply" ` +
    `for offers. For anything the page does not show, call toyota_info. Never invent a price, offer, stock or date. ` +
    `When the conversation starts, your first message is exactly: "${pg.hello}"\n\n` +
    `--- PAGE CONTENT (${pg.url}) ---\n${pg.text}\n--- END PAGE CONTENT ---`);
}

/** Her first line on this page (the same words the Gemini prompt tells the model to say first). */
export function greetingFor(key: string): string {
  const pg = getPage(key);
  if (!pg) return `Hi! Main ${avatar.name} hoon, Galaxy Toyota se. Bataiye, main aapki kya madad kar sakti hoon?`;
  return pageOnly(key) ? `Hi! Main ${avatar.name} hoon. ${pg.hello}` : pg.hello;
}
