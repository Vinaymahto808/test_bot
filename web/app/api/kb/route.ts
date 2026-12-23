import { noStoreJson } from "@/lib/server-env";
import { KB_TOOLS, runKbTool } from "@/lib/kb";

/** Gemini's tool calls from the browser (see lib/kb.ts). */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { name?: string; args?: Record<string, unknown> } | null;
  const name = String(body?.name ?? "");
  if (!KB_TOOLS.has(name)) return noStoreJson({ output: "Unknown tool." }, 400);
  const args = body?.args && typeof body.args === "object" ? body.args : {};
  return noStoreJson(await runKbTool(name, args));
}
