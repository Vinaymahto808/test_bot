import { randomUUID } from "node:crypto";
import { AccessToken, RoomAgentDispatch, RoomConfiguration } from "livekit-server-sdk";
import { configErrorResponse, errorResponse, noStoreJson, rejectUnlessSessionsAllowed, requireEnv } from "@/lib/server-env";

/**
 * POST /api/lk-token { car } -> { url, token, room }
 *
 * Owner 2026-12-23 LiveKit: a ticket for ONE new room, valid 10 minutes, for one visitor. The token also asks LiveKit to
 * send the "neha" agent (agent/neha_agent.py) into that room, with the page's car. The API key and secret stay on this
 * server (.env.local); the browser only gets the signed ticket.
 */
export const runtime = "nodejs";

export async function POST(req: Request) {
  const refused = rejectUnlessSessionsAllowed();
  if (refused) return refused;
  let url: string, key: string, secret: string;
  try {
    url = requireEnv("LIVEKIT_URL");
    key = requireEnv("LIVEKIT_API_KEY");
    secret = requireEnv("LIVEKIT_API_SECRET");
  } catch (err) {
    return configErrorResponse(err);
  }
  const body = (await req.json().catch(() => null)) as { car?: unknown } | null;
  const car = String(body?.car ?? "").toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 40);
  const room = `neha-${randomUUID()}`;
  try {
    const at = new AccessToken(key, secret, { identity: `visitor-${randomUUID().slice(0, 8)}`, ttl: "10m" });
    at.addGrant({ room, roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: true });
    at.roomConfig = new RoomConfiguration({
      emptyTimeout: 30,
      maxParticipants: 3,
      agents: [new RoomAgentDispatch({ agentName: "neha", metadata: JSON.stringify({ car }) })],
    });
    return noStoreJson({ url, token: await at.toJwt(), room });
  } catch (err) {
    return errorResponse(500, "Voice call could not start.", err instanceof Error ? err.message : String(err));
  }
}
