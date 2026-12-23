"use client";

/**
 * Lina's card on the Galaxy Toyota site (owner 2026-12-20: "UI aur better, attractive, user dekh ke baat karna pasand
 * kare"). Video-first like the live-avatar products: a big stage with her name, a live dot, captions over the video and
 * a speaking / listening indicator; below it one-tap Test Drive / Call / WhatsApp, the conversation, suggestion chips
 * and the input. Calls open the phone's dialer from a hidden frame (navigating this page to tel: would hang up her
 * video); a phone only lets a page dial right after a tap, so a spoken "connect karo" shows a big Call button instead.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import cn from "./utils/TailwindMergeAndClsx";

export type Act = { kind: string; label: string; href: string; auto?: boolean };
export type Msg = { role: "bot" | "user"; text: string; open: boolean; acts?: Act[] };
export type Sheet = { mode: "acts"; acts: Act[] } | { mode: "call" | "whatsapp" } | null;
type Loc = { kind: string; area: string; phone: string; map: string; hours: string; path: string };

const CHIPS: [string, string][] = [
  ["₹", "Gaadi ki price"],
  ["🚗", "Kaunsi car lein?"],
  ["🔧", "Service book karni hai"],
  ["📍", "Showroom kahan hai?"],
  ["⚡", "Hybrid ka mileage"],
  ["🔁", "Exchange offer"],
];
// every Galaxy Toyota page has its own label, chips and test-drive line (/lina/api/page, from kb/pages.json)
type PageInfo = { label?: string; kind?: string; chips?: string[]; testdrive?: string };

/** Opens the dialer without leaving the page (see the note at the top). */
export function dialFromFrame(href: string) {
  const f = document.getElementById("lina-dial") as HTMLIFrameElement | null;
  if (f) f.src = href;
}

const wa = (phone: string, place: string) =>
  `https://wa.me/${phone.replace(/\D/g, "")}?text=${encodeURIComponent(`Namaste, main Galaxy Toyota website se Neha ke through aa raha/rahi hoon. Mujhe ${place} se baat karni hai.`)}`;

const Icon = {
  phone: (c = "") => (
    <svg className={c} width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1z" /></svg>
  ),
  wa: (c = "") => (
    <svg className={c} width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm5.3 14.1c-.2.6-1.3 1.2-1.8 1.2-.5.1-1 .2-3.3-.7-2.8-1.1-4.6-4-4.7-4.2-.1-.2-1.1-1.5-1.1-2.9s.7-2.1 1-2.4c.3-.3.6-.3.8-.3h.6c.2 0 .4 0 .6.5l.9 2.1c.1.2.1.4 0 .5l-.3.5-.4.4c-.1.1-.3.3-.1.6.2.3.8 1.3 1.7 2.1 1.2 1 2.1 1.3 2.4 1.5.3.1.5.1.6-.1l.9-1c.2-.3.4-.2.6-.1l2 .9c.3.1.5.2.5.3.1.1.1.6-.1 1.1z" /></svg>
  ),
  map: (c = "") => (
    <svg className={c} width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a7 7 0 0 0-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 0 0-7-7zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5z" /></svg>
  ),
  cal: (c = "") => (
    <svg className={c} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M16 3v4M8 3v4M3 10h18" /></svg>
  ),
  send: (c = "") => (
    <svg className={c} width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M3.4 20.4 21 12 3.4 3.6 3.4 10l12.6 2-12.6 2z" /></svg>
  ),
  mic: (c = "") => (
    <svg className={c} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="9" y="2" width="6" height="12" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v4" /></svg>
  ),
  vol: (muted: boolean) => (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M11 5 6 9H2v6h4l5 4V5z" />{muted ? <path d="m23 9-6 6m0-6 6 6" /> : <path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14" />}</svg>
  ),
  end: (c = "") => (
    <svg className={c} width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M12 9c-1.6 0-3.15.25-4.6.72v3.1c0 .39-.23.74-.56.9-.98.49-1.87 1.12-2.66 1.85-.18.18-.43.28-.7.28-.28 0-.53-.11-.71-.29L.29 13.08a1 1 0 0 1 0-1.41C3.34 8.78 7.46 7 12 7s8.66 1.78 11.71 4.67c.18.18.29.43.29.71 0 .28-.11.53-.29.71l-2.48 2.48c-.18.18-.43.29-.71.29-.27 0-.52-.11-.7-.28a11.3 11.3 0 0 0-2.67-1.85 1 1 0 0 1-.56-.9v-3.1A15 15 0 0 0 12 9z" /></svg>
  ),
  min: () => (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><path d="m6 9 6 6 6-6" /></svg>
  ),
  x: () => (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
  ),
};

/** A Call / WhatsApp / Map button for a location action. */
function ActButton({ a, big }: { a: Act; big?: boolean }) {
  const tel = a.href.startsWith("tel:");
  const kind = tel ? "call" : a.kind === "whatsapp" || a.href.includes("wa.me") ? "wa" : "map";
  const label = a.label.replace(/^[📞📍]\s*/u, "").replace(/^Call Now:\s*/, "Call ") || (tel ? "Call" : "Open");
  return (
    <a
      href={a.href}
      target={tel ? "lina-dial" : "_blank"}
      rel="noopener noreferrer"
      className={cn(
        "flex items-center justify-center gap-2 rounded-2xl font-semibold transition active:scale-[0.98]",
        big ? "px-4 py-3.5 text-[15px]" : "px-3 py-2.5 text-[13px]",
        kind === "call" && "bg-[#16a34a] text-white shadow-[0_6px_18px_rgba(22,163,74,.35)]",
        kind === "wa" && "bg-[#25d366] text-white",
        kind === "map" && "border border-[#d6d8dd] bg-white text-[#111]",
      )}
    >
      {kind === "call" ? Icon.phone() : kind === "wa" ? Icon.wa() : Icon.map()}
      <span className="truncate">{label}</span>
      {tel && <span className="whitespace-nowrap font-normal opacity-90">{a.href.slice(4).replace(/^\+91/, "+91 ")}</span>}
    </a>
  );
}

interface Props {
  name: string;
  status: "idle" | "starting" | "live";
  speaking: boolean;
  muted: boolean;
  setMuted: (f: (m: boolean) => boolean) => void;
  msgs: Msg[];
  error: string;
  start: () => void;
  /** a warm session: connected and silent, waiting for the visitor's tap */
  warm?: boolean;
  go?: () => void;
  end: () => void;
  sendText: (t: string) => void;
  videoRef: RefObject<HTMLVideoElement | null>;
  audioRef: RefObject<HTMLAudioElement | null>;
  sheet: Sheet;
  setSheet: (s: Sheet) => void;
  /** Neha: loudness of her voice now (0..1), so her body moves with what she says */
  voiceLevel?: () => number;
  /** Neha: her voice ~0.15 s before it is heard, for the lips */
  voiceAnalyser?: () => AnalyserNode | null;
}

export default function LinaCard(p: Props) {
  const [draft, setDraft] = useState("");
  const [locs, setLocs] = useState<Loc[]>([]);
  const chatRef = useRef<HTMLDivElement>(null);
  const toParent = (data: object) => window.parent !== window && window.parent.postMessage(data, window.location.origin);

  useEffect(() => {
    chatRef.current?.scrollTo({ top: chatRef.current.scrollHeight, behavior: "smooth" });
  }, [p.msgs]);
  useEffect(() => {
    if ((p.sheet?.mode === "call" || p.sheet?.mode === "whatsapp") && !locs.length)
      fetch("/lina/api/locations").then((r) => r.json()).then((j: { locations?: Loc[] }) => setLocs(j.locations ?? [])).catch(() => {});
  }, [p.sheet, locs.length]);

  const caption = useMemo(() => {
    const last = [...p.msgs].reverse().find((m) => m.role === "bot" && m.text);
    if (!last) return "";
    const t = last.text.trim();
    return t.length > 150 ? "…" + t.slice(-150).replace(/^\S*\s/, "") : t;
  }, [p.msgs]);

  const live = p.status === "live";
  // the page's popup (simli_auto.js) says how big the card is shown (owner 2026-12-22, mobile UI): "mini" = a small video
  // tile in the corner (face only; the videos and the audio stay mounted so the call goes on), "sheet" = bottom sheet
  // on a phone (room at the top for the grabber), "panel" = the normal card.
  const [mode, setMode] = useState<string>("panel");
  useEffect(() => {
    const m = new URLSearchParams(window.location.search).get("mode");   // after hydration, so server and client match
    if (m) setMode(m);
    const onMsg = (e: MessageEvent) => {
      if (e.origin === window.location.origin && e.data?.type === "lina:mode" && typeof e.data.mode === "string") setMode(e.data.mode);
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, []);
  const mini = mode === "mini";
  const [pg, setPg] = useState<PageInfo>({});
  useEffect(() => {
    const key = new URLSearchParams(window.location.search).get("car") || "";
    if (key) fetch("/lina/api/page?key=" + encodeURIComponent(key)).then((r) => r.json()).then((j: PageInfo) => setPg(j)).catch(() => {});
  }, []);
  const car = pg.label || "";
  // "🎁 Hyryder ka offer" -> icon + text, like CHIPS
  const chips: [string, string][] = pg.chips?.length ? pg.chips.map((c) => { const i = c.indexOf(" "); return [c.slice(0, i), c.slice(i + 1)]; }) : CHIPS;
  const closeAll = () => { p.end(); toParent({ type: "lina:close" }); };
  const groups = ["Showroom", "Service", "U-Trust", "Bodyshop"];

  const kindLine = pg.kind === "car" ? `Toyota ${car} expert` : pg.kind === "showroom" ? `${car} showroom` : car ? `${car} help` : "Toyota expert";
  const headline = pg.kind === "car" ? `Toyota ${car}` : pg.kind === "showroom" ? `${car} showroom` : car || "Toyota cars";
  const hasChat = p.msgs.some((m) => m.text || m.acts?.length);
  const lastActs = [...p.msgs].reverse().find((m) => m.acts?.length)?.acts;
  const ctaLabel = pg.kind === "service" ? "Service" : pg.kind === "insurance" ? "Quote" : "Test drive";
  const cta = () => p.sendText(pg.kind === "service" ? "Service book karni hai" : pg.kind === "insurance" ? "Insurance ka quote chahiye" : pg.testdrive || "Test drive book karni hai");

  return (
    <div className="relative h-[100dvh] overflow-hidden bg-[#0b0c0f] font-sans text-white">
      {/* the stage: him, full card. Before the live video: his own idle loop, so he never looks like a photo */}
      <NehaStage speaking={p.speaking} msgs={p.msgs} live={p.status === "live"} level={p.voiceLevel} analyser={p.voiceAnalyser} />
      {!mini && (<>
      <div className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-black/45 to-transparent" />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[34%] bg-gradient-to-t from-black/85 via-black/40 to-transparent" />

      {/* header */}
      <div className={cn("absolute inset-x-0 top-0 z-10 flex items-start justify-between px-4", mode === "sheet" ? "pt-7" : "pt-4")}>
        <div className="flex items-center gap-3">
          <div className="relative">
            <div className={cn("h-11 w-11 rounded-full bg-[url(/lina/neha/poster.jpg)] bg-[length:180%] bg-[position:50%_12%] bg-cover bg-center ring-2", live ? "ring-[#eb0a1e]" : "ring-white/70")} />
            <span className={cn("absolute -bottom-0.5 -right-0.5 h-3.5 w-3.5 rounded-full border-2 border-black", live ? "bg-[#22c55e]" : "bg-[#f59e0b]")} />
          </div>
          <div>
            <p className="flex items-center gap-1.5 text-[17px] font-extrabold leading-tight drop-shadow">
              {p.name}
              <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden><path fill="#eb0a1e" d="M12 1 15 4h4v4l3 4-3 4v4h-4l-3 3-3-3H5v-4l-3-4 3-4V4h4z" /><path d="m8 12 3 3 5-6" stroke="#fff" strokeWidth="2.4" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
              {live && <span className="ml-1 rounded bg-[#eb0a1e] px-1.5 py-[1px] text-[9.5px] font-bold tracking-[.12em]">LIVE</span>}
            </p>
            <p className="text-[12px] font-medium text-white/80 drop-shadow">Galaxy Toyota · {kindLine}</p>
          </div>
        </div>
        <button aria-label="Band karein" onClick={closeAll} className="lina-glass grid h-10 w-10 place-items-center rounded-full text-white ring-1 ring-white/25 transition hover:scale-105 active:scale-95">
          {Icon.x()}
        </button>
      </div>

      {/* state pill */}
      <div className="absolute inset-x-0 top-[74px] z-10 flex justify-center">
        {p.status === "starting" && !p.warm && (
          <span className="lina-glass relative overflow-hidden rounded-full px-4 py-2 text-[13px] font-semibold ring-1 ring-white/20">
            <span className="lina-shimmer absolute inset-0" />
            <span className="relative">{p.name} aa rahi hain…</span>
          </span>
        )}

      </div>

      {/* bottom: conversation over the video, chips, actions, input */}
      <div className="absolute inset-x-0 bottom-0 z-10 flex max-h-[64%] flex-col">
        {/* owner 2026-12-21: no chat history over his face; only a Call / WhatsApp card when he sends one */}
        {lastActs ? (
          <div className="lina-in mx-4 mb-2 flex flex-col gap-1.5 rounded-2xl bg-white/95 p-2.5 text-[#111] shadow-lg">
            {lastActs.map((a) => <ActButton key={a.href} a={a} />)}
          </div>
        ) : !hasChat ? (
          <div className="px-5 pb-3">
            <p className="text-[12px] font-semibold uppercase tracking-[.16em] text-[#ff5a66]">Aap dekh rahe hain</p>
            <p className="mt-0.5 text-[26px] font-black leading-[1.08] tracking-tight drop-shadow-lg">{headline}</p>
            <p className="mt-1.5 text-[13.5px] text-white/80">Offer, price, EMI ya test drive. Bas boliye, {p.name} turant batayengi.</p>
          </div>
        ) : null}
        {p.status === "idle" && !p.warm && (
          <div className="px-4 pb-3">
            <button onClick={p.start} className="lina-pulse flex w-full items-center justify-center gap-2 rounded-full bg-[#eb0a1e] py-3.5 text-[16px] font-extrabold shadow-[0_8px_24px_rgba(235,10,30,.5)] active:scale-[0.98]">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M7 4.5v15l13-7.5z" /></svg>
              {p.name} se video call karein
            </button>
          </div>
        )}
        {p.error && <p role="alert" className="mx-4 mb-1 rounded-xl bg-[#eb0a1e]/90 px-3 py-1.5 text-center text-[12.5px]">{p.error}</p>}

        {/* listening / speaking */}
        {live && (
          <div className="flex justify-center pb-2">
            <span className="lina-glass flex items-center gap-2 rounded-full px-3.5 py-1.5 text-[12.5px] font-medium ring-1 ring-white/15">
              {p.speaking ? (
                <><span className="lina-eq flex h-3.5 items-center gap-[3px] text-[#22c55e]"><i style={{ height: 14 }} /><i style={{ height: 14 }} /><i style={{ height: 14 }} /><i style={{ height: 14 }} /></span>Bol rahi hain</>
              ) : p.error?.startsWith("Mic ki permission") ? (
                // 2026-12-23: with the mic blocked she cannot hear, so the pill must not say "Sun rahi hoon"
                <>⌨️ Neeche type karke poochiye</>
              ) : (
                <><span className="relative flex h-2.5 w-2.5"><span className="lina-ping absolute inset-0 rounded-full bg-[#eb0a1e]" /><span className="relative h-2.5 w-2.5 rounded-full bg-[#eb0a1e]" /></span>Sun rahi hoon — boliye</>
              )}
            </span>
          </div>
        )}

        <div className="lina-noscroll flex shrink-0 gap-2 overflow-x-auto px-4 pb-2.5">
          {chips.map(([ic, t]) => (
            <button key={t} onClick={() => p.sendText(t)} className="lina-glass-l shrink-0 rounded-full px-3.5 py-2 text-[13px] font-medium ring-1 ring-white/25 transition hover:bg-white/25 active:scale-95">
              <span className="mr-1">{ic}</span>{t}
            </button>
          ))}
        </div>

        <div className="flex shrink-0 items-center gap-2 px-4 pb-2">
          <form
            className="lina-glass-l flex h-12 min-w-0 flex-1 items-center gap-2 rounded-full pl-4 pr-1.5 ring-1 ring-white/25"
            onSubmit={(e) => { e.preventDefault(); p.sendText(draft); setDraft(""); }}
          >
            <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Kuch bhi poochhiye…" className="h-full min-w-0 flex-1 bg-transparent text-[14.5px] text-white outline-none placeholder:text-white/60" />
            {draft.trim() ? (
              <button type="submit" aria-label="Send" className="grid h-9 w-9 place-items-center rounded-full bg-[#eb0a1e]">{Icon.send()}</button>
            ) : (
              <span className={cn("grid h-9 w-9 place-items-center rounded-full", live ? "lina-glow bg-[#eb0a1e]" : "bg-white/15 text-white/70")}>{Icon.mic()}</span>
            )}
          </form>
          <button aria-label="Call karein" onClick={() => p.setSheet({ mode: "call" })} className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-[#16a34a] shadow-[0_6px_18px_rgba(22,163,74,.45)] active:scale-95">{Icon.phone()}</button>
          <button aria-label="WhatsApp" onClick={() => p.setSheet({ mode: "whatsapp" })} className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-[#25d366] shadow-[0_6px_18px_rgba(37,211,102,.4)] active:scale-95">{Icon.wa()}</button>
        </div>
        {/* owner 2026-12-21: no Test drive button / footer line here, they hid his face */}
        <div className="pb-3" />
      </div>

      {/* bottom sheet: connect to a location */}
      {p.sheet && (
        <div className="absolute inset-0 z-20 flex flex-col justify-end bg-black/45" onClick={() => p.setSheet(null)}>
          <div className="lina-sheet max-h-[78%] overflow-y-auto rounded-t-[24px] bg-white p-4 text-[#111]" onClick={(e) => e.stopPropagation()}>
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[#d6d8dd]" />
            {p.sheet.mode === "acts" ? (
              <>
                <p className="mb-3 text-[17px] font-bold">Ek tap mein connect karein</p>
                <div className="flex flex-col gap-2">{p.sheet.acts.map((a) => <ActButton key={a.href} a={a} big />)}</div>
              </>
            ) : (
              <>
                <p className="text-[17px] font-bold">{p.sheet.mode === "call" ? "Kahan call karein?" : "WhatsApp par baat karein"}</p>
                <p className="mb-3 text-[12px] text-[#666]">Tap karte hi {p.sheet.mode === "call" ? "aapke phone mein number dial ho jayega" : "WhatsApp khul jayega"}.</p>
                {!locs.length && <div className="lina-shimmer h-24 rounded-xl bg-[#eef0f3]" />}
                {groups.map((g) => {
                  const rows = locs.filter((l) => l.kind === g);
                  if (!rows.length) return null;
                  return (
                    <div key={g} className="mb-3">
                      <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-[#8a8f98]">{g === "Showroom" ? "Showrooms" : g === "Service" ? "Service centres" : g}</p>
                      <div className="flex flex-col divide-y divide-[#eef0f3] rounded-2xl border border-[#e3e5e9]">
                        {rows.map((l) => (
                          <div key={l.kind + l.area} className="flex items-center gap-2 px-3 py-2.5">
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-[14px] font-semibold">{l.area}</p>
                              <p className="truncate text-[11.5px] text-[#777]">{l.hours || l.phone}</p>
                            </div>
                            {p.sheet?.mode === "call" ? (
                              <a href={"tel:" + l.phone} target="lina-dial" className="flex items-center gap-1.5 rounded-full bg-[#16a34a] px-3 py-2 text-[13px] font-semibold text-white">
                                {Icon.phone()}Call
                              </a>
                            ) : (
                              <a href={wa(l.phone, `${l.area} ${g.toLowerCase()}`)} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1.5 rounded-full bg-[#25d366] px-3 py-2 text-[13px] font-semibold text-white">
                                {Icon.wa()}Chat
                              </a>
                            )}
                            {l.map && (
                              <a href={l.map} target="_blank" rel="noopener noreferrer" aria-label="Map" className="grid h-9 w-9 place-items-center rounded-full border border-[#e3e5e9] text-[#444]">
                                {Icon.map()}
                              </a>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </>
            )}
            <button onClick={() => p.setSheet(null)} className="mt-1 w-full rounded-2xl bg-[#f1f2f4] py-3 text-[14px] font-semibold">Band karein</button>
          </div>
        </div>
      )}
      </>)}
      <iframe name="lina-dial" id="lina-dial" title="dialer" className="hidden" />
      {p.warm && !mini && (
        // the whole card is the button while warm: a tap anywhere on his face starts the talk
        <button onClick={p.go} aria-label={`${p.name} se baat karein`} className="absolute inset-0 z-40 flex items-end bg-transparent p-4">
          <span className="block w-full rounded-full bg-[#eb0a1e] px-5 py-4 text-center text-[17px] font-extrabold shadow-[0_8px_24px_rgba(235,10,30,.5)] lina-pulse">
            🔊 Tap karein — {p.name} se baat karein
          </span>
        </button>
      )}
    </div>
  );
}


/* Neha's face (owner 2026-12-22: "lips bhi awaaz ke saath match karo", "background white kyu aa rha", "frame load hone me
   time lag rha", earlier "improve body reaction while speaking"). Only her existing assets, no new video:
   - body: her calm filmed clips (idle + x_* expressions: brows and eyes acted, head and jaw from the calm loop), so the
     mouth area stays still and closed in the body;
   - lips: NehaLips (public/neha/lips, the Galaxy Toyota bot's own lip engine: a small net hears her voice ~0.1 s ahead and
     picks and bends her real filmed mouths), drawn on the body; tools/track_mouth.py measured where the mouth sits in
     every body frame (public/neha/track.json), so the lips stay on it;
   - reactions: the tone of the reply (visitor's question, then her first words) picks the expression (lively offers and
     greetings, calm "sorry / only Hyryder", medium facts); a curious face while the visitor talks, a "checking" face while
     the answer comes; a light head sway and nods that follow the loudness of her voice;
   - first paint: a transparent still of her (46 KB) at once, never a white poster; the clips and lips load behind it. */
type Tone = "lively" | "medium" | "calm";
const BODIES: Record<Tone, string[]> = {
  lively: ["x_enthusiastic", "x_happy", "x_proud", "x_friendly"],
  medium: ["x_explaining", "x_friendly", "x_check"],
  calm: ["x_reassuring", "x_apologetic", "x_concerned"],
};
const LISTEN = "x_curious", THINK = "x_check";
const vsrc = (k: string) => `/lina/neha/lo/${k}.webm`;
const CW = 480, CH = 670, LIP_SCALE = CW / 640; // the lips model works in 640 x 892 card px; the light clips are 0.75 of that

// her voice starts a moment before the words of her reply arrive, so the visitor's question guesses the tone first
const OTHER_CAR = /fortuner|innova|crysta|hycross|camry|glanza|taisor|legender|hilux|vellfire|rumion|land ?cruiser|corolla|etios/;
export function toneFromQuestion(q: string): Tone {
  const t = q.toLowerCase();
  if (OTHER_CAR.test(t) || /delivery|kab milegi|stock|complain|problem|sorry/.test(t)) return "calm";
  if (/offer|discount|benefit|deal|scheme|hi\b|hello|namaste/.test(t)) return "lively";
  return "medium";
}
export function toneOf(text: string): Tone {
  const t = text.toLowerCase();
  if (/sorry|maaf|sirf .*(bata|madad|jaankari)|nahi (de|bata) sakti|call ?back|team se|confirm kar|abhi .*nahi|kshama/.test(t)) return "calm";
  if (/offer|benefit|lakh tak|2027|bilkul|zaroor|badhiya|shaandaar|shandaar|best|welcome|hi! main|namaste|bahut|great|khushi/.test(t)) return "lively";
  return "medium";
}

type Lips = { hear: (an: AnalyserNode | null, now: number, delay?: number) => void; draw: (g: CanvasRenderingContext2D, now: number) => void; state: { closed: boolean; open: number } };
type LipsApi = { load: (o: { model: string; sprite: string }) => Promise<Lips | null> };
let lipsLib: Promise<LipsApi | null> | null = null;
const loadLipsLib = () => (lipsLib ??= new Promise((ok) => {
  const w = window as unknown as { NehaLips?: LipsApi };
  if (w.NehaLips) return ok(w.NehaLips);
  const s = document.createElement("script"); s.src = "/lina/neha/lips/lips.js?v=20261222m";   // versioned: browsers keep /neha/ files a day s.async = true;
  s.onload = () => ok(w.NehaLips ?? null); s.onerror = () => ok(null); document.head.appendChild(s);
}));

const STATIC = typeof window === "undefined" || !/[?&]expr=1(&|$)/.test(window.location.search);
// owner 2026-12-22 "eska body reaction nahi aa raha": her filmed expression bodies are back (curious while the visitor
// talks, checking while the answer comes, the reply's mood while she speaks); the head itself still does not sway or nod
// (STATIC), so the shake does not come back. ?static=1 = one calm body only, as before
const ONE_BODY = typeof window !== "undefined" && /[?&]static=1(&|$)/.test(window.location.search);

function NehaStage({ speaking, msgs, live, level, analyser }: { speaking: boolean; msgs: Msg[]; live: boolean; level?: () => number; analyser?: () => AnalyserNode | null }) {
  const cv = useRef<HTMLCanvasElement>(null);
  const paintedRef = useRef(false);
  const vids = useRef<Record<string, HTMLVideoElement>>({});
  const body = useRef("idle"), prev = useRef(""), fadeT0 = useRef(0);
  const lips = useRef<Lips | null>(null), track = useRef<Record<string, number[]>>({});
  const speakRef = useRef(speaking); speakRef.current = speaking;
  const lv = useRef(level); lv.current = level;
  const anRef = useRef(analyser); anRef.current = analyser;
  const tone = useRef<Tone | null>(null), started = useRef(0), turnN = useRef<Record<Tone, number>>({ lively: 0, medium: 0, calm: 0 });
  const [, force] = useState(0);
  const [painted, setPainted] = useState(false); // her clip is on the canvas: the still underneath can go
  // the popup's silent greeting (owner 2026-12-22: "popup aata hai, uska mouth reaction nahi aata"): before the first tap
  // the browser plays no sound, so the greeting's voice is read ahead of time (lips.analyse) and her lips follow it
  // silently, like Arjun's silent greeting clip. The tap then plays it with sound.
  const mime = useRef<{ at: (sec: number, now: number) => boolean; t0: number; dur: number } | null>(null);
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ pcm: Int16Array; rate: number }>).detail;
      const L = lips.current as (Lips & { mime?: (x: Float32Array, sr: number) => (sec: number, now: number) => boolean }) | null;
      if (!d?.pcm?.length) return;
      const run = (L2: typeof L) => {
        if (!L2?.mime) return;
        const x = new Float32Array(d.pcm.length);
        for (let i = 0; i < x.length; i++) x[i] = d.pcm[i] / 32768;
        mime.current = { at: L2.mime(x, d.rate), t0: performance.now(), dur: x.length / d.rate };
      };
      if (L) run(L); else setTimeout(() => run(lips.current as typeof L), 1500);   // the lips are still loading
    };
    window.addEventListener("neha:mime", on);
    return () => window.removeEventListener("neha:mime", on);
  }, []);

  const getV = useCallback((k: string) => {
    let v = vids.current[k];
    if (!v) {
      v = document.createElement("video");
      v.muted = true; v.loop = true; v.playsInline = true; v.preload = "auto"; v.crossOrigin = "anonymous"; v.src = vsrc(k);
      vids.current[k] = v;
    }
    return v;
  }, []);
  const setBody = useCallback((k: string) => {
    // owner 2026-12-22 "jaise Simli me static reh ke only mouth ka reaction": one calm body (her idle loop, with blinks),
    // only the lips move. ?expr=1 = the expression bodies as before
    if (ONE_BODY) k = "idle";
    if (body.current === k) return;
    const v = getV(k);
    if (v.readyState < 2) { v.play().catch(() => {}); return; } // not ready yet: stay on the current body
    if (k !== "idle") { try { v.currentTime = 0; } catch {} }
    v.play().catch(() => {});
    prev.current = body.current; body.current = k; fadeT0.current = performance.now();
    const t = window as unknown as { __nehaStage?: { bodies: string[] } };
    (t.__nehaStage ??= { bodies: [] }).bodies.push(k);
  }, [getV]);

  // load: idle first, then the other bodies, the lips and the track (the still covers the wait)
  useEffect(() => {
    const idle = getV("idle"); idle.play().catch(() => {});
    const rest = () => {
      [LISTEN, THINK, ...BODIES.lively, ...BODIES.medium, ...BODIES.calm].forEach((k) => getV(k).load());
      fetch("/lina/neha/track.json").then((r) => r.json()).then((j: { clips: Record<string, number[]> }) => { track.current = j.clips; }).catch(() => {});
      loadLipsLib().then((api) => api?.load({ model: "/lina/neha/lips/neha_lips.json", sprite: "/lina/neha/lips/neha_mouths_lo.webp" }))
        .then((l) => { lips.current = l ?? null; force((n) => n + 1); }).catch(() => {});
    };
    if (idle.readyState >= 2) rest(); else idle.addEventListener("loadeddata", rest, { once: true });
    return () => { Object.values(vids.current).forEach((v) => { v.pause(); v.removeAttribute("src"); v.load(); }); vids.current = {}; };
  }, [getV]);

  // what she is doing now
  const last = msgs[msgs.length - 1];
  const botNow = last && last.role === "bot" && last.open ? last.text : "";
  const userTalking = live && !speaking && !!last && last.role === "user";
  const userText = userTalking ? last.text : "";
  const lastQ = [...msgs].reverse().find((m) => m.role === "user")?.text ?? "";

  const pick = useCallback((t: Tone) => { const pool = BODIES[t]; const k = pool[turnN.current[t] % pool.length]; turnN.current[t]++; return k; }, []);
  // listening / thinking faces while the visitor talks and while the answer is on its way
  useEffect(() => {
    if (!userTalking) return;
    setBody(LISTEN);
    const t = setTimeout(() => setBody(THINK), 1400);
    return () => clearTimeout(t);
  }, [userTalking, userText, setBody]);
  // speaking: the expression of the reply's tone (her first words if they show a mood, else the question)
  useEffect(() => {
    if (!speaking) return;
    if (tone.current) return;
    const fromBot = toneOf(botNow);
    const t: Tone = fromBot !== "medium" ? fromBot : lastQ ? toneFromQuestion(lastQ) : "lively";
    tone.current = t; started.current = performance.now();
    ((window as unknown as { __nehaTone?: string[] }).__nehaTone ??= []).push(`start ${t} | bot="${botNow.slice(0, 50)}" | q="${lastQ.slice(0, 40)}"`);
    setBody(pick(t));
  }, [speaking, botNow, lastQ, pick, setBody]);
  // her words arrive: correct a wrong guess in the first 1.5 s
  useEffect(() => {
    const cur = tone.current;
    if (!cur || !speaking || botNow.trim().length < 12 || performance.now() - started.current > 1500) return;
    const want = toneOf(botNow);
    if (want === cur || want === "medium") return;
    ((window as unknown as { __nehaTone?: string[] }).__nehaTone ??= []).push(`fix ${cur}->${want} | bot="${botNow.slice(0, 50)}"`);
    tone.current = want; setBody(pick(want));
  }, [botNow, speaking, pick, setBody]);
  // a long answer: a fresh expression of the same mood every ~6 s; the end of the reply: back to calm after a short hold
  useEffect(() => {
    if (speaking) {
      const iv = setInterval(() => { if (tone.current) setBody(pick(tone.current)); }, 6000);
      return () => clearInterval(iv);
    }
    if (!tone.current) return;
    const t = setTimeout(() => { tone.current = null; setBody("idle"); }, 450);
    return () => clearTimeout(t);
  }, [speaking, pick, setBody]);

  // drawing: body (cross-fade on a change), lips on the mouth, light head movement from the voice
  useEffect(() => {
    const c = cv.current; if (!c) return;
    const g = c.getContext("2d"); if (!g) return;
    const still = new Image(); still.src = "/lina/neha/still.webp";
    let raf = 0, fast = 0, slow = 0, nodS = 0, talk = 0, lipA = 0, lastT = performance.now();
    const off = (k: string, v: HTMLVideoElement) => {
      const tr = track.current[k]; if (!tr || !tr.length) return [0, 0];
      const n = tr.length / 2, f = Math.min(n - 1, Math.floor(v.currentTime * 25) % n);
      return [tr[2 * f], tr[2 * f + 1]];
    };
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(0.1, (now - lastT) / 1000); lastT = now;
      const l = speakRef.current && lv.current ? lv.current() : 0;
      fast += (l - fast) * Math.min(1, dt * 18); slow += (l - slow) * Math.min(1, dt * 2.5);
      talk += ((speakRef.current ? 1 : 0) - talk) * Math.min(1, dt * 3);
      const s = now / 1000;
      // owner 2026-12-22 "bolte time kaap rahi hai upar neeche": the nod followed every syllable (Edge's voice is choppy)
      // and shook her 2 px many times a second. Now only a slow nod on the stress of a phrase, ~1 px, and a calmer sway.
      const nod = Math.max(0, Math.min(1, (fast - slow) * 5));
      nodS += (nod - nodS) * Math.min(1, dt * 2);
      const ang = STATIC ? 0 : talk * (0.3 * Math.sin(s * 0.9) + 0.12 * Math.sin(s * 1.7 + 1.3)) * (Math.PI / 180);
      const tx = STATIC ? 0 : talk * 1.0 * Math.sin(s * 0.5), ty = 5 + (STATIC ? 0 : talk * 1.0 * nodS); // +5: the cut bottom edge never shows
      g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, CW, CH);
      g.translate(CW / 2 + tx, CH + 30 + ty); g.rotate(ang); g.translate(-CW / 2, -(CH + 30));
      const cur = vids.current[body.current], pv = prev.current ? vids.current[prev.current] : null;
      const a = Math.min(1, (now - fadeT0.current) / 260);
      if (!cur || cur.readyState < 2) { if (still.complete && still.naturalWidth) g.drawImage(still, 0, 0, CW, CH); }
      else {
        if (!paintedRef.current) { paintedRef.current = true; setPainted(true); }
        if (pv && a < 1 && pv.readyState >= 2) { g.globalAlpha = 1; g.drawImage(pv, 0, 0, CW, CH); }
        g.globalAlpha = pv && a < 1 ? a : 1; g.drawImage(cur, 0, 0, CW, CH); g.globalAlpha = 1;
        if (a >= 1 && prev.current) { const p = vids.current[prev.current]; if (p && prev.current !== body.current) p.pause(); prev.current = ""; }
      }
      const L = lips.current;
      if (L) {
        const an = speakRef.current && anRef.current ? anRef.current() : null;
        const mm = mime.current, ms = mm ? (now - mm.t0) / 1000 : -1;
        if (mm && (speakRef.current || ms > mm.dur + 0.3)) mime.current = null;
        const miming = !!mime.current;
        if (miming) mm!.at(ms, now);
        else L.hear(an, now, 0.1);
        const want = speakRef.current || miming || !L.state.closed ? 1 : 0;
        lipA += (want - lipA) * Math.min(1, dt * (want ? 30 : 8));
        if (lipA > 0.02 && cur && cur.readyState >= 2) {
          const [dx, dy] = off(body.current, cur);
          g.save(); g.globalAlpha = lipA; g.translate(dx, dy); g.scale(LIP_SCALE, LIP_SCALE); L.draw(g, now); g.restore();
        }
      }
      const w = window as unknown as { __nehaStage?: { bodies: string[]; lips?: boolean; lipA?: number; open?: number; body?: string } };
      const st = (w.__nehaStage ??= { bodies: [] }); st.lips = !!L; st.lipA = lipA; (st as { lvl?: number }).lvl = l; st.open = L ? L.state.open : 0; st.body = body.current;
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, []);

  // she stands a little lower than the card's top so the Galaxy Toyota building and its sign show above and beside her
  return (
    <>
      {/* owner 2026-12-22 "Neha proper dikhe, attractive": studio backdrop (public/gt_studio.jpg): the showroom sharp at the top,
         out of focus behind her, a warm light behind her head and a dark floor, so she and her red polo stand out */}
      <div className="absolute inset-0 bg-[#121317] bg-[url(/lina/gt_studio.jpg)] bg-cover bg-top bg-no-repeat" aria-hidden />
      <div className="absolute inset-0 bg-[linear-gradient(to_bottom,rgba(0,0,0,.35)_0,transparent_22%)]" aria-hidden />
      {/* LOOK (owner 2026-12-22 "girl attractive lage"): the photo's lower part is a pale blur that showed through the
          soft edges of her hair and shoulders as a grey veil. Below the building it now fades into a deep studio dark,
          with a soft Toyota-red glow behind her shoulders, so she stands out clean and warm */}
      {/* in the page's HTML itself: she shows before any script has run (transparent, never a white box) */}
      {!painted && <img src="/lina/neha/still.webp" alt="" aria-hidden fetchPriority="high" className="absolute bottom-0 left-1/2 h-[82%] w-auto max-w-none -translate-x-1/2 translate-y-[5px]" style={{ filter: "brightness(1.06) saturate(1.12) contrast(1.04)" }} />}
      <canvas ref={cv} width={CW} height={CH} aria-hidden className="absolute bottom-0 left-1/2 h-[82%] w-auto max-w-none -translate-x-1/2" style={{ filter: "brightness(1.06) saturate(1.12) contrast(1.04)" }} />
    </>
  );
}
