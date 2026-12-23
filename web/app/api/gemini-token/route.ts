import { ApiError, GoogleGenAI, Modality, StartSensitivity, Type, type FunctionDeclaration } from "@google/genai";
import { avatar } from "@/app/avatar";
import { promptFor } from "@/lib/prompt";
import {
  SESSION_MAX_SECONDS,
  UPSTREAM_TIMEOUT_MS,
  configErrorResponse,
  errorResponse,
  noStoreJson,
  rejectUnlessSessionsAllowed,
  requireEnv,
} from "@/lib/server-env";

/**
 * POST /api/gemini-token -> { token, model }
 *
 * Mints a short-lived, single-use Gemini Live API ephemeral token with
 * GEMINI_API_KEY. The key never leaves the server; the browser opens the Live
 * API WebSocket with the token instead.
 *
 * The token is locked to the session config from app/avatar.ts (model, system
 * instruction, voice, AUDIO responses): with liveConnectConstraints set and no
 * lockAdditionalFields, every config field is locked, and the Live API ignores
 * any config the browser sends. The browser can only talk to that one agent.
 *
 *   uses: 1                  one Live session per token
 *   newSessionExpireTime     the session must start within 60 s
 *   expireTime               after SESSION_MAX_SECONDS (+ a margin) Gemini rejects
 *                            messages on the session and may close it: this is the
 *                            server-side cap, and it needs no timer on this server,
 *                            so it also holds on serverless hosts.
 *
 * Docs: https://aistudio.google.com/docs/live-api/ephemeral-tokens
 *       https://aistudio.google.com/docs/live-api/session-management
 */

export const runtime = "nodejs";

/** Time the browser has to open the Live session with the token. */
const NEW_SESSION_WINDOW_MS = 60_000;
/** A few seconds after Simli's own maxSessionLength, so the page normally ends first. */
const TOKEN_LIFETIME_MS = (SESSION_MAX_SECONDS + 15) * 1000;

const GT_TOOLS: FunctionDeclaration[] = [
  {
    name: "toyota_info",
    description:
      "Call this before saying any Galaxy Toyota fact that the PAGE CONTENT in your instructions does not show: model prices (ex-showroom and on-road), EMI, offers, specs, mileage, " +
      "variants, colours, safety, comparisons, showroom and service centre addresses, timings and phone numbers, warranty, insurance, " +
      "exchange, documents, service. Returns the exact answer from the dealership's data and website.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        question: { type: Type.STRING, description: "The customer's question as they asked it (Hinglish ok), with the car named earlier if they did not repeat it" },
      },
      required: ["question"],
    },
  },
  {
    name: "kb_search",
    description: "Search the Galaxy Toyota website for anything toyota_info had no answer for (policies, facilities, events, company information).",
    parameters: { type: Type.OBJECT, properties: { query: { type: Type.STRING } }, required: ["query"] },
  },
  {
    name: "initiate_phone_call",
    description:
      "The customer asks to be connected or to call a Galaxy Toyota location (\"Moti Nagar call lagao\", \"Okhla service centre se connect karo\"). " +
      "Opens their phone's dialer on that location's registered number. Returns the line to say.",
    parameters: {
      type: Type.OBJECT,
      properties: { location: { type: Type.STRING, description: "The location as the customer said it, e.g. 'Moti Nagar showroom'" } },
      required: ["location"],
    },
  },
];


export async function POST(req: Request) {
  const car = String(((await req.json().catch(() => null)) as { car?: unknown } | null)?.car ?? "").toLowerCase().slice(0, 40);
  // TODO before deploying: check the user's session / rate limit here (see README "Before you deploy").
  const refused = rejectUnlessSessionsAllowed();
  if (refused) return refused;

  let apiKey: string;
  try {
    apiKey = requireEnv("GEMINI_API_KEY");
  } catch (err) {
    return configErrorResponse(err);
  }

  // Ephemeral tokens are a v1beta (preview) Live API feature.
  const ai = new GoogleGenAI({ apiKey, httpOptions: { apiVersion: "v1beta" } });
  const now = Date.now();

  let tokenName: string | undefined;
  try {
    const token = await ai.authTokens.create({
      config: {
        uses: 1,
        expireTime: new Date(now + TOKEN_LIFETIME_MS).toISOString(),
        newSessionExpireTime: new Date(now + NEW_SESSION_WINDOW_MS).toISOString(),
        // Locked on the server: the browser can't change the model, prompt or voice.
        liveConnectConstraints: {
          model: avatar.gemini_model,
          config: {
            responseModalities: [Modality.AUDIO],
            systemInstruction: promptFor(car),
            speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: avatar.gemini_voice } } },
            // Galaxy Toyota knowledge (2026-12-20): answered by app/api/kb from test bot 4063
            tools: [{ functionDeclarations: GT_TOOLS }],
            // noisy places (2026-12-21): Gemini's own voice activity detection. LOW start sensitivity = a short noise or a
            // far voice does not count as the visitor starting to speak; 300 ms of speech is needed first.
            realtimeInputConfig: {
              automaticActivityDetection: {
                startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_LOW,
                prefixPaddingMs: 300,
                silenceDurationMs: 700,
              },
            },
            // the card shows the conversation as text, like Neha's
            outputAudioTranscription: {},
            inputAudioTranscription: {},
          },
        },
        abortSignal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      },
    });
    tokenName = token.name;
  } catch (err) {
    if (err instanceof ApiError) {
      console.error("Gemini auth_tokens error:", err.status, err.message);
      // Never forward a key-related message (it may describe the key); say what to fix instead.
      const keyProblem = err.status === 401 || err.status === 403 || /api[_ ]?key/i.test(err.message);
      const devDetail = keyProblem
        ? "GEMINI_API_KEY was rejected. Create a key at https://aistudio.google.com/apikey."
        : err.status === 429
          ? "Gemini (429): quota exceeded. On the free tier, wait a minute or check your limits at https://aistudio.google.com/rate-limit."
          : `Gemini (${err.status}): ${err.message.slice(0, 300)}`;
      return errorResponse(502, "Could not start the voice session.", devDetail);
    }
    console.error("Gemini auth_tokens request failed:", err);
    return errorResponse(502, "Could not start the voice session.", "The server could not reach Google.");
  }

  if (!tokenName?.startsWith("auth_tokens/")) {
    console.error("Gemini auth_tokens returned no usable token; refusing the session.");
    return errorResponse(502, "Could not start the voice session.");
  }

  return noStoreJson({ token: tokenName, model: avatar.gemini_model });
}
