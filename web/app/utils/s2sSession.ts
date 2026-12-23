/**
 * Neha on OpenAI Realtime speech-to-speech (owner 2026-12-22: "es project me S2S laga do Neha me").
 * The same model and voice as the live bot's -S2S mode (gpt-realtime-2.1, marin). One WebSocket per call:
 *
 *   mic (echo cancel + noise removal + gate, utils/audio.ts) -> PCM16 24 kHz -> input_audio_buffer.append
 *   <- response.output_audio.delta (PCM16 24 kHz)  -> NehaVoice (her lips hear it 0.15 s ahead, as with every engine)
 *   <- response.output_audio_transcript.delta      -> her words on the card
 *   <- conversation.item.input_audio_transcription.completed -> the visitor's words
 *   <- response.done with function calls -> /lina/api/kb (same Galaxy Toyota tools) -> function_call_output + response.create
 * The server's voice detection finds where the visitor starts and stops; THIS FILE decides what it was (owner 2026-12-22:
 * "gaadi / market ka shor, horn, khadkhad pe Neha na ruke, AI hallucinate na kare"):
 *   - the mic is cleaned first (GTCRN noise-removal net + gate, utils/audio.ts), so traffic, engine and crowd hum are gone
 *   - the server neither cuts her off nor answers by itself (interrupt_response / create_response off)
 *   - while she talks, a sound only stops her after ~0.5 s of real voice; until then she goes on, a little softer
 *   - a turn with too little voice in it (a horn, a door, a cough, a clatter) is deleted, never answered
 *   - an unclear question gets "dobara boliye", never a guess (prompt, api/s2s-token)
 * Same events as GroqSession, so the card treats both alike. The secret comes from app/api/s2s-token.
 */
import { PCM_RATE_16K, bytesToBase64, startMicCapture, type MicCapture } from "./audio";
import type { NehaVoice } from "./nehaVoice";
import { GroqSession, isNoiseText, type GroqSessionEvents } from "./groqSession";

const RATE = 24000;
void PCM_RATE_16K;

/** Voice detection for Neha only (the live bot's rt_voice.py is untouched): the server finds start and end, we decide. */
const TURN = { type: "server_vad", threshold: 0.65, prefix_padding_ms: 300, silence_duration_ms: 550, create_response: false, interrupt_response: false };
/** A 40 ms mic chunk (after noise removal) this loud counts as voice (-34 dBFS). Measured 2026-12-22: the customer close
 *  to the mic 5000-10000, people talking a few metres away 300-400, the gate leaves the rest near 0. Once the customer
 *  has spoken it rises to 15 % of their own level, so far voices stay out even in a loud crowd. */
const VOICED_RMS = 600;
/** Voice needed before she stops for the visitor (~0.48 s), and before a turn is answered at all (~0.24 s). */
const BARGE_CHUNKS = 12;
const TURN_CHUNKS = 6;
/** If the server hears "speech" this long without it turning into voice, it was noise: back to full voice. */
const PENDING_MAX_MS = 2500;

type Ev = { type: string; [k: string]: unknown };

export class S2sSession {
  private ws: WebSocket | null = null;
  private mic: MicCapture | null = null;
  private closed = false;
  private botBuf = "";
  private active = false;        // a reply is being made (response.cancel only then)
  private stoppedAt = 0;         // the visitor stopped talking (for the reply-time log)
  private firstAudio = true;
  // the turn being checked
  private inTurn = false;
  private voiced = 0;          // 40 ms chunks of real voice since the server heard a start
  private sheWasTalking = false;
  private stopped = false;     // she was stopped for this turn
  private pendingT: ReturnType<typeof setTimeout> | null = null;
  private turnOk = false;      // decided at speech_stopped
  private dropped = new Set<string>();
  private feats: { r: number; lag: number; per: number }[] = [];
  private custLevel = 0;       // the customer's own voice level, from turns that were answered   // per 40 ms chunk of this turn: loudness, pitch lag, periodicity

  constructor(private car: string, private voice: NehaVoice, private ev: GroqSessionEvents) {}

  /** Opens the call (the secret is single-use and short-lived); resolves once the session is ready. */
  async open(): Promise<void> {
    const r = await fetch("/lina/api/s2s-token", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ car: this.car }) });
    const j = (await r.json().catch(() => ({}))) as { value?: string; model?: string; greeting?: string; error?: string };
    if (!r.ok || !j.value) throw new Error(j.error || `s2s token ${r.status}`);
    this.greeting = j.greeting || "";
    const ws = new WebSocket(`wss://api.openai.com/v1/realtime?model=${encodeURIComponent(j.model || "gpt-realtime-2.1")}`, ["realtime", `openai-insecure-api-key.${j.value}`]);
    this.ws = ws;
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("S2S session did not start in time")), 15000);
      ws.onmessage = (m) => {
        let e: Ev;
        try { e = JSON.parse(String(m.data)); } catch { return; }
        if (e.type === "session.created") this.send({ type: "session.update", session: { type: "realtime", audio: { input: { turn_detection: TURN } } } });
        if (e.type === "session.created" || e.type === "session.updated") { clearTimeout(t); resolve(); }
        this.onEvent(e);
      };
      ws.onerror = () => { clearTimeout(t); reject(new Error("S2S connection failed")); };
      ws.onclose = (c) => {
        clearTimeout(t);
        reject(new Error(`S2S closed (${c.code})`));
        if (!this.closed) this.ev.onError("Call band ho gayi. Dobara shuru karne ke liye card band karke kholiye.");
      };
    });
  }

  private greeting = "";

  private send(o: object) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(o));
  }

  private onEvent(e: Ev) {
    switch (e.type) {
      case "response.created":
        this.active = true; this.firstAudio = true;
        break;
      case "input_audio_buffer.speech_stopped": {
        this.stoppedAt = performance.now();
        this.inTurn = false;
        if (this.pendingT) { clearTimeout(this.pendingT); this.pendingT = null; }
        const tone = isTone(this.feats, this.voicedRms);
        this.turnOk = this.stopped || (!tone && this.voiced >= (this.sheWasTalking ? BARGE_CHUNKS : TURN_CHUNKS));
        console.info(`[turn] ${this.turnOk ? "voice" : tone ? "horn / tone, ignored" : "noise, ignored"} (${this.voiced * 40} ms of voice${this.sheWasTalking ? ", while she talked" : ""}; level >${Math.round(this.voicedRms)})`);
        if (this.turnOk) {
          const lv = this.feats.filter((f) => f.r > this.voicedRms).map((f) => f.r).sort((a, b) => a - b);
          if (lv.length) this.custLevel = this.custLevel ? 0.7 * this.custLevel + 0.3 * lv[lv.length >> 1] : lv[lv.length >> 1];
        }
        if (!this.turnOk && !this.stopped) this.voice.duck(false);
        break;
      }
      case "input_audio_buffer.committed": {
        const id = String(e.item_id ?? "");
        if (this.turnOk) {
          if (this.active) this.send({ type: "response.cancel" });
          this.send({ type: "response.create" });
        } else if (id) {
          // noise: taken out of the conversation, so she never answers it (now or later)
          this.dropped.add(id);
          this.send({ type: "conversation.item.delete", item_id: id });
        }
        this.turnOk = false;
        break;
      }
      case "response.output_audio.delta":
      case "response.audio.delta":
        if (typeof e.delta === "string") {
          if (this.firstAudio) {
            this.firstAudio = false;
            if (this.stoppedAt) console.info(`[s2s] first audio ${Math.round(performance.now() - this.stoppedAt)} ms after the visitor stopped`);
            this.stoppedAt = 0;
          }
          this.voice.push(e.delta, `audio/pcm;rate=${RATE}`);
        }
        break;
      case "response.output_audio_transcript.delta":
      case "response.audio_transcript.delta":
        if (typeof e.delta === "string") {
          this.ev.onBotDelta?.(e.delta);
          this.botBuf += e.delta;
        }
        break;
      case "conversation.item.input_audio_transcription.completed": {
        const t = String(e.transcript ?? "").trim();
        console.info("[heard]", t);
        if (this.dropped.has(String(e.item_id ?? ""))) break;
        if (t && !isNoiseText(t)) this.ev.onUser(t);
        break;
      }
      case "input_audio_buffer.speech_started":
        // something was heard: voice or noise? She goes on (softer) until the mic shows real voice (micChunk)
        this.inTurn = true; this.voiced = 0; this.stopped = false; this.feats = [];
        this.sheWasTalking = this.voice.ahead > 0.05 || this.active;
        if (this.sheWasTalking) {
          this.voice.duck(true);
          if (this.pendingT) clearTimeout(this.pendingT);
          this.pendingT = setTimeout(() => { this.pendingT = null; if (!this.stopped) this.voice.duck(false); }, PENDING_MAX_MS);
        }
        break;
      case "response.done": {
        this.active = false;
        const resp = e.response as { output?: { type: string; name?: string; call_id?: string; arguments?: string }[]; status?: string } | undefined;
        const calls = (resp?.output ?? []).filter((o) => o.type === "function_call");
        if (this.botBuf.trim()) { this.ev.onBotPost?.(this.botBuf.trim()); this.ev.onBotDone(); }
        this.botBuf = "";
        if (calls.length) void this.runTools(calls);
        break;
      }
      case "error":
        if ((e.error as { code?: string } | undefined)?.code === "response_cancel_not_active") break;   // she had already finished
        console.warn("S2S error:", JSON.stringify(e.error ?? e).slice(0, 300));
        break;
    }
  }

  private async runTools(calls: { name?: string; call_id?: string; arguments?: string }[]) {
    for (const c of calls) {
      let args: Record<string, unknown> = {};
      try { args = JSON.parse(c.arguments || "{}"); } catch {}
      let out: { output?: string; actions?: unknown } = {};
      if ((c.name === "fill_details" || c.name === "submit_details") && this.ev.onForm) {
        out.output = await this.ev.onForm(c.name, args).catch(() => "That did not work; carry on with the conversation.");
        this.send({ type: "conversation.item.create", item: { type: "function_call_output", call_id: c.call_id, output: String(out.output) } });
        continue;
      }
      try {
        const r = await fetch("/lina/api/kb", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: c.name, args }) });
        out = await r.json();
      } catch {
        out = { output: "The dealership data could not be reached right now. Offer a callback from the team." };
      }
      if (c.name === "initiate_phone_call" && out.actions) this.ev.onActions(out.actions);
      this.send({ type: "conversation.item.create", item: { type: "function_call_output", call_id: c.call_id, output: String(out.output ?? "") } });
    }
    if (!this.closed) this.send({ type: "response.create" });
  }

  async startMic(stream: MediaStream) {
    this.mic = await startMicCapture(stream, RATE, 40, (pcm) => {
      this.micChunk(pcm);
      const b = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
      this.send({ type: "input_audio_buffer.append", audio: bytesToBase64(b) });
    });
  }

  private get voicedRms(): number { return Math.max(VOICED_RMS, Math.min(2500, 0.15 * this.custLevel)); }

  /** Counts real voice during a turn; when she is talking, stops her only once the visitor has really spoken ~0.5 s. */
  private micChunk(pcm: Int16Array) {
    if (!this.inTurn) return;
    let e = 0;
    for (let i = 0; i < pcm.length; i++) e += pcm[i] * pcm[i];
    const r = Math.sqrt(e / pcm.length);
    const [lag, per] = pitchOf(pcm);
    this.feats.push({ r, lag, per });
    if (r > this.voicedRms) this.voiced++;
    if (this.sheWasTalking && !this.stopped && this.voiced >= BARGE_CHUNKS && !isTone(this.feats, this.voicedRms)) {
      this.stopped = true;
      if (this.pendingT) { clearTimeout(this.pendingT); this.pendingT = null; }
      console.info("[interrupted] the visitor is talking");
      this.voice.clear();
      this.voice.duck(false);
      if (this.active) this.send({ type: "response.cancel" });
      this.ev.onBotDone();
    }
  }

  /** The page already played her recorded greeting (same voice): the model hears that it was said, and does not say it again. */
  noteSaid(text: string) {
    this.send({ type: "conversation.item.create", item: { type: "message", role: "assistant", content: [{ type: "output_text", text }] } });
  }

  /** Her first line, exactly the page's greeting. */
  async greet() {
    if (!this.greeting) return;
    this.send({ type: "response.create", response: { instructions: `Say exactly this, warmly, and nothing else: "${this.greeting}"` } });
  }

  /** A typed or tapped question. */
  async reply(text: string) {
    this.voice.clear();
    if (this.active) this.send({ type: "response.cancel" });
    this.stoppedAt = performance.now();
    this.send({ type: "conversation.item.create", item: { type: "message", role: "user", content: [{ type: "input_text", text }] } });
    this.send({ type: "response.create" });
  }

  /** The popup's silent greeting lips (same as the Groq engine: Edge/GPU voice of the greeting, never heard). */
  prepare(): Promise<Int16Array | null> {
    return new GroqSession(this.car, this.voice, this.ev).prepare();
  }

  close() {
    this.closed = true;
    if (this.pendingT) clearTimeout(this.pendingT);
    this.mic?.stop();
    this.mic = null;
    const ws = this.ws;
    this.ws = null;
    if (ws && ws.readyState <= WebSocket.OPEN) ws.close(1000);
  }
}

/** Pitch of a 40 ms chunk: [lag in samples at 24 kHz (75-500 Hz), periodicity 0..1] by normalised autocorrelation. */
function pitchOf(x: Int16Array): [number, number] {
  const n = x.length;
  let best = 0, bestLag = 0;
  for (let lag = 48; lag <= 320 && lag < n / 2; lag++) {
    let ab = 0, aa = 0, bb = 0;
    for (let i = 0; i + lag < n; i += 2) { const a = x[i], b = x[i + lag]; ab += a * b; aa += a * a; bb += b * b; }
    const c = aa && bb ? ab / Math.sqrt(aa * bb) : 0;
    if (c > best) { best = c; bestLag = lag; }
  }
  return [bestLag, best];
}

/** A horn, a siren note, a beep, a fan's whine: one steady pitch all through. A voice's pitch moves all the time. */
function isTone(f: { r: number; lag: number; per: number }[], level: number): boolean {
  const v = f.filter((x) => x.r > level && x.per > 0.7).map((x) => x.lag);
  if (v.length < 6) return false;
  const m = [...v].sort((a, b) => a - b)[v.length >> 1];
  const same = v.filter((l) => { const q = l > m ? l / m : m / l, k = Math.round(q); return k <= 4 && Math.abs(q - k) < 0.03 * k; }).length;
  return same / v.length >= 0.8;
}
