import { Room, RoomEvent, Track, type RemoteParticipant, type RemoteTrack, type TextStreamReader } from "livekit-client";
import type { GroqSessionEvents } from "./groqSession";
import type { NehaVoice } from "./nehaVoice";

/**
 * Neha over LiveKit (owner 2026-12-23). The same surface as GroqSession / S2sSession, so the card (SimliGemini.tsx) treats
 * all engines alike.
 *
 *   open()      our server gives a ticket for one new room (app/api/lk-token); the "neha" agent (agent/neha_agent.py)
 *               is sent into it. Resolves when the agent is in the room (else it throws and the Groq engine stays).
 *   startMic()  the visitor's mic goes into the room over WebRTC (Opus; made for weak mobile networks).
 *   her voice   the agent's audio track is played through NehaVoice, so her lips, mute and speaking state work as before.
 *   words       the agent's live transcripts (text stream "lk.transcription") fill the chat lines.
 *   tools       the agent calls RPC "neha.tool"; the card runs the same code as the other engines (facts from
 *               /lina/api/kb, the Call card, the details note, the lead) and answers with what the model should know.
 */
const AGENT_WAIT_MS = 12_000;

export class LkSession {
  private room = new Room({ adaptiveStream: false, dynacast: false });
  private agent: RemoteParticipant | null = null;
  private closed = false;
  private started = false;

  constructor(private car: string, private voice: NehaVoice, private ev: GroqSessionEvents) {}

  async open(): Promise<void> {
    const t0 = performance.now();
    const r = await fetch("/lina/api/lk-token", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ car: this.car }) });
    const j = (await r.json().catch(() => ({}))) as { url?: string; token?: string; error?: string };
    if (!r.ok || !j.url || !j.token) throw new Error(`lk-token ${r.status}: ${j.error ?? ""}`);

    const room = this.room;
    room.on(RoomEvent.TrackSubscribed, (track: RemoteTrack, _pub, p: RemoteParticipant) => {
      if (track.kind === Track.Kind.Audio && p.isAgent) this.voice.playStream(new MediaStream([track.mediaStreamTrack]));
    });
    room.on(RoomEvent.Disconnected, () => {
      if (!this.closed) this.ev.onError("Call disconnect ho gayi. Dobara shuru karne ke liye tap kijiye.");
    });
    room.registerTextStreamHandler("lk.transcription", (reader, who) => void this.words(reader, who.identity));
    room.registerRpcMethod("neha.tool", async (data) => {
      const { name, args } = JSON.parse(data.payload || "{}") as { name?: string; args?: Record<string, unknown> };
      return this.tool(String(name ?? ""), args && typeof args === "object" ? args : {});
    });

    // a stuck signal server is dropped after 6 s (default 15 s) and the next region tried (test 2026-12-23: Hyderabad hung)
    await room.connect(j.url, j.token, { autoSubscribe: true, websocketTimeout: 6000, peerConnectionTimeout: 10000 });
    this.agent = await new Promise<RemoteParticipant>((res, rej) => {
      const have = [...room.remoteParticipants.values()].find((p) => p.isAgent);
      if (have) return res(have);
      const t = setTimeout(() => { room.off(RoomEvent.ParticipantConnected, on); rej(new Error("Neha agent did not join (is agent/neha_agent.py running?)")); }, AGENT_WAIT_MS);
      const on = (p: RemoteParticipant) => { if (p.isAgent) { clearTimeout(t); room.off(RoomEvent.ParticipantConnected, on); res(p); } };
      room.on(RoomEvent.ParticipantConnected, on);
    });
    console.info(`[timing] livekit room + agent ${Math.round(performance.now() - t0)} ms`);
  }

  /** One transcript stream: the agent's words arrive piece by piece; the visitor's come once, final. */
  private async words(reader: TextStreamReader, identity: string) {
    const mine = identity === this.room.localParticipant.identity;
    if (mine) {
      if (reader.info.attributes?.["lk.transcription_final"] === "false") { await reader.readAll(); return; }
      const t = (await reader.readAll()).trim();
      if (t) {
        console.info(`[lk] heard: ${t}`);
        if (this.voice.stopBuffered()) console.info("[lk] stopped the greeting: the customer spoke");
        this.ev.onUser(t);
      }
      return;
    }
    let all = "";
    console.info("[lk] her reply starts");
    if (this.voice.stopBuffered()) console.info("[lk] stopped buffered audio before her live reply");
    for await (const piece of reader) {
      if (this.closed) return;
      all += piece;
      (this.ev.onBotDelta ?? this.ev.onBot)(piece);
    }
    if (all.trim()) this.ev.onBotPost?.(all.trim());
    this.ev.onBotDone();
  }

  private async tool(name: string, args: Record<string, unknown>): Promise<string> {
    if (name === "fill_details" || name === "submit_details") return this.ev.onForm ? this.ev.onForm(name, args) : "Not available.";
    try {
      const r = await fetch("/lina/api/kb", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, args }) });
      const j = (await r.json()) as { output?: string; actions?: unknown };
      if (name === "initiate_phone_call") this.ev.onActions(j.actions);
      return String(j.output ?? "No answer.");
    } catch {
      return "The dealership data could not be reached right now. Offer a callback from the team.";
    }
  }

  private async rpc(method: string, payload: object): Promise<void> {
    if (!this.agent) return;
    // the agent registers its methods a moment after it joins: a few tries
    for (let i = 0; i < 6 && !this.closed; i++) {
      try {
        await this.room.localParticipant.performRpc({ destinationIdentity: this.agent.identity, method, payload: JSON.stringify(payload), responseTimeout: 8000 });
        return;
      } catch {
        await new Promise((r) => setTimeout(r, 400));
      }
    }
  }

  async startMic(stream: MediaStream) {
    const track = stream.getAudioTracks()[0];
    if (track) await this.room.localParticipant.publishTrack(track, { source: Track.Source.Microphone, dtx: true, red: true });
  }

  /** The card already played her recorded greeting: the agent notes it and does not greet again. */
  noteSaid(text: string) {
    if (this.started) return;
    this.started = true;
    void this.rpc("neha.start", { said: text });
  }

  async greet() {
    if (this.started) return;
    this.started = true;
    await this.rpc("neha.start", {});
  }

  /** A typed question (or a chip). */
  async reply(text: string) {
    if (!this.started) { this.started = true; await this.rpc("neha.start", { skip: true }); }
    await this.rpc("neha.text", { text });
  }

  prepare(): Promise<Int16Array | null> { return Promise.resolve(null); }

  close() {
    this.closed = true;
    void this.room.disconnect();
  }
}
