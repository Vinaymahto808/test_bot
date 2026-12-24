/**
 * Neha's voice in the browser (owner 2026-12-22: "Arjun wala engine lagao, face Neha ka apna rakho").
 * Arjun's app sends Gemini's voice to Simli, which plays it with his video. Neha has no Simli: Gemini's PCM16
 * (24 kHz) is played here through Web Audio, gap-free (each chunk is scheduled right after the one before), and the
 * card is told when she starts and stops speaking, so her own filmed takes switch between calm and talking.
 * Barge-in (Gemini "interrupted"): everything not yet played is dropped at once.
 */
function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function rateFromMime(mime?: string): number {
  const m = /rate=(\d+)/.exec(mime || "");
  return m ? +m[1] : 24000;
}

export class NehaVoice {
  private ctx: AudioContext;
  private gain: GainNode;
  private an: AnalyserNode;
  private delay: DelayNode;
  static LEAD = 0.15;
  /** The voice before the delay, for the lips. */
  get analyser(): AnalyserNode { return this.an; }
  /** The Web Audio context her voice plays in (shared by the Hyryder call recorder). */
  get context(): AudioContext { return this.ctx; }
  /** Her audible voice, after the lip-sync delay and mute/duck: what the caller actually hears. */
  get recordTap(): AudioNode { return this.gain; }
  private buf = new Float32Array(512);
  private next = 0;
  private sources = new Set<AudioBufferSourceNode>();
  private odd: number | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private talking = false;

  constructor(private onSpeaking: (on: boolean) => void) {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = new AC({ latencyHint: "interactive" });
    this.gain = this.ctx.createGain();
    this.gain.connect(this.ctx.destination);
    // loudness of her voice (before the mute), read by the face: her body moves with the rhythm of what she says
    this.an = this.ctx.createAnalyser();
    this.an.fftSize = 512;
    // her lips (NehaLips) hear the voice 0.15 s before it is played: the lip net needs to hear what comes next,
    // and a drawn picture reaches the screen ~0.05 s later (same numbers as the live card's lips_adapter.js)
    this.delay = this.ctx.createDelay(0.5);
    this.delay.delayTime.value = NehaVoice.LEAD;
    this.an.connect(this.delay);
    this.delay.connect(this.gain);
    // speaking = audio still scheduled ahead of now (checked often, so the face follows the voice within ~80 ms)
    this.timer = setInterval(() => this.tick(), 80);
  }

  /** False while the browser still holds her sound back (no tap on this page yet). */
  get audible(): boolean { return this.ctx.state === "running"; }

  /** From a tap (or right after one): browsers start audio only then. */
  resume(): Promise<void> {
    return this.ctx.state === "suspended" ? this.ctx.resume().catch(() => {}) : Promise.resolve();
  }

  private muted = false;
  setMuted(m: boolean) {
    this.muted = m;
    const t = this.ctx.currentTime;
    this.gain.gain.cancelScheduledValues(t);
    this.gain.gain.setValueAtTime(m ? 0 : 1, t);
  }

  /** Owner 2026-12-22 "horn / khadkhad pe nahi rukna": while a sound is being checked (is it the visitor or just noise?)
   *  she keeps talking a little softer, the way a person does; back to full voice when it was only noise. */
  duck(on: boolean) {
    if (this.muted) return;
    const t = this.ctx.currentTime;
    this.gain.gain.cancelScheduledValues(t);
    this.gain.gain.setValueAtTime(this.gain.gain.value, t);
    this.gain.gain.linearRampToValueAtTime(on ? 0.55 : 1, t + 0.12);
  }

  push(b64: string, mime?: string) {
    this.pushBytes(base64ToBytes(b64), rateFromMime(mime));
  }

  /** Raw PCM16 little-endian (Gemini's base64 chunks, or the Groq engine's streamed sentences). */
  pushBytes(bytes: Uint8Array, rate = 24000) {
    if (this.odd !== null) {
      const j = new Uint8Array(bytes.length + 1);
      j[0] = this.odd; j.set(bytes, 1); bytes = j; this.odd = null;
    }
    if (bytes.length % 2) { this.odd = bytes[bytes.length - 1]; bytes = bytes.subarray(0, bytes.length - 1); }
    if (!bytes.length) return;
    const pcm = new Int16Array(bytes.slice().buffer, 0, bytes.length / 2);
    const buf = this.ctx.createBuffer(1, pcm.length, rate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 32768;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.connect(this.an);
    const now = this.ctx.currentTime;
    // A small lead on the first chunk of a reply so the next chunks arrive before they are needed (no clicks).
    // Keep it short to reduce start latency (sound is also delayed by LEAD for lip-sync lookahead).
    if (this.next < now + 0.02) this.next = now + 0.08;
    src.start(this.next);
    this.next += buf.duration;
    this.sources.add(src);
    src.onended = () => this.sources.delete(src);
    this.tick();
  }

  /** LiveKit engine (owner 2026-12-23): her voice arrives as a live WebRTC track. It goes through the same lips -> delay ->
   *  mute path; "speaking" then follows its loudness (a live track has nothing scheduled ahead). */
  private live: { src: MediaStreamAudioSourceNode; el: HTMLAudioElement } | null = null;
  private lastLoud = 0;
  playStream(stream: MediaStream) {
    if (this.live) { this.live.src.disconnect(); this.live.el.srcObject = null; }
    // Chrome plays a remote WebRTC track into Web Audio only while a media element also holds it (kept silent)
    const el = new Audio();
    el.muted = true;
    el.srcObject = stream;
    void el.play().catch(() => {});
    const src = this.ctx.createMediaStreamSource(stream);
    src.connect(this.an);
    this.live = { src, el };
  }

  /** Groq engine (2026-12-22): an MP3 sentence from the Edge voice, decoded in this context. */
  decode(data: ArrayBuffer): Promise<AudioBuffer> {
    return this.ctx.decodeAudioData(data);
  }

  /** Plays a decoded sentence right after what is already scheduled (same path as push: lips, delay, mute). */
  pushBuffer(buf: AudioBuffer) {
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.connect(this.an);
    const now = this.ctx.currentTime;
    if (this.next < now + 0.02) this.next = now + 0.08;
    src.start(this.next);
    this.next += buf.duration;
    this.sources.add(src);
    src.onended = () => this.sources.delete(src);
    this.tick();
  }

  /** Seconds of her voice still scheduled ahead of now. */
  get ahead(): number {
    return Math.max(0, this.next - this.ctx.currentTime);
  }

  /** Voice loudness now, 0..1 (RMS of the last ~20 ms). */
  level(): number {
    this.an.getFloatTimeDomainData(this.buf);
    let e = 0;
    for (let i = 0; i < this.buf.length; i++) e += this.buf[i] * this.buf[i];
    return Math.min(1, Math.sqrt(e / this.buf.length) * 4);
  }

  /** One voice at a time (2026-12-23): the LiveKit engine plays her live track, but a sentence played from a buffer (the
   *  recorded greeting, a Groq sentence from before the switch) could still be sounding when the customer speaks or her
   *  live reply starts: two voices at once. This stops only those buffered sentences; the live track is untouched. */
  stopBuffered(): boolean {
    if (!this.sources.size && this.next <= this.ctx.currentTime) return false;
    this.clear();
    return true;
  }

  /** Barge-in: stop what is playing and drop the rest. */
  clear() {
    this.holdUntil = 0;
    for (const s of this.sources) { try { s.stop(); } catch {} }
    this.sources.clear();
    // what already sits in the lip look-ahead delay must not be heard either: silent until it has drained
    const t = this.ctx.currentTime;
    this.gain.gain.cancelScheduledValues(t);
    this.gain.gain.setValueAtTime(0, t);
    this.gain.gain.setValueAtTime(this.muted ? 0 : 1, t + NehaVoice.LEAD + 0.02);
    this.next = 0;
    this.odd = null;
    this.tick();
  }

  private tick() {
    // Analyser sits before the delay node, so it sees audio LEAD seconds before speakers.
    // Keep "speaking" true for the audible tail (delay buffer) so the mouth doesn't close early.
    const analyserOn = this.next > this.ctx.currentTime + 0.03;
    const audibleOn = this.next + NehaVoice.LEAD > this.ctx.currentTime + 0.03;
    let on = audibleOn || performance.now() < this.holdUntil;
    if (this.live) {
      const now = performance.now();
      if (this.level() > 0.03) this.lastLoud = now;
      // A live WebRTC track has no scheduled-ahead buffer; use loudness with a short hangover.
      on = on || now - this.lastLoud < 280;
    }
    if (on !== this.talking) { this.talking = on; this.onSpeaking(on); }
    this._analyserOn = analyserOn;
  }

  /** Keep "speaking" alive briefly across sentence gaps (cleared on barge-in/clear). */
  private holdUntil = 0;
  hold(ms = 300) {
    if (ms <= 0) { this.holdUntil = 0; this.tick(); return; }
    this.holdUntil = Math.max(this.holdUntil, performance.now() + ms);
  }

  // True while scheduled audio is still feeding the analyser (ahead of the delayed speakers).
  private _analyserOn = false;
  get analyserActive(): boolean { return this._analyserOn || this.talking; }

  close() {
    if (this.live) { this.live.src.disconnect(); this.live.el.srcObject = null; this.live = null; }
    this.clear();
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.ctx.close().catch(() => {});
  }
}
