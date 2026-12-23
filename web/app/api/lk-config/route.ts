import { timingSafeEqual } from "node:crypto";
import { greetingFor, promptFor } from "@/lib/prompt";
import { errorResponse, noStoreJson } from "@/lib/server-env";
import { DETAILS_RULES, INTERESTS, SHOWROOMS, TIMELINES, YES_NO } from "@/app/utils/leadForm";

/**
 * GET /api/lk-config?car=  (header x-neha-agent) -> { instructions, greeting, fill_details }
 *
 * Owner 2026-12-23 LiveKit: the Neha agent (agent/neha_agent.py) takes her prompt from here, so every engine speaks from
 * the same page prompt (lib/prompt.ts) and the same details rules and lists (app/utils/leadForm.ts). Only the agent, with
 * NEHA_AGENT_KEY from .env.local, gets an answer.
 */
export const runtime = "nodejs";

const VOICE_RULES =
  "\n\nVOICE OUTPUT: you speak on a live call; your words are read aloud by a text-to-speech voice. Write Hindi and Hinglish " +
  "in Roman script only (never Devanagari), English when the customer speaks English. KEEP IT SHORT: at most two short " +
  "sentences, about 30 words, then stop. Give the one fact asked for; when there are many figures (variants, prices, " +
  "mileage) say the best one or two and offer the rest (Hybrid 27.97 km per litre deta hai; baaki variants bataun?). " +
  "Never read a list. The customer may say Hyrider, High rider or Hairaider: that is the Hyryder. No markdown, no lists, " +
  "no asterisks, no emojis, no brackets, no quotation marks. Never say internal notes such as unverified, listed or " +
  "verified: for offers say only the offer and T&C apply. Use feminine forms about yourself (main bata sakti hoon) and " +
  "the plain respectful form for the customer (aap kar sakte hain). While a tool runs, say nothing; then give its answer." +
  "\n\nNOISE: the customer may be in a car, on a road or in a market. Horns, engines, traffic, music, clatter and other " +
  "people talking in the background are NOT the customer: never answer them and never guess a question from them. " +
  "Answer only clear words spoken to you. If the words are unclear, cut off or mixed with noise, do not guess: say once, " +
  "briefly, \"Sorry, aawaz clear nahi aayi, ek baar dobara boliye?\" and wait. Never invent what the customer said.";

const FILL_DETAILS = {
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
};

function agentAllowed(req: Request): boolean {
  const want = process.env.NEHA_AGENT_KEY || "";
  const got = req.headers.get("x-neha-agent") || "";
  if (!want || got.length !== want.length) return false;
  return timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

export async function GET(req: Request) {
  if (!agentAllowed(req)) return errorResponse(403, "Not allowed.");
  const car = (new URL(req.url).searchParams.get("car") || "").toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 40);
  const instructions =
    promptFor(car).replace(/You are a helpful, friendly AI assistant[\s\S]*?(?=THIS PAGE:|When the conversation starts)/, "") +
    VOICE_RULES + DETAILS_RULES;
  return noStoreJson({ instructions, greeting: greetingFor(car), fill_details: FILL_DETAILS });
}
