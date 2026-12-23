/**
 * Neha on Groq (owner 2026-12-22, after Gemini Live closed with 1011 on the free tier): the same card, a different brain.
 *
 *   mic (echo cancel + GTCRN noise removal + noise gate, utils/audio.ts) -> voice activity detection here
 *     -> one utterance as WAV -> /lina/api/groq/stt (Groq Whisper)          what the visitor said
 *     -> /lina/api/groq/chat (Groq LLM, same prompt and tools as Gemini)    her reply
 *     -> /lina/api/groq/tts per sentence (Edge hi-IN Swara, free)          her voice, played by NehaVoice (lips follow it)
 *
 * Barge-in: when the visitor starts talking while she speaks, her voice stops and that reply is dropped.
 */
import { applyLead, currentLead, runFormTool, type Lead } from "./leadForm";
import { PCM_RATE_16K, startMicCapture, type MicCapture } from "./audio";
import type { NehaVoice } from "./nehaVoice";

const CHUNK_MS = 40;
/** After the noise gate a quiet room is ~0; someone talking into the phone is far above these (int16 RMS). */
const SPEECH_RMS = 220;
const SPEECH_RMS_WHILE_SHE_TALKS = 700;   // her own voice leaking past echo cancelling must not count as the visitor
const START_CHUNKS = 5;    // 200 ms of speech before it counts
// owner 2026-12-22 "horn / khadkhad pe Neha na ruke": while she talks, ~0.5 s of loud sound before she stops for it
const START_CHUNKS_WHILE_SHE_TALKS = 12;

/** Words speech-to-text makes up from noise or silence (subtitle credits, "[music]", a lone "you"): never a question. */
export function isNoiseText(t: string): boolean {
  const s = t.trim().toLowerCase().replace(/[.!?,\s]+$/g, "");
  if (s.length < 2) return true;
  if (/^[\[(].*[\])]$/.test(s)) return true;                       // [music], (applause), [noise]
  if (/^(you|uh+|um+|hmm+|ah+|oh+|music|applause|silence|bye bye)$/.test(s)) return true;
  // the speech-to-text prompt's own example sentence, which Whisper repeats back when it hears only noise
  if (/98104\s*52763/.test(s)) return true;
  return /(thanks? (you )?for watching|subtitles? by|amara\.org|please subscribe|like and subscribe|transcribed by)/.test(s);
}
const END_CHUNKS = 14;     // 560 ms of quiet ends the utterance (was 720 ms; owner 2026-12-22: quicker answers)
const PREFIX_CHUNKS = 8;   // keep 320 ms before the start, so the first syllable is not cut
const MAX_CHUNKS = 375;    // 15 s

type Hist = { role: "user" | "assistant"; content: string };

export interface GroqSessionEvents {
  onUser: (text: string) => void;
  onBot: (text: string) => void;
  onBotDone: () => void;
  onActions: (list: unknown) => void;
  onError: (msg: string) => void;
  /** S2S engine: her words as they stream in (shown only), then the whole reply once (for the turn log). */
  onBotDelta?: (piece: string) => void;
  onBotPost?: (text: string) => void;
  /** S2S engine: the details popup's tools (fill_details / submit_details), run in the card; returns what the model hears. */
  onForm?: (name: string, args: Record<string, unknown>) => Promise<string>;
}

function wav(chunks: Int16Array[]): ArrayBuffer {
  const n = chunks.reduce((a, c) => a + c.length, 0);
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const w = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); w(8, "WAVE"); w(12, "fmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, PCM_RATE_16K, true); v.setUint32(28, PCM_RATE_16K * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, "data"); v.setUint32(40, n * 2, true);
  let o = 44;
  for (const c of chunks) for (let i = 0; i < c.length; i++, o += 2) v.setInt16(o, c[i], true);
  return buf;
}

/** Sentences for the voice: short ones are joined, so each request is worth its ~1 s. */
function sentences(text: string): string[] {
  const parts = text.match(/[^.!?।]+[.!?।]*\s*/g)?.map((s) => s.trim()).filter(Boolean) ?? [text];
  const out: string[] = [];
  for (const p of parts) {
    if (out.length && (out[out.length - 1].length < 28 || p.length < 12)) out[out.length - 1] += " " + p;
    else out.push(p);
  }
  return out;
}

export class GroqSession {
  private history: Hist[] = [];
  private mic: MicCapture | null = null;
  private turn = 0;          // bumped on every new question / barge-in: an older reply stops
  private busy = false;      // a reply is being fetched or spoken
  private loud = 0;
  private quiet = 0;
  private inSpeech = false;
  private pre: Int16Array[] = [];
  private utt: Int16Array[] = [];
  private closed = false;
  private abort: AbortController | null = null;

  constructor(private car: string, private voice: NehaVoice, private ev: GroqSessionEvents) {}

  async startMic(stream: MediaStream) {
    this.mic = await startMicCapture(stream, PCM_RATE_16K, CHUNK_MS, (pcm) => this.onPcm(pcm));
  }

  private onPcm(pcm: Int16Array) {
    if (this.closed) return;
    let e = 0;
    for (let i = 0; i < pcm.length; i++) e += pcm[i] * pcm[i];
    const rms = Math.sqrt(e / pcm.length);
    const sheTalks = this.voice.ahead > 0.05;
    const speech = rms > (sheTalks ? SPEECH_RMS_WHILE_SHE_TALKS : SPEECH_RMS);
    const copy = new Int16Array(pcm);
    if (!this.inSpeech) {
      this.pre.push(copy);
      if (this.pre.length > PREFIX_CHUNKS + this.loud) this.pre.shift();   // the loud run itself is kept too
      this.loud = speech ? this.loud + 1 : 0;
      if (this.loud >= (sheTalks || this.busy ? START_CHUNKS_WHILE_SHE_TALKS : START_CHUNKS)) {
        this.inSpeech = true;
        this.utt = [...this.pre];
        this.pre = [];
        this.quiet = 0;
        if (sheTalks || this.busy) this.bargeIn();
      }
      return;
    }
    this.utt.push(copy);
    this.quiet = speech ? 0 : this.quiet + 1;
    if (this.quiet >= END_CHUNKS || this.utt.length >= MAX_CHUNKS) {
      const audio = this.utt;
      this.inSpeech = false;
      this.utt = [];
      this.loud = 0;
      void this.heard(audio);
    }
  }

  private bargeIn() {
    console.info("[interrupted]");
    this.turn++;
    this.abort?.abort();
    this.voice.clear();
    this.busy = false;
    this.ev.onBotDone();
  }

  private async heard(audio: Int16Array[]) {
    const speechChunks = audio.length - PREFIX_CHUNKS - END_CHUNKS;
    if (speechChunks < 6) return;   // under ~250 ms of real sound: a cough or a click
    const t0 = performance.now();
    let text = "";
    try {
      const r = await fetch("/lina/api/groq/stt", { method: "POST", headers: { "Content-Type": "audio/wav" }, body: wav(audio) });
      text = r.ok ? String(((await r.json()) as { text?: string }).text ?? "").trim() : "";
    } catch {}
    console.info(`[heard] ${Math.round(performance.now() - t0)} ms:`, text);
    if (!text || this.closed) return;
    if (isNoiseText(text)) { console.info("[heard] noise, ignored"); return; }
    this.ev.onUser(text);
    void this.reply(text);
  }

  /** A typed or tapped question, or one the visitor said. */
  async reply(text: string) {
    const turn = ++this.turn;
    this.abort?.abort();
    this.voice.clear();
    this.history.push({ role: "user", content: text });
    this.busy = true;
    try {
      const r = await fetch("/lina/api/groq/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ car: this.car, history: this.history.slice(-14), form: currentLead() }),
      });
      const j = (await r.json().catch(() => ({}))) as { text?: string; actions?: unknown; error?: string; form?: Lead; submit?: boolean };
      // the details popup (owner 2026-12-23): the server noted what the customer said; on "bhej do" the card sends them
      if (j.form) applyLead(j.form, this.car);
      if (j.submit) void runFormTool("submit_details", {}, this.car);
      if (turn !== this.turn || this.closed) return;
      if (!r.ok || !j.text) {
        this.busy = false;
        this.ev.onError(j.error || "Neha abhi jawab nahi de pa rahi. Thodi der baad try karein.");
        return;
      }
      this.history.push({ role: "assistant", content: j.text });
      if (j.actions) this.ev.onActions(j.actions);
      await this.say(j.text, turn);
    } catch {
      if (turn === this.turn) { this.busy = false; this.ev.onError("Network issue. Dobara try karein."); }
    }
  }

  /** Warm start: her greeting's voice is made now (the voice helper keeps it, so after the tap she starts at once).
   *  Returns that voice (PCM16 24 kHz) for the popup's silent greeting lips. */
  async prepare(): Promise<Int16Array | null> {
    try {
      const r = await fetch("/lina/api/groq/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ car: this.car, greet: true }) });
      const j = (await r.json()) as { text?: string };
      const parts: Uint8Array[] = [];
      for (const s of sentences(j.text || "")) {
        const a = await fetch("/lina/api/groq/tts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: s }) });
        if (a.ok) parts.push(new Uint8Array(await a.arrayBuffer()));
      }
      const n = parts.reduce((k, p) => k + (p.length & ~1), 0);
      if (!n) return null;
      const out = new Int16Array(n / 2);
      let o = 0;
      for (const p of parts) { const m = p.length & ~1; out.set(new Int16Array(p.slice(0, m).buffer), o); o += m / 2; }
      return out;
    } catch {
      return null;
    }
  }

  /** Her recorded greeting was played: keep it in the talk so far. */
  noteSaid(text: string) { this.history.push({ role: "assistant", content: text }); }

  async greet() {
    const turn = ++this.turn;
    this.busy = true;
    try {
      const r = await fetch("/lina/api/groq/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ car: this.car, greet: true }) });
      const j = (await r.json()) as { text?: string };
      if (!j.text || turn !== this.turn || this.closed) return;
      this.history.push({ role: "assistant", content: j.text });
      await this.say(j.text, turn);
    } catch {
      this.busy = false;
    }
  }

  /** Her voice, sentence by sentence: every sentence is asked for at once and streams in as Edge makes it; each is
   *  played as soon as it arrives, right after the one before (PCM16 24 kHz into NehaVoice: the lips hear it too). */
  private async say(text: string, turn: number) {
    const parts = sentences(text);
    const ctl = new AbortController();
    this.abort = ctl;
    const reqs = parts.map((s) =>
      fetch("/lina/api/groq/tts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: s }), signal: ctl.signal }).catch(() => null),
    );
    let shown = false;
    const stale = () => turn !== this.turn || this.closed;
    try {
      for (let idx = 0; idx < reqs.length; idx++) {
        const r = await reqs[idx];
        if (stale()) return;
        // Hold speaking across the fetch/decode gap between sentences (released by actual audio or clear()).
        if (idx > 0 && this.voice.ahead < 0.05) this.voice.hold(450);
        if (!r?.ok || !r.body) continue;
        const reader = r.body.getReader();
        let gotAny = false;
        for (;;) {
          const { done, value } = await reader.read();
          if (stale()) { void reader.cancel().catch(() => {}); return; }
          if (done) break;
          if (!value?.length) continue;
          if (!gotAny) { gotAny = true; this.voice.hold(0); } // real audio is arriving
          if (!shown) { shown = true; this.ev.onBot(text); }   // the text appears with her first word
          this.voice.pushBytes(value, 24000);
        }
      }
    } catch {
      if (stale()) return;
    }
    if (!shown) this.ev.onBot(text);   // no voice at all: at least the text
    const wait = () => {
      if (stale()) return;
      // Wait for the audible tail (delay node) to finish, not just scheduled analyser audio.
      if (this.voice.ahead > 0.01) { setTimeout(wait, 80); return; }
      setTimeout(() => {
        if (stale()) return;
        if (this.voice.ahead > 0.01) { wait(); return; }
        this.busy = false;
        this.ev.onBotDone();
      }, 180); // allow the 150ms delay-node tail to play out
    };
    wait();
  }

  close() {
    this.closed = true;
    this.turn++;
    this.abort?.abort();
    this.mic?.stop();
    this.mic = null;
  }
}
