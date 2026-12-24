"use client";

import { runFormTool } from "./utils/leadForm";
import IconSparkleLoader from "@/media/IconSparkleLoader";
import { useCallback, useEffect, useRef, useState } from "react";
import DottedFace from "./Components/DottedFace";
import VideoBox from "./Components/VideoBox";
import cn from "./utils/TailwindMergeAndClsx";
import { PCM_RATE_16K, bytesToBase64, startMicCapture, type MicCapture } from "./utils/audio";
import { NehaVoice } from "./utils/nehaVoice";
import { armRecorder, attachRecorderMic, uploadActiveRecording } from "./utils/callRecorder";
import { GroqSession, type GroqSessionEvents } from "./utils/groqSession";
import { S2sSession } from "./utils/s2sSession";
import { LkSession } from "./utils/lkSession";

/** "s2s", "groq" or "gemini", from VOICE_ENGINE on the server (app/api/engine); asked once per page. */
type Engine = "s2s" | "groq" | "gemini" | "livekit";
let enginePromise: Promise<Engine> | null = null;
function voiceEngine(): Promise<Engine> {
  enginePromise ??= fetch("/lina/api/engine")
    .then((r) => r.json())
    .then((j: { engine?: string }) => (j.engine === "groq" || j.engine === "s2s" || j.engine === "livekit" ? j.engine : "gemini") as Engine)
    .catch(() => { enginePromise = null; return "gemini" as const; });
  return enginePromise;
}
import { explainGeminiClose } from "./utils/geminiErrors";
import { explainSimliError } from "./utils/simliErrors";
import LinaCard, { dialFromFrame, type Act, type Msg, type Sheet } from "./LinaCard";

/** Only a phone number or an https link (Call / WhatsApp / Map), labels without Neha's name. */
function cleanActs(list: unknown): Act[] {
  if (!Array.isArray(list)) return [];
  return list
    .filter((a) => a && typeof a.href === "string" && (/^tel:\+?\d{10,13}$/.test(a.href) || /^https:\/\//.test(a.href)))
    .map((a) => ({ kind: String(a.kind ?? ""), label: String(a.label ?? ""), href: String(a.href), auto: a.auto === true }))
    .slice(0, 4);
}

/**
 * Gemini Live API (WebSocket) speaking through a Simli avatar.
 *
 *   1. Microphone permission (echo cancellation on).
 *   2. Our server mints a Simli session token (POST /api/simli-token).
 *   3. Simli starts first; start() resolves when the avatar is on screen.
 *   4. Only then the Gemini session opens: our server mints a single-use ephemeral
 *      token locked to the model, prompt and voice (POST /api/gemini-token), and the
 *      page opens the Live API WebSocket with it. After setupComplete the mic streams
 *      PCM16 16 kHz to Gemini and the model greets first.
 *   5. Gemini's voice (PCM16 24 kHz) is resampled to 16 kHz and sent to Simli as raw
 *      PCM (sendAudioData). It is never played directly: the user hears Simli's
 *      in-sync voice only. On barge-in (serverContent.interrupted) Simli's buffer is cleared.
 *   6. Ending either side (button, Simli time/idle limit, Gemini closing or goAway,
 *      errors, unmount, pagehide) tears everything down.
 *
 * Docs: https://docs.simli.com/api-reference/javascript
 *       https://aistudio.google.com/docs/live-api/get-started-websocket
 *       https://aistudio.google.com/docs/live-api/ephemeral-tokens
 */

type Status = "idle" | "starting" | "live";

interface SimliGeminiProps {
  avatarName: string;
  /** "card": the Galaxy Toyota bubble card (Neha's layout); default: the starter's demo page. */
  variant?: "page" | "card";
  /** Start as soon as the card opens (the bubble click is the user's gesture). */
  autoStart?: boolean;
}


// Live API endpoint for ephemeral tokens (v1beta, "Constrained", token in access_token).
const GEMINI_WS_URL =
  "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained";
/** Mic chunk length sent to Gemini (Google recommends 20-40 ms). */
const MIC_CHUNK_MS = 40;
/** How long to wait for Gemini's setupComplete before giving up. */
const SETUP_TIMEOUT_MS = 15_000;
/** Text that starts the conversation, so the model greets first (the greeting rule is in the server-side prompt). */
const GREETING_TRIGGER = "Hello!";
/** A warm session nobody taps ends after this (Simli bills its seconds). */
const WARM_MAX_MS = 120_000;   // Neha (2026-12-22): no Simli, so a warm session costs nothing; Gemini free tier
function toParentFrame(data: object) {
  try { if (window.parent !== window) window.parent.postMessage(data, window.location.origin); } catch {}
}

// The Live API server messages this app handles.
// https://aistudio.google.com/api-reference/live#BidiGenerateContentServerMessage
type GeminiServerMessage = {
  setupComplete?: object;
  serverContent?: {
    modelTurn?: { parts?: { inlineData?: { mimeType?: string; data?: string } }[] };
    interrupted?: boolean;
    outputTranscription?: { text?: string };
    inputTranscription?: { text?: string };
    generationComplete?: boolean;
    turnComplete?: boolean;
  };
  goAway?: { timeLeft?: string };
  toolCall?: { functionCalls?: { id?: string; name?: string; args?: Record<string, unknown> }[] };
};

/** Galaxy Toyota facts come from test bot 4063 (/rt/tool, the same answers Neha speaks), through app/api/kb. */
async function runTool(name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  try {
    const r = await fetch("/lina/api/kb", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, args }) });
    return (await r.json()) as Record<string, unknown>;
  } catch {
    return { output: "The dealership data could not be reached right now. Offer a callback from the team." };
  }
}

/** A failure on the Gemini side: shown as is (Simli's error hints don't apply). */
class GeminiError extends Error {}

/** Reads `{ error }` from a failed response of our own API routes. */
async function routeError(res: Response, what: string, ErrorType: new (message: string) => Error = Error): Promise<Error> {
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  return new ErrorType(`${what} failed (${res.status}): ${body?.error ?? res.statusText}`);
}

const utf8 = new TextDecoder();

export default function SimliGemini({ avatarName, variant = "page", autoStart = false }: SimliGeminiProps) {
  const [status, setStatus] = useState<Status>("idle");
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [muted, setMuted] = useState(false);
  const [sheet, setSheet] = useState<Sheet>(null);
  /* Warm start (owner 2026-12-21: "scroll karte hi popup khule aur bolne lage"): the page asks for a warm session on
     the first scroll; Simli and Gemini connect with her sound off, no mic and no greeting. The visitor's first tap
     ("go") turns the sound on, she greets at once and the mic starts. A warm session nobody taps ends after
     WARM_MAX_MS, so a visitor who only scrolls costs at most that much Simli time. */
  const [warm, setWarm] = useState(false);
  const warmRef = useRef(false);
  const goPendingRef = useRef(false);
  // the page already played his recorded greeting clip (pagebot clips): the live model must not greet again
  const noGreetRef = useRef(false);
  const warmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingRef = useRef<string[]>([]);
  // the website page for each turn ("web crawler", like Neha): finished turns go to app/api/turn
  const sidRef = useRef("");
  const dialedRef = useRef({ href: "", t: 0 });
  /** "Okhla se connect karo": the location's buttons under her answer, and the dialer opens (once, like Neha's). */
  const showActs = useCallback((list: unknown) => {
    const acts = cleanActs(list);
    if (!acts.length) return;
    // owner 2026-12-23: on the website the page shows a small Call card beside her (page_auto.js); one tap dials. No big
    // sheet over her face, no dialer opening by itself.
    if (window.parent !== window && acts.some((a) => a.href.startsWith("tel:"))) {
      const hours = Array.isArray(list) ? String((list.find((x) => x && x.kind === "dial") as { hours?: unknown } | undefined)?.hours ?? "") : "";
      toParentFrame({ type: "lina:call", acts, hours });
      return;
    }
    setMsgs((m) => {
      const have = new Set(m.flatMap((x) => (x.acts ?? []).map((a) => a.href)));
      const add = acts.filter((a) => !have.has(a.href));
      if (!add.length) return m;
      return [...m.map((x) => ({ ...x, open: x.role === "bot" ? x.open : false })), { role: "bot" as const, text: "", open: false, acts: add }];
    });
    const dial = acts.find((a) => a.kind === "dial" && a.href.startsWith("tel:") && a.auto !== false);
    const now = Date.now();
    if (dial && !(dialedRef.current.href === dial.href && now - dialedRef.current.t < 20000)) {
      dialedRef.current = { href: dial.href, t: now };
      // A phone lets a page open the dialer only right after a tap (typed / chip question): then it dials at once.
      // A spoken "connect karo" has no tap, so the big one-tap Call sheet comes up.
      const ua = (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation;
      if (ua?.isActive) dialFromFrame(dial.href);
      setSheet({ mode: "acts", acts });
    }
  }, []);
  const userBufRef = useRef("");
  const botBufRef = useRef("");
  const postTurn = useCallback((role: "user" | "assistant", text: string) => {
    text = text.trim();
    if (!text || variant !== "card") return;
    let page = "/";
    try {
      page = window.parent.location.pathname;
    } catch {}
    fetch("/lina/api/turn", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sid: sidRef.current, role, text, page }) })
      .then((r) => r.json())
      .then((j: { sid?: string; navigate?: { path?: string } | null; actions?: unknown }) => {
        if (j.sid) sidRef.current = j.sid;
        if (role === "user") showActs(j.actions);
        if (j.navigate?.path && window.parent !== window) window.parent.postMessage({ type: "lina:page", path: j.navigate.path }, window.location.origin);
      })
      .catch(() => {});
  }, [variant, showActs]);
  const chatRef = useRef<HTMLDivElement>(null);

  /** Adds a streamed transcript piece to the open message of that speaker, or starts a new one. */
  const addText = useCallback((role: "bot" | "user", piece: string) => {
    if (!piece) return;
    setMsgs((m) => {
      const last = m[m.length - 1];
      if (last && last.role === role && last.open) return [...m.slice(0, -1), { ...last, text: last.text + piece }];
      return [...m.map((x) => ({ ...x, open: false })), { role, text: piece.replace(/^\s+/, ""), open: true }];
    });
  }, []);
  const [error, setError] = useState("");
  const [speaking, setSpeaking] = useState(false);

  // Simli's video and in-sync audio.
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);

  // Neha (2026-12-22): her voice plays here (utils/nehaVoice.ts); there is no Simli in this app
  const voiceRef = useRef<NehaVoice | null>(null);
  const mutedRef = useRef(false);
  const wsRef = useRef<WebSocket | null>(null);
  // the Groq engine's session (VOICE_ENGINE=groq): used in place of wsRef
  const groqRef = useRef<GroqSession | S2sSession | LkSession | null>(null);
  const sessEvRef = useRef<GroqSessionEvents | null>(null);
  /** S2S engine (owner 2026-12-22): the OpenAI Realtime call opens at the visitor's tap; if it cannot, Groq stays. */
  const upgradingRef = useRef<Promise<GroqSession | S2sSession | LkSession | null> | null>(null);
  /** owner 2026-12-22 "quick popup, turant bolna start kare": her greeting recorded once from the same S2S voice
   *  (public/neha/greet_<page>.pcm + .json). It plays the instant she may speak, while the live call connects behind it,
   *  and drives the popup's silent greeting lips (no Groq/TTS call on page load). Missing file: the old path. */
  const greetRef = useRef<Promise<{ pcm: Int16Array; text: string } | null> | null>(null);
  const recordedGreeting = () => {
    if (greetRef.current) return greetRef.current;
    const car = new URLSearchParams(window.location.search).get("car") || "";
    if (!/^[a-z0-9_]{1,40}$/.test(car)) return (greetRef.current = Promise.resolve(null));
    greetRef.current = Promise.all([
      fetch(`/lina/neha/greet_${car}.pcm`).then((r) => (r.ok ? r.arrayBuffer() : null)),
      fetch(`/lina/neha/greet_${car}.json`).then((r) => (r.ok ? r.json() : null)),
    ]).then(([b, j]: [ArrayBuffer | null, { text?: string } | null]) => (b && b.byteLength > 4800 && j?.text ? { pcm: new Int16Array(b.slice(0, b.byteLength & ~1)), text: j.text } : null))
      .catch(() => null);
    return greetRef.current;
  };
  const upgradeToS2s = useCallback((): Promise<GroqSession | S2sSession | LkSession | null> => {
    upgradingRef.current ??= upgradeOnce().finally(() => { upgradingRef.current = null; });
    return upgradingRef.current;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const upgradeOnce = async (): Promise<GroqSession | S2sSession | LkSession | null> => {
    const g = groqRef.current;
    const eng = await voiceEngine();
    if (!g || !(g instanceof GroqSession) || (eng !== "s2s" && eng !== "livekit") || !voiceRef.current || !sessEvRef.current) return g;
    const car = new URLSearchParams(window.location.search).get("car") || "";
    // owner 2026-12-23: VOICE_ENGINE=livekit, the call goes through a LiveKit room (agent/neha_agent.py)
    const s = eng === "livekit" ? new LkSession(car, voiceRef.current, sessEvRef.current) : new S2sSession(car, voiceRef.current, sessEvRef.current);
    try {
      await s.open();
    } catch (err) {
      console.warn(`${eng} could not start, Groq answers:`, err);
      s.close();
      return groqRef.current;
    }
    if (groqRef.current !== g) { s.close(); return groqRef.current; }
    g.close();
    groqRef.current = s;
    console.info(`[engine] ${eng}`);
    return s;
  };
  const micStreamRef = useRef<MediaStream | null>(null);
  const micCaptureRef = useRef<MicCapture | null>(null);
  // Set when Gemini announces it will close the connection (goAway).
  const goAwayRef = useRef(false);
  // Bumped on every cleanup, so an in-flight start() can tell it was cancelled.
  const attemptRef = useRef(0);

  /** Idempotent: safe to call from any handler, any number of times. */
  const cleanup = useCallback(() => {
    attemptRef.current += 1;

    // Hyryder only: stop the recorder and file what we have if no lead submitted it yet
    void uploadActiveRecording();
    micCaptureRef.current?.stop();
    micCaptureRef.current = null;
    micStreamRef.current?.getTracks().forEach((t) => t.stop());
    micStreamRef.current = null;

    const ws = wsRef.current;
    wsRef.current = null;
    if (ws && ws.readyState <= WebSocket.OPEN) ws.close(1000);

    goAwayRef.current = false;

    groqRef.current?.close();
    groqRef.current = null;

    voiceRef.current?.close();
    voiceRef.current = null;

    setSpeaking(false);
    warmRef.current = false;
    setWarm(false);
    if (warmTimerRef.current) clearTimeout(warmTimerRef.current);
    warmTimerRef.current = null;
  }, []);

  /** End the whole conversation, optionally telling the user why. */
  const end = useCallback(
    (message?: string) => {
      cleanup();
      setStatus("idle");
      if (message) setError(message);
    },
    [cleanup],
  );


  const handleGeminiMessage = useCallback(
    (msg: GeminiServerMessage) => {
      const content = msg.serverContent;
      if (content?.inputTranscription?.text) { console.info("[heard]", content.inputTranscription.text);
        addText("user", content.inputTranscription.text);
        userBufRef.current += content.inputTranscription.text;
      }
      if (content?.outputTranscription?.text) {
        if (userBufRef.current.trim()) postTurn("user", userBufRef.current);   // her answer started: their words are complete
        userBufRef.current = "";
        addText("bot", content.outputTranscription.text);
        botBufRef.current += content.outputTranscription.text;
      }
      if (content?.turnComplete) {
        setMsgs((m) => m.map((x) => ({ ...x, open: false })));
        if (userBufRef.current.trim()) postTurn("user", userBufRef.current);
        if (botBufRef.current.trim()) postTurn("assistant", botBufRef.current);
        userBufRef.current = botBufRef.current = "";
      }
      if (content) {
        // One event can carry several parts (audio and transcript): handle every part.
        for (const part of content.modelTurn?.parts ?? []) {
          const blob = part.inlineData;
          // Audio is "audio/pcm;rate=24000"; skip anything else (the model only answers with audio).
          if (blob?.data && voiceRef.current && (!blob.mimeType || blob.mimeType.startsWith("audio/pcm"))) {
            voiceRef.current.push(blob.data, blob.mimeType);
          }
        }
        if (content.interrupted) { console.info("[interrupted]");
          // Barge-in: Gemini cancelled its reply; drop what she hasn't said yet.
          voiceRef.current?.clear();
        }
      }
      if (msg.toolCall?.functionCalls?.length) {
        const ws = wsRef.current;
        void Promise.all(
          msg.toolCall.functionCalls.map(async (c) => {
            const response = await runTool(c.name ?? "", c.args ?? {});
            if (c.name === "initiate_phone_call") showActs(response.actions);
            const { actions: _a, ...rest } = response;   // the buttons are for the screen, not for the model
            void _a;
            return { id: c.id, name: c.name, response: rest };
          }),
        ).then((functionResponses) => {
          if (ws && wsRef.current === ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ toolResponse: { functionResponses } }));
        });
      }
      if (msg.goAway) {
        // Gemini will close this connection soon (session/connection time limit).
        // The close handler ends the conversation with a clear message.
        console.info("Gemini goAway, time left:", msg.goAway.timeLeft);
        goAwayRef.current = true;
      }
    },
    [addText, postTurn, showActs],
  );

  const start = useCallback(async (opts?: { warm?: boolean }) => {
    // A normal start runs from a click, so the browser allows audio playback. A warm start runs from a scroll: no
    // sound, no mic, until go().
    const isWarm = !!opts?.warm;
    const t0 = performance.now();
    const mark = (what: string) => console.info(`[timing] ${isWarm ? "warm" : "start"} ${what} ${Math.round(performance.now() - t0)} ms`);
    cleanup();
    const attempt = attemptRef.current;
    const cancelled = () => attemptRef.current !== attempt;
    setError("");
    setStatus("starting");

    try {
      // 1. Microphone (a warm start asks for it at go()).
      if (!isWarm) {
        const mic = await navigator.mediaDevices.getUserMedia({
          // the browser's own echo + noise cancelling, and voice isolation where the phone has it; no auto gain, which would
        // lift distant voices up to speaking level when he is quiet (the noise gate in utils/audio.ts needs real levels)
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: false, voiceIsolation: true } as MediaTrackConstraints,
        });
        if (cancelled()) {
          mic.getTracks().forEach((t) => t.stop());
          return;
        }
        micStreamRef.current = mic;
        attachRecorderMic(mic);
      }
      const car = new URLSearchParams(window.location.search).get("car") || "";
      // her voice: silent in a warm start (no sound before the visitor's first touch), unmuted by go()
      const voice = new NehaVoice(setSpeaking);
      voiceRef.current = voice;
      voice.setMuted(isWarm || mutedRef.current);
      if (!isWarm) void voice.resume();
      void armRecorder(voice.context, voice.recordTap, car, cancelled).catch((err) => console.warn("[recorder] not armed:", err));

      // Groq engine (owner 2026-12-22): no socket to open, so a warm start is ready at once
      if ((await voiceEngine()) !== "gemini") {
        if (cancelled()) return;
        groqRef.current = new GroqSession(car, voice, sessEvRef.current = {
          onBotDelta: (t) => { setError(""); addText("bot", t); },
          onBotPost: (t) => postTurn("assistant", t),
          onUser: (t) => {
            setMsgs((m) => [...m.map((x) => ({ ...x, open: false })), { role: "user", text: t, open: false }]);
            postTurn("user", t);
          },
          onBot: (t) => {
            setError("");
            addText("bot", t);
            postTurn("assistant", t);
          },
          onBotDone: () => setMsgs((m) => m.map((x) => ({ ...x, open: false }))),
          onActions: showActs,
          onError: (e) => setError(e),
          onForm: (n, a) => runFormTool(n, a, car),
        });
        mark("groq ready");
        if (isWarm) {
          warmRef.current = true;
          setWarm(true);
          setStatus("live");
          toParentFrame({ type: "lina:warm-ready" });
          const gs = groqRef.current;
          void recordedGreeting().then((rg) => (rg ? rg.pcm : gs.prepare())).then((pcm) => {
            // the popup's silent greeting: her lips say it without sound until the first tap (LinaCard NehaStage)
            if (pcm && warmRef.current && !cancelled()) window.dispatchEvent(new CustomEvent("neha:mime", { detail: { pcm, rate: 24000 } }));
          });
          void upgradeToS2s();   // S2S engine: the call is ready before the tap
          warmTimerRef.current = setTimeout(() => {
            if (warmRef.current) { end(); toParentFrame({ type: "lina:warm-ended" }); }
          }, WARM_MAX_MS);
          if (goPendingRef.current) void goRef.current();
          return;
        }
        let said = "";
        if (!noGreetRef.current) {                           // recorded greeting at once; the live call connects behind it
          const rg = await recordedGreeting();
          if (rg && !cancelled()) {
            voice.pushBytes(new Uint8Array(rg.pcm.buffer, rg.pcm.byteOffset, rg.pcm.byteLength));
            said = rg.text; sessEvRef.current?.onBot(said);
            setTimeout(() => sessEvRef.current?.onBotDone(), Math.round((rg.pcm.length / 24000) * 1000));
            mark("recorded greeting playing");
          }
        }
        const sess = (await upgradeToS2s()) ?? groqRef.current;
        if (cancelled() || !sess) return;
        await sess.startMic(micStreamRef.current!);
        if (cancelled()) return;
        if (said) sess.noteSaid(said);
        else if (!noGreetRef.current) void sess.greet();
        setStatus("live");
        toParentFrame({ type: "lina:live" });
        for (const t of pendingRef.current.splice(0)) {
          setMsgs((m) => [...m.map((x) => ({ ...x, open: false })), { role: "user", text: t, open: false }]);
          postTurn("user", t);
          void sess.reply(t);
        }
        return;
      }

      // 4. Gemini Live, opened in parallel with Simli (2026-12-21): both take seconds, neither needs the other.
      const geminiP = (async (): Promise<WebSocket | null> => {
        // 4. Gemini Live: a single-use token locked to the server-side config (see app/api/gemini-token).
        // page-wise (2026-12-21): the offer page the bubble sits on names its car (?car=taisor on /lina/embed)
        const car = new URLSearchParams(window.location.search).get("car") || "";
        const geminiRes = await fetch("/lina/api/gemini-token", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ car }) });
        if (!geminiRes.ok) throw await routeError(geminiRes, "Voice session", GeminiError);
        const { token, model } = (await geminiRes.json()) as { token: string; model: string };
        mark("gemini token");
        if (cancelled()) return null;

        const ws = new WebSocket(`${GEMINI_WS_URL}?access_token=${encodeURIComponent(token)}`);
        ws.binaryType = "arraybuffer"; // Gemini sends JSON in binary frames
        wsRef.current = ws;

        // Resolves on setupComplete; rejects if the socket closes or errors first.
        let setupDone: () => void = () => {};
        let setupFailed: (err: Error) => void = () => {};
        const setupComplete = new Promise<void>((resolve, reject) => {
          setupDone = resolve;
          setupFailed = reject;
        });
        let isSetUp = false;

        ws.onopen = () => {
          // The config (prompt, voice, modality) is locked in the token; only the model is named here.
          ws.send(JSON.stringify({ setup: { model: `models/${model}` } }));
        };
        ws.onmessage = (ev) => {
          if (wsRef.current !== ws) return;
          let msg: GeminiServerMessage;
          try {
            const text = typeof ev.data === "string" ? ev.data : utf8.decode(ev.data as ArrayBuffer);
            msg = JSON.parse(text) as GeminiServerMessage;
            if (!msg || typeof msg !== "object") throw new Error("not an object");
          } catch (err) {
            console.warn("Ignoring unreadable Gemini message:", err);
            return;
          }
          if (msg.setupComplete && !isSetUp) {
            isSetUp = true;
            setupDone();
          }
          handleGeminiMessage(msg);
        };
        ws.onerror = () => {
          // A close event with the code always follows; the reason is reported there.
          console.warn("Gemini WebSocket error");
        };
        ws.onclose = (ev) => {
          const message = goAwayRef.current
            ? "The conversation reached Gemini's session time limit. Click Test Interaction to start a new one."
            : ev.code === 1000 && !ev.reason
              ? "Gemini ended the conversation."
              : explainGeminiClose(ev.code, ev.reason);
          if (!isSetUp) {
            setupFailed(new GeminiError(message));
            return;
          }
          // Gemini closed the session (time limit, token expiry, error). Our own close clears wsRef first.
          if (wsRef.current === ws) end(message);
        };

        const timeout = setTimeout(() => setupFailed(new GeminiError("Gemini didn't finish setting up the session in time.")), SETUP_TIMEOUT_MS);
        try {
          await setupComplete;
        } finally {
          clearTimeout(timeout);
        }
        return ws;
      })();
      geminiP.catch(() => {});   // awaited below; this only stops an unhandled-rejection warning if Simli fails first

      const ws = await geminiP;
      if (cancelled() || !ws) return;

      mark("gemini ready");
      if (isWarm) {
        // Connected and silent: the page shows her live face; go() does the rest.
        warmRef.current = true;
        setWarm(true);
        setStatus("live");
        toParentFrame({ type: "lina:warm-ready" });
        warmTimerRef.current = setTimeout(() => {
          if (warmRef.current) {
            end();
            toParentFrame({ type: "lina:warm-ended" });
          }
        }, WARM_MAX_MS);
        if (goPendingRef.current) void goRef.current();
        return;
      }
      const mic = micStreamRef.current!;

      // 5. Stream the microphone to Gemini (PCM16 16 kHz).
      const capture = await startMicCapture(mic, PCM_RATE_16K, MIC_CHUNK_MS, (pcm) => {
        if (wsRef.current !== ws || ws.readyState !== WebSocket.OPEN) return;
        const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
        ws.send(
          JSON.stringify({ realtimeInput: { audio: { data: bytesToBase64(bytes), mimeType: `audio/pcm;rate=${PCM_RATE_16K}` } } }),
        );
      });
      if (cancelled()) {
        capture.stop();
        return;
      }
      micCaptureRef.current = capture;

      // The model greets first (unless the page's greeting clip already did).
      if (!noGreetRef.current) ws.send(JSON.stringify({ realtimeInput: { text: GREETING_TRIGGER } }));
      setStatus("live");
      toParentFrame({ type: "lina:live" });
      // a question tapped on the page's board before the session was up
      for (const t of pendingRef.current.splice(0)) {
        setMsgs((m) => [...m.map((x) => ({ ...x, open: false })), { role: "user", text: t, open: false }]);
        postTurn("user", t);
        ws.send(JSON.stringify({ realtimeInput: { text: t } }));
      }
    } catch (err) {
      if (cancelled()) return; // the user pressed stop, or the page went away
      console.error("Start failed:", err);
      if (isWarm) {
        // a warm start that fails (daily cap reached, network) stays quiet: the tap starts a normal session
        cleanup();
        setStatus("idle");
        toParentFrame({ type: "lina:warm-ended" });
        if (goPendingRef.current) { goPendingRef.current = false; void startRef.current(); }
        return;
      }
      const raw = err instanceof Error ? err.message : String(err);
      const message =
        err instanceof DOMException && err.name === "NotAllowedError"
          ? "Microphone access was blocked. Allow it in the browser and try again."
          : err instanceof GeminiError
            ? raw
            : explainSimliError(raw);
      end(message);
    }
  }, [cleanup, end, handleGeminiMessage, postTurn, addText, showActs]);
  const startRef = useRef(start);
  startRef.current = start;

  /** The visitor's first tap on a warm session: sound on, she greets at once, then the mic starts. */
  const go = useCallback(async (opts?: { noGreeting?: boolean }) => {
    if (opts) noGreetRef.current = !!opts.noGreeting;
    if (!warmRef.current) {
      if (status === "starting") { goPendingRef.current = true; return; }   // the warm start finishes first
      if (status === "idle") void start();
      return;
    }
    goPendingRef.current = false;
    warmRef.current = false;
    setWarm(false);
    if (warmTimerRef.current) clearTimeout(warmTimerRef.current);
    warmTimerRef.current = null;
    let g = groqRef.current;
    if (g) {
      const attempt = attemptRef.current;
      if (voiceRef.current) { voiceRef.current.setMuted(mutedRef.current); await voiceRef.current.resume(); }
      // the page started her without a tap (the browser said sound is allowed): if it still is not, the page's next tap resumes it
      if (voiceRef.current && !voiceRef.current.audible) toParentFrame({ type: "lina:need-tap" });
      let said = "";
      if (!noGreetRef.current) {
        const rg = await recordedGreeting();
        if (rg && voiceRef.current) {                       // her voice starts now; the live call connects meanwhile
          voiceRef.current.pushBytes(new Uint8Array(rg.pcm.buffer, rg.pcm.byteOffset, rg.pcm.byteLength));
          said = rg.text;
          sessEvRef.current?.onBot(said);
          setTimeout(() => sessEvRef.current?.onBotDone(), Math.round((rg.pcm.length / 24000) * 1000));
          console.info("[timing] recorded greeting playing");
        }
      }
      g = (await upgradeToS2s()) ?? g;
      if (said) g.noteSaid(said);
      else if (!noGreetRef.current) void g.greet();   // she speaks while the mic is set up
      for (const t of pendingRef.current.splice(0)) {
        setMsgs((m) => [...m.map((x) => ({ ...x, open: false })), { role: "user", text: t, open: false }]);
        postTurn("user", t);
        void g.reply(t);
      }
      try {
        const mic = await navigator.mediaDevices.getUserMedia({
          audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: false, voiceIsolation: true } as MediaTrackConstraints,
        });
        if (attemptRef.current !== attempt) { mic.getTracks().forEach((t) => t.stop()); return; }
        micStreamRef.current = mic;
        attachRecorderMic(mic);
        await g.startMic(mic);
        toParentFrame({ type: "lina:live" });
      } catch (err) {
        toParentFrame({ type: "lina:live" });
        console.warn("Mic not started:", err);
        setError("Mic ki permission nahi mili. Aap neeche type karke bhi pooch sakte hain.");
      }
      return;
    }
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) { void start(); return; }
    const attempt = attemptRef.current;
    if (voiceRef.current) { voiceRef.current.setMuted(mutedRef.current); void voiceRef.current.resume(); }
    if (!noGreetRef.current) ws.send(JSON.stringify({ realtimeInput: { text: GREETING_TRIGGER } }));   // she speaks while the mic is set up
    for (const t of pendingRef.current.splice(0)) {
      setMsgs((m) => [...m.map((x) => ({ ...x, open: false })), { role: "user", text: t, open: false }]);
      postTurn("user", t);
      ws.send(JSON.stringify({ realtimeInput: { text: t } }));
    }
    try {
      const mic = await navigator.mediaDevices.getUserMedia({
        // the browser's own echo + noise cancelling, and voice isolation where the phone has it; no auto gain, which would
        // lift distant voices up to speaking level when he is quiet (the noise gate in utils/audio.ts needs real levels)
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: false, voiceIsolation: true } as MediaTrackConstraints,
      });
      if (attemptRef.current !== attempt) { mic.getTracks().forEach((t) => t.stop()); return; }
      micStreamRef.current = mic;
      attachRecorderMic(mic);
      const capture = await startMicCapture(mic, PCM_RATE_16K, MIC_CHUNK_MS, (pcm) => {
        if (wsRef.current !== ws || ws.readyState !== WebSocket.OPEN) return;
        const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
        ws.send(JSON.stringify({ realtimeInput: { audio: { data: bytesToBase64(bytes), mimeType: `audio/pcm;rate=${PCM_RATE_16K}` } } }));
      });
      if (attemptRef.current !== attempt) { capture.stop(); return; }
      micCaptureRef.current = capture;
      toParentFrame({ type: "lina:live" });
    } catch (err) {
      toParentFrame({ type: "lina:live" });   // live without a mic: typing still works
      console.warn("Mic not started:", err);
      setError("Mic ki permission nahi mili. Aap neeche type karke bhi pooch sakte hain.");
    }
  }, [status, start, postTurn]);
  const goRef = useRef(go);
  goRef.current = go;

  /** A typed or tapped question: spoken to Lina as text (she answers by voice, through the avatar). */
  const sendText = useCallback(
    (t: string) => {
      t = t.trim();
      if (!t) return;
      const ws = wsRef.current;
      const g = groqRef.current;
      if (status === "live" && g && !warmRef.current) {
        setMsgs((m) => [...m.map((x) => ({ ...x, open: false })), { role: "user", text: t, open: false }]);
        postTurn("user", t);
        void g.reply(t);
      } else if (status === "live" && ws && ws.readyState === WebSocket.OPEN) {
        setMsgs((m) => [...m.map((x) => ({ ...x, open: false })), { role: "user", text: t, open: false }]);
        ws.send(JSON.stringify({ realtimeInput: { text: t } }));
        postTurn("user", t);
      } else {
        pendingRef.current.push(t);
        if (status === "idle") void start();
      }
    },
    [status, start],
  );

  useEffect(() => {
    // ?standby=1: the page loaded the card ahead of time and will send lina:warm / lina:go
    const standby = new URLSearchParams(window.location.search).get("standby") === "1";
    void recordedGreeting();   // her recorded greeting is fetched while the page loads
    if (autoStart && !standby) void start();
    if (standby) toParentFrame({ type: "lina:standby-ready" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // a tap inside the card itself also lets her sound out (after a no-tap start the browser may still hold it)
  useEffect(() => {
    const on = () => { const v = voiceRef.current; if (v && !v.audible) void v.resume(); };
    window.addEventListener("pointerdown", on, true);
    window.addEventListener("keydown", on, true);
    return () => { window.removeEventListener("pointerdown", on, true); window.removeEventListener("keydown", on, true); };
  }, []);

  // the page drives a standby card: warm on the first scroll, go on the first tap, stop when closed
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || !e.data || typeof e.data.type !== "string") return;
      if (e.data.type === "lina:warm" && status === "idle") void start({ warm: true });
      else if (e.data.type === "lina:go") {
        // the greeting the page's clip already spoke goes into the chat too
        if (typeof e.data.said === "string" && e.data.said) setMsgs((m) => (m.length ? m : [{ role: "bot", text: e.data.said.slice(0, 400), open: false }]));
        void go({ noGreeting: !!e.data.noGreeting });
      }
      else if (e.data.type === "lina:resume") void voiceRef.current?.resume();   // the visitor's first tap after a no-tap start
      else if (e.data.type === "lina:stop") end();
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, [status, start, go, end]);

  // the board on the dealer page ("Lina se poochhiye...") sends its questions here
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || !e.data || e.data.type !== "lina:ask" || typeof e.data.text !== "string") return;
      sendText(e.data.text);
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, [sendText]);

  useEffect(() => {
    chatRef.current?.scrollTo({ top: chatRef.current.scrollHeight });
  }, [msgs]);

  useEffect(() => {
    mutedRef.current = muted;
    voiceRef.current?.setMuted(muted);
  }, [muted]);

  // Stop everything on unmount and when the tab is closed, so sessions don't keep running.
  useEffect(() => {
    const onHide = () => cleanup();
    window.addEventListener("pagehide", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      cleanup();
    };
  }, [cleanup]);

  const showDottedFace = status === "idle";

  if (variant === "card") {
    return (
      <LinaCard
        name={avatarName}
        status={status}
        speaking={speaking}
        voiceLevel={() => voiceRef.current?.level() ?? 0}
        voiceAnalyser={() => voiceRef.current?.analyser ?? null}
        muted={muted}
        setMuted={setMuted}
        msgs={msgs}
        error={error}
        start={() => (warm ? void go() : void start())}
        warm={warm}
        go={() => void go()}
        end={() => end()}
        sendText={sendText}
        videoRef={videoRef}
        audioRef={audioRef}
        sheet={sheet}
        setSheet={setSheet}
      />
    );
  }

  return (
    <div className="w-full">
      {showDottedFace && <DottedFace />}
      <div className={cn("transition-all duration-300", showDottedFace ? "h-0 overflow-hidden" : "h-auto")}>
        <VideoBox video={videoRef} audio={audioRef} />
      </div>

      <div className="flex flex-col items-center w-full max-w-[350px] mx-auto">
        {status === "idle" ? (
          <button
            onClick={() => void start()}
            className={cn(
              "w-full h-[52px] mt-4 bg-simliblue text-white py-3 px-6 rounded-[100px] transition-all duration-300 hover:text-black hover:bg-white hover:rounded-sm",
              "flex justify-center items-center",
            )}
          >
            <span className="font-abc-repro-mono font-bold w-[164px]">Test Interaction</span>
          </button>
        ) : (
          <div className="flex items-center gap-4 w-full">
            <button
              onClick={() => end()}
              className="mt-4 group text-white flex-grow bg-red hover:rounded-sm hover:bg-white h-[52px] px-6 rounded-[100px] transition-all duration-300 flex justify-center items-center"
            >
              {status === "starting" ? (
                <IconSparkleLoader className="h-[20px] w-auto animate-loader group-hover:invert" />
              ) : (
                <span className="font-abc-repro-mono group-hover:text-black font-bold w-[164px] transition-all duration-300">
                  Stop Interaction
                </span>
              )}
            </button>
          </div>
        )}
        {status === "live" && (
          <p className="mt-3 font-abc-repro-mono text-xs text-gray-400" aria-live="polite">
            {speaking ? `${avatarName} is speaking…` : "Listening…"}
          </p>
        )}
        {error && (
          <p role="alert" className="mt-3 max-w-[350px] text-center text-red">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
