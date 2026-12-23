import { noStoreJson } from "@/lib/server-env";

/**
 * Lina's "web crawler" (owner 2026-12-20: "jiske baare mein poocha uska page khol ke dikha de, jaise Neha mein"):
 * each finished turn goes to the TEST bot on 4063 (/rt/turn, the same page picker Neha's voice card uses: a car's
 * page, a service / insurance / location page, else the crawled website page that best matches). The answer's
 * `navigate` is the site page to open. The 4063 session is made on the first turn. Never the live bot on 4060.
 */
const BOT = process.env.GT_BOT_URL || "http://127.0.0.1:4063";

async function post(path: string, body: unknown) {
  const r = await fetch(BOT + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(9000),
  });
  return { status: r.status, j: (await r.json().catch(() => ({}))) as Record<string, unknown> };
}

export async function POST(req: Request) {
  const b = (await req.json().catch(() => null)) as { sid?: string; role?: string; text?: string; page?: string } | null;
  const role = b?.role === "assistant" ? "assistant" : "user";
  const text = String(b?.text ?? "").trim().slice(0, 1500);
  if (!text) return noStoreJson({ error: "text required" }, 400);
  try {
    let sid = typeof b?.sid === "string" && /^[\w-]{8,80}$/.test(b.sid) ? b.sid : "";
    if (!sid) {
      const page = typeof b?.page === "string" && b.page.startsWith("/") ? b.page.slice(0, 200) : "/";
      const s = await post("/session", { persona: "galaxy-toyota", context: { page: { url: "https://www.galaxytoyota.in" + page } } });
      sid = String(s.j.session_id ?? "");
      if (!sid) return noStoreJson({ error: "no session" }, 502);
    }
    let t = await post("/rt/turn", { session_id: sid, role, text });
    if (t.status === 404) {                    // the test bot restarted: a new session, then the turn again
      const s = await post("/session", { persona: "galaxy-toyota" });
      sid = String(s.j.session_id ?? "");
      t = await post("/rt/turn", { session_id: sid, role, text });
    }
    const nav = t.j.navigate as { path?: string; title?: string } | undefined;
    // "Okhla se connect karo": that location's Call / WhatsApp / Map buttons (the dial one opens the dialer), as Neha shows them
    const actions = ((t.j.actions as { kind?: string; label?: string; href?: string; auto?: boolean }[] | undefined) ?? [])
      .filter((a) => typeof a.href === "string" && /^(tel:\+?\d{10,13}|https:\/\/)/.test(a.href) && ["dial", "whatsapp", "page", "call"].includes(String(a.kind)))
      .map((a) => ({ kind: String(a.kind), label: String(a.label ?? ""), href: String(a.href), auto: a.auto === true }))
      .slice(0, 4);
    return noStoreJson({ sid, actions, navigate: nav && typeof nav.path === "string" ? { path: nav.path, title: nav.title ?? "" } : null });
  } catch (err) {
    // the page picker is optional (Neha on one offer page needs no page change): without the test bot the talk goes on
    console.warn("turn relay skipped (test bot not running)");
    return noStoreJson({ sid: "", actions: [], navigate: null, offline: true });
  }
}
