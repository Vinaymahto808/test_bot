/**
 * Owner 2026-12-24: record ONLY the Hyryder page (car=offer_hyryder) calls in the browser and file them in
 * Bitrix24 ("Telephony - recorded calls", folder 1847) through the existing single webhook — no S3/R2, no extra key.
 *
 * One AudioWorklet in Neha's AudioContext takes two inputs: the customer's mic (left) and Neha's audible gain tap
 * (right), mixes them at 0.75 each into 16 kHz mono PCM16, and buffers chunks in memory (capped at 240 s). On lead
 * submit (or call end when no lead was submitted) the WAV is posted once to /lina/api/recording. Nothing is recorded
 * on any other page, and no audio ever leaves the browser before that upload.
 */
import type { Lead } from "./leadForm";

const RATE = 16000;
const CHUNK_SAMPLES = RATE / 5; // 200 ms chunks
const MAX_SECONDS = 240;
const MIN_AUTO_UPLOAD_MS = 3000;
const GATE_CAR = "offer_hyryder";

const WORKLET = `
class NehaCallCapture extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.target = options.processorOptions.targetRate;
    this.step = sampleRate / this.target;
    this.maxSamples = options.processorOptions.maxSamples;
    this.pos = 0;
    this.prevMic = 0;
    this.prevBot = 0;
    this.rawMic = undefined;
    this.rawBot = undefined;
    this.buf = new Int16Array(options.processorOptions.chunkSamples);
    this.n = 0;
    this.written = 0;
    this.stopped = false;
  }
  push(s) {
    s = Math.max(-1, Math.min(1, s));
    this.buf[this.n++] = Math.round(s * 32767);
    if (this.n === this.buf.length) { this.port.postMessage(this.buf.slice(0)); this.n = 0; }
  }
  process(inputs) {
    if (this.stopped) return true;
    let mic = inputs[0] && inputs[0][0];
    let bot = inputs[1] && inputs[1][0];
    if (!mic && !bot) return true;
    if (!mic) mic = new Float32Array(bot.length);
    if (!bot) bot = new Float32Array(mic.length);
    const len = mic.length;
    if (this.step >= 1.5) {
      let lm = this.rawMic === undefined ? mic[0] : this.rawMic;
      let lb = this.rawBot === undefined ? bot[0] : this.rawBot;
      for (let i = 0; i < len; i++) {
        const xm = mic[i], xb = bot[i];
        mic[i] = (xm + lm) * 0.5; lm = xm;
        bot[i] = (xb + lb) * 0.5; lb = xb;
      }
      this.rawMic = lm; this.rawBot = lb;
    }
    while (this.pos < len && this.written < this.maxSamples) {
      const i = Math.floor(this.pos);
      const f = this.pos - i;
      const am = i === 0 ? this.prevMic : mic[i - 1], bm = mic[i];
      const ab = i === 0 ? this.prevBot : bot[i - 1], bb = bot[i];
      const m = am + (bm - am) * f;
      const b = ab + (bb - ab) * f;
      this.push((m + b) * 0.75);
      this.written++;
      this.pos += this.step;
    }
    this.pos -= len;
    this.prevMic = mic[len - 1];
    this.prevBot = bot[len - 1];
    if (this.written >= this.maxSamples) {
      if (this.n) { this.port.postMessage(this.buf.slice(0, this.n)); this.n = 0; }
      this.stopped = true;
      this.port.postMessage({ type: "done" });
    }
    return true;
  }
}
registerProcessor("neha-call-capture", NehaCallCapture);
`;

type Recording = {
  callId: string;
  car: string;
  ctx: AudioContext;
  node: AudioWorkletNode;
  tap: AudioNode;
  micSource: MediaStreamAudioSourceNode | null;
  chunks: Int16Array[];
  samples: number;
  startedAt: number;
  released: boolean;
  uploaded: boolean;
  uploadP: Promise<unknown> | null;
  capTimer: ReturnType<typeof setTimeout> | null;
};

let active: Recording | null = null;
let finished: Recording | null = null;
let pendingMic: MediaStream | null = null;
let workletUrl: string | null = null;
let armedCar = "";

function callId(): string {
  const r = Math.random().toString(36).slice(2, 7);
  return `NH-${Date.now().toString(36).toUpperCase()}-${r}`;
}

function connectMic(rec: Recording, mic: MediaStream | null) {
  if (!mic || mic.getAudioTracks().every((t) => t.readyState !== "live")) return;
  try {
    rec.micSource?.disconnect();
    rec.micSource = rec.ctx.createMediaStreamSource(mic);
    rec.micSource.connect(rec.node, 0, 0);
  } catch (err) {
    console.warn("[recorder] mic tap failed:", err);
  }
}

/** The id sent with the lead so the recording can be linked back to it. Empty outside offer_hyryder. */
export function currentCallId(): string {
  return active && !active.released ? active.callId : "";
}

/**
 * Arms the recorder on Neha's own AudioContext. `tap` is her audible gain node.
 * Strictly scoped to the Hyryder page: other cars never load the worklet or buffer audio.
 */
export async function armRecorder(ctx: AudioContext, tap: AudioNode, car: string, cancelled?: () => boolean): Promise<void> {
  armedCar = car === GATE_CAR ? GATE_CAR : "";
  if (armedCar !== GATE_CAR) { releaseRecorder(); return; }
  releaseRecorder();
  const id = callId();
  let url = workletUrl;
  if (!url) {
    url = URL.createObjectURL(new Blob([WORKLET], { type: "application/javascript" }));
    workletUrl = url;
  }
  await ctx.audioWorklet.addModule(url);
  if (cancelled?.()) return;
  const node = new AudioWorkletNode(ctx, "neha-call-capture", {
    numberOfInputs: 2,
    numberOfOutputs: 0,
    processorOptions: { targetRate: RATE, chunkSamples: CHUNK_SAMPLES, maxSamples: RATE * MAX_SECONDS },
  });
  const rec: Recording = {
    callId: id, car, ctx, node, tap, micSource: null, chunks: [], samples: 0,
    startedAt: Date.now(), released: false, uploaded: false, uploadP: null, capTimer: null,
  };
  node.port.onmessage = (e: MessageEvent<Int16Array | { type: string }>) => {
    if (e.data instanceof Int16Array) {
      rec.chunks.push(e.data);
      rec.samples += e.data.length;
    } else if (e.data?.type === "done") {
      void uploadActiveRecording();
    }
  };
  try {
    tap.connect(node, 0, 1);
    connectMic(rec, pendingMic);
  } catch (err) {
    console.warn("[recorder] could not start:", err);
    try { node.disconnect(); } catch {}
    return;
  }
  active = rec;
  // At 240 s, stop and file what we have; the conversation itself continues.
  rec.capTimer = setTimeout(() => void uploadActiveRecording(), MAX_SECONDS * 1000);
  console.info("[recorder] armed", id);
}

/** Attach the customer's mic stream to the active recording (safe before armRecorder finishes). */
export function attachRecorderMic(mic: MediaStream | null): void {
  if (armedCar !== GATE_CAR) return;
  if (!active) { pendingMic = mic; return; }
  connectMic(active, mic);
}

/** Stop collecting, disconnect the taps, keep the buffered WAV ready for one upload. */
export function releaseRecorder(): void {
  pendingMic = null;
  const rec = active;
  if (!rec || rec.released) return;
  rec.released = true;
  active = null;
  finished = rec;
  if (rec.capTimer) clearTimeout(rec.capTimer);
  rec.capTimer = null;
  rec.node.port.onmessage = null;
  try { rec.micSource?.disconnect(); } catch {}
  try { rec.tap.disconnect(rec.node); } catch {}
  try { rec.node.disconnect(); } catch {}
  rec.micSource = null;
}

function toWav(rec: Recording): Blob {
  const dataSize = rec.samples * 2;
  const out = new Uint8Array(44 + dataSize);
  const v = new DataView(out.buffer);
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) out[o + i] = s.charCodeAt(i); };
  str(0, "RIFF"); v.setUint32(4, 36 + dataSize, true); str(8, "WAVE");
  str(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, RATE, true); v.setUint32(28, RATE * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, "data"); v.setUint32(40, dataSize, true);
  let o = 44;
  for (const c of rec.chunks) {
    out.set(new Uint8Array(c.buffer, c.byteOffset, c.byteLength), o);
    o += c.byteLength;
  }
  return new Blob([out], { type: "audio/wav" });
}

/**
 * Upload the active recording once. Called after a lead is submitted (with the lead, so the server can link it by
 * callId / phone) or when the call ends with no lead submitted (auto-upload only if there is real speech).
 */
export function uploadActiveRecording(lead?: Lead & { leadId?: string }): Promise<unknown> {
  releaseRecorder();
  const rec = finished;
  if (!rec || rec.uploaded || rec.uploadP) return rec?.uploadP ?? Promise.resolve(null);
  // Automatic upload at call end: skip accidental page-load taps with nothing spoken.
  if (!lead && (rec.samples < RATE * (MIN_AUTO_UPLOAD_MS / 1000))) { finished = null; return Promise.resolve(null); }
  rec.uploaded = true;
  const form = new FormData();
  form.set("car", rec.car);
  form.set("callId", rec.callId);
  form.set("durationSec", String(Math.round(rec.samples / RATE)));
  if (lead?.leadId) form.set("leadId", lead.leadId);
  if (lead?.mobile) form.set("phone", lead.mobile);
  if (lead?.name) form.set("name", lead.name);
  if (lead) form.set("lead", JSON.stringify(lead));
  form.set("file", toWav(rec), `neha_${rec.callId}.wav`);
  rec.uploadP = fetch("/lina/api/recording", { method: "POST", body: form })
    .then(async (r) => {
      const j = (await r.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!r.ok || !j.ok) console.warn("[recorder] upload failed:", j.error || r.status);
      else console.info("[recorder] uploaded", rec.callId);
      return j;
    })
    .catch((err) => { console.warn("[recorder] upload failed:", err); return null; })
    .finally(() => { if (finished === rec) finished = null; });
  return rec.uploadP;
}
