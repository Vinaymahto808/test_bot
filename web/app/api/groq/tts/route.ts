import { sayFix } from "@/lib/sayfix";
import { errorResponse, rejectUnlessSessionsAllowed } from "@/lib/server-env";

/**
 * POST /api/groq/tts { text } -> PCM16 24 kHz mono, streamed. Neha's voice while the call starts (and if LiveKit cannot).
 * Deploy copy (2026-12-23): Sarvam Bulbul is called directly (SARVAM_API_KEY, server only; output linear16 = raw PCM,
 * so no ffmpeg and no voice helper). Without a Sarvam key it falls back to a voice helper at EDGE_TTS_URL, if one is set.
 */
export const runtime = "nodejs";
const SARVAM_URL = "https://api.sarvam.ai/text-to-speech/stream";
const EDGE_URL = process.env.EDGE_TTS_URL || "";

function sarvam(text: string, key: string) {
  return fetch(SARVAM_URL, {
    method: "POST",
    headers: { "api-subscription-key": key, "Content-Type": "application/json" },
    body: JSON.stringify({
      text, language_code: process.env.SARVAM_TTS_LANG || "hi-IN",
      speaker: process.env.SARVAM_TTS_SPEAKER || "simran_hi_automobile",
      model: process.env.SARVAM_TTS_MODEL || "bulbul:v4-flash",
      pace: Number(process.env.SARVAM_TTS_PACE || "1.0"), speech_sample_rate: 24000, output_audio_codec: "linear16",
    }),
    signal: AbortSignal.timeout(20_000),
  });
}

export async function POST(req: Request) {
  const refused = rejectUnlessSessionsAllowed();
  if (refused) return refused;
  const body = (await req.json().catch(() => null)) as { text?: unknown } | null;
  const text = sayFix(String(body?.text ?? "").trim().slice(0, 600));
  if (!text) return errorResponse(400, "No text.");
  try {
    const key = process.env.SARVAM_API_KEY?.trim();
    let r: Response | null = null;
    if (key) {
      r = await sarvam(text, key).catch(() => null);
      if (r && !r.ok) { console.error("sarvam tts", r.status); r = null; }
    }
    if (!r && EDGE_URL) {
      r = await fetch(EDGE_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }), signal: AbortSignal.timeout(20_000) });
    }
    if (!r || !r.ok || !r.body) return errorResponse(502, "Awaaz nahi ban payi.", "no voice (set SARVAM_API_KEY)");
    return new Response(r.body, { headers: { "Content-Type": "audio/L16;rate=24000", "Cache-Control": "no-store" } });
  } catch (err) {
    return errorResponse(502, "Awaaz nahi ban payi.", err instanceof Error ? err.message : String(err));
  }
}
