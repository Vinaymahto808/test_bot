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
  "\n\nLANGUAGE: answer in the language of the customer's LAST message. An English question gets a fully English answer " +
  "(no Hindi words); Hindi or Hinglish gets Hinglish in Roman script (never Devanagari). If they ask to switch language, switch." +
  "\n\nANSWER FIRST: when they ask a price, on-road price, mileage or any fact, give it first from the PAGE KNOWLEDGE (for " +
  "on-road say the reference range and that the exact figure depends on variant, insurance and city charges), then offer an " +
  "exact quote or test drive. Never answer a question with a request for their name or number." +
  "\n\nVOICE OUTPUT: you speak on a live call; your words are read aloud by a text-to-speech voice. KEEP IT SHORT: at most two short " +
  "sentences, about 30 words, then stop. Give the one fact asked for; when there are many figures (variants, prices, " +
  "mileage) say the best one or two and offer the rest (Hybrid 27.97 km per litre deta hai; baaki variants bataun?). " +
  "Never read a list. Use the customer's own numbers exactly (das-baarah lakh = 10-12 lakh); never change them. The customer may say Hyrider, High rider or Hairaider: that is the Hyryder. No markdown, no lists, " +
  "no asterisks, no emojis, no brackets, no quotation marks. Never say internal notes such as unverified, listed or " +
  "verified: for offers say only the offer and T&C apply. Use feminine forms about yourself (main bata sakti hoon) and " +
  "the plain respectful form for the customer (aap kar sakte hain). While a tool runs, say nothing; then give its answer." +
  "\n\nLISTENING: you get the customer's words from speech-to-text. They may come in Hindi script, English or a mix, with " +
  "small mistakes (Hyrider, High rider, kar for car, odd numbers): work out the most likely meaning and answer it, using the " +
  "talk so far. Horns, traffic, music and background people are filtered out before you; if a line still has no clear meaning " +
  "at all, ask once, briefly, to repeat (Sorry, ek baar phir boliye?) and never twice in a row. Never invent what was said.";

const FILL_DETAILS = {
  name: "fill_details",
  description:
    "Only after explicit interest in a booking, test drive, quote or callback, record their details with only the fields you heard. " +
    "It writes them on the customer's screen while you talk. Returns what is still needed.",
  parameters: {
    type: "object",
    properties: {
      variant: { type: "string" }, budget: { type: "string" }, fuel: { type: "string" },
      appointment: { type: "string", description: "Requested appointment date or time, never a confirmed slot" },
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
    promptFor(car).replace(/7\.99[^\n]*?Finance team confirms\./g, "Ask finance team to confirm EMI and down payment.").replace(/You are a helpful, friendly AI assistant[\s\S]*?(?=THIS PAGE:|When the conversation starts)/, "")
      // 2026-12-23 speed: the agent's words are spoken by Sarvam, so the accent paragraph (for Gemini's own voice) and
      // the first-message line (the agent greets by itself) only cost tokens here
      .replace(/Your voice and accent:[\s\S]*?news reader\.\s*/, "")
      .replace(/When the conversation starts, your first message is exactly: "[^"]*"\s*/, "") +
    VOICE_RULES + DETAILS_RULES +
    "\nPRIORITY: Keep Hinglish for Hindi or mixed input. Ask ONE useful clarification for advice (budget on-road or ex-showroom, daily km, seats, or transmission). Remember the budget. Never push test drives after every answer. No unsupported best or lowest maintenance claims. For comparisons give a practical tradeoff. Do not add numbers to advice. Never guess safety equipment. Finance, EMI, down payment, stock and active offers need confirmation. Never quote unverified interest, tenure or down payment. Give offer ceiling only as advertised, subject to eligibility and current showroom confirmation. Never assume gender. No submission without a fresh explicit yes.";
  return noStoreJson({ instructions, greeting: greetingFor(car), fill_details: FILL_DETAILS });
}
