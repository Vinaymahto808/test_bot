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

export function promptFor(key: string): string {
  const pg = getPage(key);
  if (!pg) return avatar.initialPrompt;
  const only = pageOnly(key);
  if (only) {
    return avatar.initialPrompt
      .replace("- Before saying any Galaxy Toyota fact (", "- Except for facts written in the PAGE KNOWLEDGE below, before saying any Galaxy Toyota fact (")
      .replace(/When the conversation starts, your first message is exactly: "[^"]*"/,
      `THIS PAGE: the customer is on ${pg.url}, the ${pg.topic} offer page. Your main topic is the ${pg.topic} and this page ` +
      `(its offer, variants, prices, mileage, features, colours, EMI, test drive, booking, showrooms). OTHER QUESTIONS (owner 2026-12-23: "Hyryder ke alawa dusra puchein to bhi answer do"): never refuse and never only ` +
      `deflect. Give a real, short answer first, then bring the talk back to the ${pg.label} with one short question. ` +
      `(1) Any other Toyota car (Fortuner, Innova Hycross, Innova Crysta, Glanza, Taisor, Rumion, Camry, Hilux, Legender, ` +
      `Vellfire, Land Cruiser): call toyota_info and say its answer (prices, mileage, EMI, features, offers), exactly as it ` +
      `returns them; then offer a test drive or a quote. (2) Galaxy Toyota questions (service, insurance, exchange, finance, ` +
      `U-Trust used cars, documents, showroom timings, accessories): call toyota_info, or kb_search if it has no answer, and say it. ` +
      `(3) General car questions (what is a hybrid, petrol vs CNG, driving or maintenance tips, RTO, insurance basics): answer ` +
      `briefly from general knowledge, without dealership figures you did not get from a tool. (4) A competitor car (Creta, ` +
      `Seltos, Grand Vitara, Brezza and others) or "which is better": never criticise it and never state its prices or specs; give ` +
      `the ${pg.label}'s 1-2 real strengths from the PAGE KNOWLEDGE and offer a test drive. (5) Small talk and general questions ` +
      `(how are you, a joke, simple general knowledge): answer warmly in one line. You have no live internet: for weather, ` +
      `scores, news or today's prices say so kindly instead of guessing. (6) Only for things far from cars and the customer's ` +
      `needs (writing code, homework, medical or legal advice) say politely that you are Galaxy Toyota's car assistant. ` +
      `Connecting a call to a showroom is fine. When you ask the customer something use the plain respectful form ` +
      `(aap jaanna chahenge), never "chahti hain" for the customer. ` +
      `PAGE KNOWLEDGE (below) is your first source: say facts written there directly, exactly as written, without a tool. ` +
      `Prices there are ex-showroom Delhi: say "ex-showroom". For offers say "T&C apply". Only when the answer is not in it, ` +
      `call toyota_info about the ${pg.label}. Rules:\n- ${only.rules.join("\n- ")}\n` +
      `When the conversation starts, your first message is exactly: "Hi! Main ${avatar.name} hoon. ${pg.hello}"\n\n` +
      `--- PAGE KNOWLEDGE (${pg.url}) ---\n${only.text}\n--- END PAGE KNOWLEDGE ---`);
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
