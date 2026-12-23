import {
  SESSION_MAX_SECONDS,
  SIMLI_MAX_IDLE_SECONDS,
  UPSTREAM_TIMEOUT_MS,
  configErrorResponse,
  errorResponse,
  noStoreJson,
  rejectUnlessSessionsAllowed,
  requireEnv,
  simliFaceId,
} from "@/lib/server-env";

/**
 * POST /api/simli-token -> { session_token }
 *
 * Mints a short-lived Simli session token. SIMLI_API_KEY never leaves the server.
 * Calls Simli's REST endpoint directly (same as generateSimliSessionToken from
 * simli-client) so the request can have a timeout.
 * Docs: https://docs.simli.com/api-reference/javascript
 */
export async function POST() {
  // TODO before deploying: check the user's session / rate limit here (see README "Before you deploy").
  const refused = rejectUnlessSessionsAllowed();
  if (refused) return refused;

  let apiKey: string;
  let faceId: string;
  try {
    apiKey = requireEnv("SIMLI_API_KEY");
    faceId = simliFaceId();
  } catch (err) {
    return configErrorResponse(err);
  }

  const config = {
    faceId,
    // Hard caps enforced by Simli: a forgotten tab can't bill for long.
    maxSessionLength: SESSION_MAX_SECONDS,
    // Seconds without audio sent to Simli: ends the session if the conversation goes quiet.
    maxIdleTime: SIMLI_MAX_IDLE_SECONDS,
    // Gemini's voice arrives in bursts (sendAudioData, only while the model speaks),
    // so Simli fills the gaps between them to keep the avatar moving naturally.
    handleSilence: true,
    // 16:9 video (Trinity-2's full frame), matching the aspect-video player in app/Components/VideoBox.tsx.
    // For a square layout use 768x768 and set the player to aspect-square.
    // all-pages card (2026-12-21): the card is portrait (phone), so the video is portrait too and the Galaxy Toyota
    // building background (pagebot_all/bg/gt_portrait_bg.jpg) shows above his head instead of being cropped away
    streaming_width: 720,
    streaming_height: 1280,
    // a little further away and lower, so the building and its Galaxy Toyota sign show above his head
    camera: { zoom: 0.82, pos_y_off: 0.12 },
    // Galaxy Toyota (2026-12-20): Neha's showroom background behind Lina (public/showroom_bg.jpg, uploaded to
    // Simli's /assets/backgrounds; its id in .env.local). Trinity-2 faces only.
    ...(process.env.SIMLI_BACKGROUND_ID?.trim() ? { background_id: process.env.SIMLI_BACKGROUND_ID.trim() } : {}),
  };

  let res: Response;
  try {
    res = await fetch("https://api.simli.ai/compose/token", {
      method: "POST",
      headers: { "x-simli-api-key": apiKey, "Content-Type": "application/json" },
      body: JSON.stringify(config),
      cache: "no-store",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch (err) {
    console.error("Simli token request failed:", err);
    return errorResponse(502, "Could not start the avatar session.", "The server could not reach Simli.");
  }

  const text = await res.text().catch(() => "");
  let data: { session_token?: string; warnings?: string[] } | null = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = null;
  }

  if (!res.ok || !data?.session_token) {
    // Simli's error body (e.g. INVALID_FACE_ID, 401) goes to the log; only shown to the browser in development.
    console.error("Simli token error:", res.status, text.slice(0, 500));
    return errorResponse(502, "Could not start the avatar session.", `Simli (${res.status}): ${text.slice(0, 300)}`);
  }

  if (data.warnings?.length) console.warn("Simli token warnings:", data.warnings);
  return noStoreJson({ session_token: data.session_token });
}
