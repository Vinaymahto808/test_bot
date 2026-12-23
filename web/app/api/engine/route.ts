import { noStoreJson } from "@/lib/server-env";

/**
 * Which brain Neha uses: "s2s" (OpenAI Realtime, Groq if it cannot start), "groq" (Whisper + LLM + Edge voice) or "gemini"
 * (Gemini Live). Set VOICE_ENGINE in .env.local.
 * GET /api/engine?check=1 (owner 2026-12-22 "OpenAI ka S2S laga hua hai ki nahi, ye check karo"): also asks OpenAI for a
 * Realtime client secret through the helper (tools/edge_tts_server.py /s2s-mint), the same call a visitor's tap makes.
 * Reports ok, model and time; the secret itself is never returned.
 */
export const runtime = "nodejs";
const MINT_URL = process.env.S2S_MINT_URL || "http://127.0.0.1:4095/s2s-mint";

function engine(): "s2s" | "groq" | "gemini" | "livekit" {
  const e = (process.env.VOICE_ENGINE || "gemini").toLowerCase();
  return e === "groq" || e === "s2s" || e === "livekit" ? e : "gemini";
}

export async function GET(req: Request) {
  const e = engine();
  if (new URL(req.url).searchParams.get("check") !== "1") return noStoreJson({ engine: e });
  const t0 = Date.now();
  try {
    const r = await fetch(MINT_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ instructions: "Health check.", tools: [] }),
      signal: AbortSignal.timeout(15_000),
    });
    const j = (await r.json().catch(() => ({}))) as { value?: string; model?: string; error?: string };
    const ok = r.ok && !!j.value;
    return noStoreJson({
      engine: e,
      s2s: ok ? { ok: true, model: j.model ?? "", ms: Date.now() - t0 } : { ok: false, error: String(j.error || `mint ${r.status}`).slice(0, 300) },
      note: e === "s2s" ? (ok ? "OpenAI S2S is ON and working" : "VOICE_ENGINE=s2s but OpenAI did not answer: visitors get the Groq fallback")
                        : `VOICE_ENGINE=${e}: OpenAI S2S is not in use`,
    });
  } catch (err) {
    return noStoreJson({ engine: e, s2s: { ok: false, error: err instanceof Error ? err.message : String(err) },
      note: "the voice helper on 4095 did not answer" });
  }
}
