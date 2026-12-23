import { greetingFor, promptFor } from "@/lib/prompt";
import { errorResponse, noStoreJson, rejectUnlessSessionsAllowed } from "@/lib/server-env";
import { DETAILS_RULES, INTERESTS, SHOWROOMS, TIMELINES, YES_NO } from "@/app/utils/leadForm";

/**
 * POST /api/s2s-token { car } -> { value, model, greeting }
 *
 * Owner 2026-12-22 "es project me S2S laga do Neha me": OpenAI Realtime speech-to-speech, the same model and voice as the
 * live bot's -S2S mode (gpt-realtime-2.1, marin). The secret is minted on this machine by tools/edge_tts_server.py
 * (/s2s-mint, OpenAI key read only through human_bot llm.client); the browser gets a 10-minute client secret for one
 * call. Same page prompt (lib/prompt.ts) and the same Galaxy Toyota tools as the other engines.
 */
export const runtime = "nodejs";
const MINT_URL = process.env.S2S_MINT_URL || "http://127.0.0.1:4095/s2s-mint";

const TOOLS = [
  {
    type: "function",
    name: "toyota_info",
    description:
      "Call this before saying any Galaxy Toyota fact that the PAGE KNOWLEDGE in your instructions does not show: prices, EMI, offers, specs, " +
      "mileage, variants, colours, safety, comparisons, showroom and service centre addresses, timings and phone numbers, warranty, insurance. " +
      "Returns the exact answer from the dealership's data.",
    parameters: { type: "object", properties: { question: { type: "string", description: "The customer's question, with the car named" } }, required: ["question"] },
  },
  {
    type: "function",
    name: "kb_search",
    description: "Search the Galaxy Toyota website for anything toyota_info had no answer for.",
    parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
  },
  {
    type: "function",
    name: "initiate_phone_call",
    description: "The customer asks to be connected to, to call, or for the number of a Galaxy Toyota location. Shows a Call button for it on their screen. Returns the line to say.",
    parameters: { type: "object", properties: { location: { type: "string", description: "The place and the kind, as the customer said it: e.g. Moti Nagar showroom, Okhla service centre, Moti Nagar bodyshop, U-Trust Shalimar" } }, required: ["location"] },
  },
  // owner 2026-12-23: the details popup beside Neha, filled while the customer talks (run in the card: utils/leadForm.ts)
  {
    type: "function",
    name: "fill_details",
    description:
      "Call this AT ONCE every time the customer says any of their details (even one), with only the fields you heard. " +
      "It writes them on the customer's screen while you talk. Returns what is still needed.",
    parameters: {
      type: "object",
      properties: {
        interest: { type: "string", enum: INTERESTS },
        name: { type: "string", description: "The customer's name as they said it" },
        mobile: { type: "string", description: "Their 10-digit mobile number, digits only" },
        email: { type: "string" },
        showroom: { type: "string", enum: SHOWROOMS },
        timeline: { type: "string", enum: TIMELINES, description: "When they plan to buy" },
        finance: { type: "string", enum: YES_NO },
        exchange: { type: "string", enum: YES_NO, description: "Exchange of their old car" },
      },
    },
  },
  {
    type: "function",
    name: "submit_details",
    description: "Sends the noted details to the Galaxy Toyota team. Only after the customer has said yes to sending them.",
    parameters: { type: "object", properties: {} },
  },
];

const VOICE_RULES =
  "\n\nVOICE: you speak on a live call. KEEP IT SHORT: at most two short sentences, about 30 words, then stop. Give the one " +
  "fact asked for; when there are many figures (variants, prices, mileage) say the best one or two and offer the rest " +
  "(for example: Hybrid 27.97 km per litre deta hai; baaki variants bataun?). Never read a list. Never say internal " +
  "notes such as unverified, listed or not verified, and never use the words listed, unverified or verified at all: for offers say only the offer and T&C apply (for example: Drive Now, Pay in 2027 scheme bhi hai, T&C apply). Hindi and Hinglish when the customer " +
  "speaks them, English when they speak English. Feminine forms about yourself (main bata sakti hoon), the plain respectful form " +
  "for the customer (aap kar sakte hain). While a tool runs, say nothing; then give its answer." +
  // owner 2026-12-22: customers call from cars and markets; noise must never become a made-up question
  "\n\nNOISE: the customer may be in a car, on a road or in a market. Horns, engines, traffic, music, clatter and other " +
  "people talking in the background are NOT the customer: never answer them and never guess a question from them. " +
  "Answer only clear words spoken to you. If the words are unclear, cut off or mixed with noise, do not guess: say once, " +
  "briefly, \"Sorry, aawaz clear nahi aayi, ek baar dobara boliye?\" and wait. Never invent what the customer said.";

export async function POST(req: Request) {
  const refused = rejectUnlessSessionsAllowed();
  if (refused) return refused;
  const car = String(((await req.json().catch(() => null)) as { car?: unknown } | null)?.car ?? "").toLowerCase().slice(0, 40);
  const instructions = promptFor(car).replace(/You are a helpful, friendly AI assistant[\s\S]*?(?=THIS PAGE:|When the conversation starts)/, "") + VOICE_RULES + DETAILS_RULES;
  try {
    const r = await fetch(MINT_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ instructions, tools: TOOLS }),
      signal: AbortSignal.timeout(15_000),
    });
    const j = (await r.json().catch(() => ({}))) as { value?: string; model?: string; error?: string };
    if (!r.ok || !j.value) return errorResponse(502, "Voice call could not start.", j.error || `mint ${r.status}`);
    return noStoreJson({ value: j.value, model: j.model, greeting: greetingFor(car) });
  } catch (err) {
    return errorResponse(502, "Voice call could not start.", err instanceof Error ? err.message : String(err));
  }
}
