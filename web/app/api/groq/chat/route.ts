import { locationIn, phoneCall, runKbTool, wantsCall } from "@/lib/kb";
import { DETAILS_RULES, INTERESTS, SHOWROOMS, TIMELINES, YES_NO, leadMissing, mergeLead, type Lead } from "@/app/utils/leadForm";
import { greetingFor, promptFor } from "@/lib/prompt";
import { configErrorResponse, errorResponse, noStoreJson, rejectUnlessSessionsAllowed, requireEnv } from "@/lib/server-env";

/**
 * POST /api/groq/chat  { car, history: [{role, content}], greet? } -> { text, actions }
 *
 * Owner 2026-12-22 (Gemini Live closed with 1011, free-tier limit): Neha's brain on Groq instead. The browser sends
 * what the visitor said (Groq Whisper, app/api/groq/stt) and the talk so far; this route asks Groq's LLM with the SAME
 * prompt the Gemini session used (lib/prompt.ts: page-only Hyryder knowledge, rules) and runs its tool calls on the
 * server (lib/kb.ts). The key stays on the server. Her voice is made from the reply by app/api/groq/tts.
 */
export const runtime = "nodejs";

const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
// bench 2026-12-05 (galaxy_toyota_bot run_toyota.ps1): qwen is the fastest with the best spoken Hinglish; gpt-oss-20b
// when qwen's free per-minute quota is used up
const MODELS = (process.env.GROQ_MODELS || "qwen/qwen3.8-27b,openai/gpt-oss-20b,openai/gpt-oss-120b").split(",").map((s) => s.trim()).filter(Boolean);

const VOICE_RULES =
  "\n\nVOICE OUTPUT: your reply is read aloud by a text-to-speech voice. Write Hindi and Hinglish in Roman script only " +
  "(never Devanagari), English when the customer speaks English. KEEP IT SHORT: at most two short sentences, about 30 " +
  "words, then stop. Give the one fact asked for; when there are many figures (variants, prices, mileage) say the best one " +
  "or two and offer the rest (Hybrid 27.97 km per litre deta hai; baaki variants bataun?). Never read a list. The customer " +
  "may write Hyrider, High rider or Hairaider: that is the Hyryder. No markdown, no lists, no asterisks, no emojis, no brackets, no quotation marks. Use feminine forms about yourself " +
  "(main bata sakti hoon) and the plain respectful form for the customer (aap kar sakte hain).";

/** Each free Groq model has its own per-minute token limit: a model that said 429 is skipped until its wait is over. */
const coolUntil = new Map<string, number>();
function coolDown(model: string, msg: string) {
  const m = /try again in (?:(\d+)m)?([\d.]+)s/i.exec(msg);
  const wait = m ? (+(m[1] || 0) * 60 + +m[2]) * 1000 : 20_000;
  coolUntil.set(model, Date.now() + Math.min(wait, 120_000));
}

const TOOLS = [
  {
    type: "function",
    function: {
      name: "toyota_info",
      description:
        "Call this before saying any Galaxy Toyota fact that the PAGE KNOWLEDGE in your instructions does not show: prices, EMI, offers, specs, " +
        "mileage, variants, colours, safety, comparisons, showroom and service centre addresses, timings and phone numbers, warranty, insurance, " +
        "exchange, documents, service. Returns the exact answer from the dealership's data.",
      parameters: {
        type: "object",
        properties: { question: { type: "string", description: "The customer's question as they asked it (Hinglish ok), with the car named" } },
        required: ["question"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "kb_search",
      description: "Search the Galaxy Toyota website for anything toyota_info had no answer for.",
      parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
    },
  },
  {
    type: "function",
    function: {
      name: "initiate_phone_call",
      description: "The customer asks to be connected to, to call, or for the number of a Galaxy Toyota location. Shows a Call button for it on their screen. Returns the line to say.",
      parameters: { type: "object", properties: { location: { type: "string", description: "The place and the kind, as the customer said it: e.g. Moti Nagar showroom, Okhla service centre, Moti Nagar bodyshop, U-Trust Shalimar" } }, required: ["location"] },
    },
  },
  // owner 2026-12-23: the details popup (same tools as the S2S engine; run here on the details the browser sends)
  {
    type: "function",
    function: {
      name: "fill_details",
      description: "Call this AT ONCE every time the customer says any of their details (even one), with only the fields you heard. It writes them on the customer's screen. Returns what is still needed.",
      parameters: {
        type: "object",
        properties: {
          interest: { type: "string", enum: INTERESTS }, name: { type: "string" },
          mobile: { type: "string", description: "10-digit mobile number, digits only" }, email: { type: "string" },
          showroom: { type: "string", enum: SHOWROOMS }, timeline: { type: "string", enum: TIMELINES },
          finance: { type: "string", enum: YES_NO }, exchange: { type: "string", enum: YES_NO },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "submit_details",
      description: "Sends the noted details to the Galaxy Toyota team. Only after the customer has said yes to sending them.",
      parameters: { type: "object", properties: {} },
    },
  },
];

type ChatMsg = { role: string; content?: string | null; tool_calls?: { id: string; function: { name: string; arguments: string } }[]; tool_call_id?: string; name?: string };

async function ask(key: string, model: string, messages: ChatMsg[]): Promise<ChatMsg> {
  const body: Record<string, unknown> = { model, messages, tools: TOOLS, tool_choice: "auto", temperature: 0.5, max_tokens: 400 };
  if (model.includes("qwen3")) body.reasoning_effort = "none";   // no hidden thinking: a voice reply needs none
  else if (model.includes("gpt-oss")) { body.reasoning_effort = "low"; body.include_reasoning = false; }
  const r = await fetch(GROQ_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(12_000),
  });
  if (!r.ok) {
    const t = await r.text().catch(() => "");
    throw new Error(`groq ${model} ${r.status}: ${t.slice(0, 500)}`);
  }
  const j = (await r.json()) as { choices?: { message?: ChatMsg }[] };
  const m = j.choices?.[0]?.message;
  if (!m) throw new Error(`groq ${model}: no message`);
  return m;
}

/** Spoken text only: no thinking tags, markdown or emojis. */
function clean(t: string): string {
  return t
    .replace(/<think>[\s\S]*?<\/think>/g, "")
    .replace(/\s*\([^)]*\)/g, "")          // "(Waiting for user response)", "(jaise ...)": never read aloud
    .replace(/[*_#`>|]/g, "")
    .replace(/\p{Extended_Pictographic}/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

export async function POST(req: Request) {
  const refused = rejectUnlessSessionsAllowed();
  if (refused) return refused;
  let key: string;
  try {
    key = requireEnv("GROQ_API_KEY");
  } catch (err) {
    return configErrorResponse(err);
  }
  const body = (await req.json().catch(() => null)) as { car?: unknown; history?: unknown; greet?: unknown; form?: Lead } | null;
  let form: Lead = body?.form && typeof body.form === "object" ? mergeLead({}, body.form as Record<string, unknown>).lead : {};
  if (!body?.form || !Object.keys(body.form).length) form = {};
  let submit = false;
  const car = String(body?.car ?? "").toLowerCase().slice(0, 40);
  if (body?.greet) return noStoreJson({ text: greetingFor(car), actions: [] });

  const hist = (Array.isArray(body?.history) ? body.history : [])
    .filter((m): m is { role: string; content: string } => !!m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
    .slice(-14)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 1200) }));
  if (!hist.length || hist[hist.length - 1].role !== "user") return noStoreJson({ error: "No question." }, 400);

  // the generic assistant boilerplate of the Gemini prompt adds tokens (the free per-minute limit) and nothing else
  const system = promptFor(car).replace(/You are a helpful, friendly AI assistant[\s\S]*?(?=THIS PAGE:|When the conversation starts)/, "");
  // safety nets for the details (the small models sometimes skip the tool): an email or a mobile number in the
  // customer's words is noted anyway, and the model is told what is already noted so it never asks twice
  const said = hist[hist.length - 1].content;
  const em = /[\w.+-]+@[\w-]+(\.[\w-]+)+/.exec(said)?.[0];
  const mo = /(?:\+?91[\s-]*)?([6-9](?:[\s-]*\d){9})(?!\d)/.exec(said)?.[1];
  if (em || mo) form = mergeLead(form, { ...(em ? { email: em } : {}), ...(mo ? { mobile: mo } : {}) }).lead;
  const noted = Object.entries(form).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join(", ");
  // "bhej do" only counts when she asked and the customer said yes (a model once sent the details unasked)
  const prevBot = [...hist].reverse().find((m) => m.role === "assistant")?.content || "";
  const agreed = /bhej|send/i.test(prevBot) && /\b(haan|han|ha|ji|yes|ok|okay|theek|thik|sahi|bhej|send|kar do|kardo)\b/i.test(said) && !/\b(nahi|nahin|mat|no|ruk)\b/i.test(said);
  const messages: ChatMsg[] = [{ role: "system", content: system + VOICE_RULES + DETAILS_RULES + (noted ? `\n\nALREADY NOTED (do not ask again): ${noted}.` : "") }, ...hist];
  let actions: unknown[] = [];
  const t0 = Date.now();
  let lastErr = "";
  const ready = MODELS.filter((m) => (coolUntil.get(m) ?? 0) <= Date.now());
  for (const model of ready.length ? ready : MODELS) {
    try {
      const msgs = [...messages];
      for (let round = 0; round < 3; round++) {
        const m = await ask(key, model, msgs);
        if (m.tool_calls?.length) {
          msgs.push({ role: "assistant", content: m.content ?? "", tool_calls: m.tool_calls });
          for (const c of m.tool_calls) {
            let args: Record<string, unknown> = {};
            try { args = JSON.parse(c.function.arguments || "{}"); } catch {}
            let res: { output: string; actions?: unknown };
            if (c.function.name === "fill_details") { const m = mergeLead(form, args); form = m.lead; res = { output: m.output }; }
            else if (c.function.name === "submit_details") {
              const miss = leadMissing(form);
              if (miss.length) res = { output: `Not sent: ${miss.join(" and ")} missing. Ask for it first.` };
              else if (!agreed) res = { output: "Not sent yet. First ask the customer: Ye details team ko bhej doon? Send only after they say yes." };
              else { submit = true; res = { output: `Sending now. Tell the customer in one short sentence that you are sending the details and the team will call them soon on the number ending ${String(form.mobile).slice(-4)}.` }; }
            }
            // the customer's own words carry "service" / "bodyshop" that the model sometimes drops (owner 2026-12-23)
            else if (c.function.name === "initiate_phone_call") res = await phoneCall({ location: `${String(args.location ?? "")} ${said}` });
            else res = await runKbTool(c.function.name, args);
            if (c.function.name === "initiate_phone_call" && Array.isArray(res.actions)) actions = actions.concat(res.actions);
            msgs.push({ role: "tool", tool_call_id: c.id, name: c.function.name, content: res.output });
          }
          continue;
        }
        const text = clean(m.content ?? "");
        if (!text) throw new Error(`groq ${model}: empty reply`);
        console.info(`[groq] ${model} ${Date.now() - t0} ms, ${round} tool round(s)`);
        // safety net: "Moti Nagar se connect karo" and the model only talked: the Call card comes anyway
        if (!actions.length && wantsCall(said) && (await locationIn(said))) {
          const pc = await phoneCall({ location: said });
          if (Array.isArray(pc.actions)) actions = actions.concat(pc.actions);
        }
        return noStoreJson({ text, actions, form, submit });
      }
      throw new Error(`groq ${model}: too many tool rounds`);
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
      if (/ 429:/.test(lastErr)) coolDown(model, lastErr);
      console.warn("[groq] model failed, trying the next:", lastErr);
    }
  }
  return errorResponse(502, "Neha abhi jawab nahi de pa rahi.", lastErr);
}
