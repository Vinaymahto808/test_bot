import { configErrorResponse, errorResponse, noStoreJson, rejectUnlessSessionsAllowed, requireEnv } from "@/lib/server-env";

/**
 * POST /api/groq/stt  (body: audio/wav, one utterance) -> { text }
 *
 * Groq Whisper large-v3-turbo: ~0.5 s for a sentence. With a Roman-script Hinglish prompt it writes Hinglish in Roman
 * script ("Hyryder ka offer kya hai") instead of Devanagari (galaxy_toyota_bot, measured 2026-11-01).
 */
export const runtime = "nodejs";

const PROMPT = "Haan ji, Hyryder ka offer kya hai, mileage kitna hai, on-road price batao, test drive book karni hai, EMI kitni banegi.";
const MAX_BYTES = 16000 * 2 * 30 + 1000;   // 30 s of 16 kHz PCM16

// Whisper's well-known inventions on silence or noise: never a customer's question
const JUNK = /^(thank(s| you)( for watching)?|bye|you|subtitles by.*|\W*)$/i;

export async function POST(req: Request) {
  const refused = rejectUnlessSessionsAllowed();
  if (refused) return refused;
  let key: string;
  try {
    key = requireEnv("GROQ_API_KEY");
  } catch (err) {
    return configErrorResponse(err);
  }
  const audio = await req.arrayBuffer();
  if (audio.byteLength < 2000 || audio.byteLength > MAX_BYTES) return noStoreJson({ text: "" });
  const form = new FormData();
  form.append("file", new Blob([audio], { type: "audio/wav" }), "speech.wav");
  form.append("model", "whisper-large-v3-turbo");
  form.append("prompt", PROMPT);
  form.append("temperature", "0");
  form.append("response_format", "json");
  try {
    const r = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}` },
      body: form,
      signal: AbortSignal.timeout(10_000),
    });
    if (!r.ok) {
      const t = await r.text().catch(() => "");
      return errorResponse(502, "Awaaz samajh nahi aayi.", `groq stt ${r.status}: ${t.slice(0, 200)}`);
    }
    let text = String(((await r.json()) as { text?: string }).text ?? "").trim();
    if (JUNK.test(text) || text === PROMPT) text = "";
    return noStoreJson({ text });
  } catch (err) {
    return errorResponse(502, "Awaaz samajh nahi aayi.", err instanceof Error ? err.message : String(err));
  }
}
