# Neha: tech stack and change log

Neha is the Galaxy Toyota voice assistant on the **Hyryder offer page**. A customer talks to her by voice. She answers
from the dealership's data, shows a Call button for any showroom, and notes their details for a test drive or quote.

This file covers the **test setup** (ports 4093 / 4094 / 4095 on the laptop). The live bot on port 4060 is a separate
project and is not described here.

Last updated: 2026-12-23

---

## 1. The picture in one minute

```
 Customer's phone / browser                         Laptop (test)                        Cloud services
 ───────────────────────────                        ─────────────                        ──────────────
 Hyryder page  ── gate 4093 ──────────────────────▶ page_auto.js (bubble, popups)
   │
   ├─ Neha's card (Next.js app 4094)
   │    face: filmed WebM clips + lips net
   │    mic:  noise cleaning (GTCRN)
   │
   └─ voice ◀══ WebRTC ══▶ LiveKit room ◀══▶ Neha agent (agent/neha_agent.py) ──▶ Groq: Whisper (hears)
                                               │                                ──▶ Groq: LLM (thinks)
                                               ├──▶ voice helper 4095 ───────────▶ Sarvam (speaks)
                                               └──▶ tools run in the card (RPC) ─▶ dealer data, Call card,
                                                                                    details note, lead
```

**In short:** LiveKit carries the voice (the phone line). The brain is **OpenAI Realtime (S2S)**: it hears, thinks and
speaks in one model. If OpenAI fails, the call moves by itself to **Groq** (hears and thinks) + **Sarvam** (speaks).
Her face is drawn in the customer's browser. No paid avatar service is used.

---

## 1A. Flow charts

> These are Mermaid charts. They show as drawings on GitHub, and in VS Code's preview with a Mermaid extension
> (for example "Markdown Preview Mermaid Support"). Without one, the code itself is still readable.

### Chart 1: the whole system

```mermaid
flowchart LR
    subgraph Browser["Customer's phone / browser"]
        Page["Hyryder offer page<br/>(via gate 4093)"]
        Bubble["page_auto.js<br/>bubble, Call card, details note"]
        Card["Neha's card<br/>Next.js app 4094"]
        Face["Face: filmed WebM clips<br/>+ NehaLips mouth"]
        Mic["Mic + GTCRN<br/>noise cleaning"]
        Page --> Bubble --> Card
        Card --> Face
        Mic --> Card
    end

    subgraph Server["Our server (laptop for now)"]
        Token["/api/lk-token<br/>10-minute room ticket"]
        Config["/api/lk-config<br/>Neha's prompt"]
        KB["/api/kb + lib/kb.ts<br/>facts, showroom numbers"]
        Lead["/api/lead<br/>dry run / Bitrix24"]
        Agent["Neha agent<br/>agent/neha_agent.py"]
        Voice["Voice helper 4095"]
    end

    subgraph Cloud["Cloud services"]
        LK["LiveKit Cloud room<br/>WebRTC, India South"]
        Whisper["Groq Whisper<br/>hears"]
        S2S["OpenAI Realtime S2S<br/>hears + thinks + speaks"]
        LLM["Groq LLM<br/>qwen → gpt-oss"]
        Sarvam["Sarvam voice<br/>speaks"]
        Bitrix["Bitrix24 CRM"]
    end

    Card -- "1 ask for ticket" --> Token
    Card == "2 voice both ways" ==> LK
    LK == "audio" ==> Agent
    Agent -- "prompt" --> Config
    Agent == "brain (first choice)" ==> S2S
    Agent -. "fallback: hear" .-> Whisper
    Agent -. "fallback: think" .-> LLM
    Agent -. "fallback: speak" .-> Voice --> Sarvam
    Agent -. "tools (RPC)" .-> Card
    Card -- "facts / Call card" --> KB
    Card -- "details" --> Lead -. "only when live mode is on" .-> Bitrix
```

### Chart 2: one conversation turn

```mermaid
sequenceDiagram
    autonumber
    actor C as Customer
    participant B as Browser (Neha's card)
    participant R as LiveKit room
    participant A as Neha agent
    participant G as Groq (Whisper + LLM)
    participant V as Voice helper (Sarvam)

    Note over B,A: Page scroll: card warms up, gets a ticket, joins the room, agent joins (~4-7 s, before the tap)
    C->>B: Taps the bubble
    B->>C: Recorded greeting plays at once ("Hi! Main Neha hoon...")
    B->>A: neha.start (greeting already said)
    C->>B: Speaks: "Hyryder ka mileage kitna hai?"
    B->>R: Mic audio (WebRTC, noise cleaned)
    R->>A: Audio
    A->>A: Silero VAD: 0.45 s of quiet = turn over
    A->>G: Whisper: audio to text
    G-->>A: "Hyryder ka mileage kitna hai?"
    A->>G: LLM with page prompt + history
    G-->>A: "Hybrid 27.97 km per litre deta hai..."
    A->>V: Sentence to voice
    V-->>A: PCM audio (streamed)
    A->>R: Her voice + live words
    R->>B: Audio track + transcript
    B->>C: She speaks, lips move, chat line shows
    Note over C,B: Reply starts ~1.5-2 s after the customer stops
```

### Chart 3: when the agent needs a tool

```mermaid
flowchart TD
    Q["Customer asks something"] --> D{"What is it?"}
    D -- "Fact on the Hyryder page" --> P["Answer straight from the page data<br/>(already in her prompt)"]
    D -- "Fact not on the page" --> T1["toyota_info / kb_search<br/>→ GT knowledge base via 4063"]
    D -- "Connect me to a showroom" --> T2["initiate_phone_call<br/>→ dealers.json"]
    T2 --> CC["Small Call card on screen<br/>customer taps → phone dialer"]
    D -- "Test drive / quote / call back" --> F["Ask name, then mobile,<br/>then showroom + timeline"]
    F --> FD["fill_details<br/>→ glass details note + website form"]
    FD --> Ask{"'Ye details team ko<br/>bhej doon?'"}
    Ask -- "Customer says yes" --> S["submit_details"]
    Ask -- "No / unclear" --> W["Wait, do not send"]
    S --> Site{"Website's own form<br/>has all fields?"}
    Site -- "Yes" --> WF["Submit the website form"]
    Site -- "No" --> API["/api/lead"]
    API --> Mode{"NEHA_LEAD_MODE=live?"}
    Mode -- "No (now)" --> Dry["data/test_leads.jsonl<br/>(dry run, TEST tag)"]
    Mode -- "Yes (after owner approval)" --> BX["Bitrix24 lead"]
    D -- "Off-topic" --> O["Warm one-liner, then<br/>back to the Hyryder"]
    D -- "Noise / unclear" --> N["'Sorry, aawaz clear nahi aayi,<br/>ek baar dobara boliye?'"]
```

### Chart 4: what happens when something fails

```mermaid
flowchart TD
    Start["Customer opens the card"] --> LKok{"LiveKit room +<br/>agent ready in 12 s?"}
    LKok -- "Yes" --> LKmode["LiveKit engine"]
    LKok -- "No" --> Groq["Groq engine in the browser<br/>(old path, still works)"]
    LKmode --> S{"OpenAI failed in the<br/>last 10 minutes?"}
    S -- "No" --> S2S["OpenAI Realtime S2S"]
    S2S -- "works" --> Reply
    S2S -- "fails: credits / outage" --> Switch["Switch this call to Groq + Sarvam<br/>'Sorry, ek second ki dikkat thi'"]
    Switch --> M1
    S -- "Yes" --> M1{"qwen busy?<br/>(free quota)"}
    M1 -- "No" --> Reply["Reply"]
    M1 -- "Yes" --> M2{"gpt-oss-20b busy?"}
    M2 -- "No" --> Reply
    M2 -- "Yes" --> M3{"gpt-oss-120b busy?"}
    M3 -- "No" --> Reply
    M3 -- "Yes" --> Sorry["'Sorry, ek second, network<br/>thoda slow hai...'"]
    Voice{"Sarvam voice fails?"} -- "Yes" --> Edge["Edge Swara voice"]
```

---

## 2. The stack, piece by piece

### Voice engines (`VOICE_ENGINE` in `.env.local`)

| Engine | What it does | Status |
|---|---|---|
| `livekit` | Browser ↔ LiveKit room (WebRTC) ↔ Neha agent on the server. The agent's brain is set by `NEHA_LK_BRAIN` (below) | **In use (since 2026-12-23)** |
| `groq` | Browser records each sentence and sends it to our Next.js routes (Whisper → LLM → voice) | Automatic fallback if LiveKit fails |
| `s2s` | OpenAI Realtime directly from the browser (no LiveKit) | Replaced by the LiveKit agent's S2S brain |
| `gemini` | Gemini Live | Old; not used |

### The agent's brain (`NEHA_LK_BRAIN` in `.env.local`)

| Brain | What it is | Status |
|---|---|---|
| `s2s` (default) | **OpenAI Realtime gpt-realtime-2.1**, voice **Marin**, speed 0.875. Hears, thinks and speaks in one model (speech-to-speech). Transcripts: gpt-4o-mini-transcribe. Turn detection: OpenAI server VAD, threshold 0.65, 0.55 s of quiet | **Set since 2026-12-23, but OpenAI credits are finished**, so every call falls back to Groq for now |
| `groq` | Groq Whisper + Groq LLM + Sarvam voice (table below) | Automatic fallback; used by all calls until credits are added |

**Fallback:** if OpenAI fails during a call (no credits, outage), that call moves to Groq + Sarvam by itself. For the next
10 minutes, new calls start directly on Groq, so only one customer ever waits for the switch.
The OpenAI key is read only through `llm.client.OPENAI_KEY` (Galaxy Toyota bot) and is never printed or copied.

### The Groq + Sarvam brain (fallback)

| Part | Technology | Notes |
|---|---|---|
| Hearing (speech to text) | Groq **whisper-large-v3-turbo**, Hindi, with a Hinglish hint sentence | Writes Hinglish in Roman script |
| Thinking (LLM) | Groq **qwen/qwen3.8-27b** → **openai/gpt-oss-20b** → **openai/gpt-oss-120b** | Free tier. A busy model is skipped at once |
| Speaking (text to speech) | **Sarvam** voice of the live bot (through the voice helper on 4095) | Edge **hi-IN-SwaraNeural** is the backup voice |
| End of turn | **Silero VAD** (voice activity detection) | 0.45 s of quiet ends the customer's turn |
| Noise | Browser: **GTCRN** (small speech-cleaning net) + noise gate. LiveKit Cloud: **BVC** noise cancellation | Horns and clatter must not stop her |

### Real-time transport

| Part | Technology |
|---|---|
| Media server | **LiveKit Cloud** (region India South / Mumbai) |
| Agent framework | **LiveKit Agents 1.9.6** (Python 3.12, own venv: `agent/.venv`) |
| Browser SDK | **livekit-client** 2.26 |
| Server SDK (tickets) | **livekit-server-sdk** 2.21 |
| Codec | Opus over WebRTC (built for weak mobile networks) |

### Face (all in the browser, free)

| Part | Technology |
|---|---|
| Body | Neha's own filmed silent **WebM loops** (`public/neha/`: idle, listen, talk takes, expressions) |
| Lips | **NehaLips** (`public/neha/lips/`): a small net hears her voice ~0.15 s ahead and draws the mouth on each frame |
| Look | Face 1 / red polo only. No HeyGen, Simli or other per-minute avatar |

### Website and app

| Part | Technology |
|---|---|
| Card app | **Next.js 16** + **React 19** + TypeScript + Tailwind 4 (`neha_live`, port 4094, path `/lina`) |
| Test gate | `pagebot_hyryder/gate_neha_live.mjs` (port 4093): a copy of the Hyryder page with Neha's bubble |
| Page script | `pagebot_hyryder/page_auto.js`: bubble, details note `#pb-f`, Call card `#pb-c` |
| Voice helper | `tools/edge_tts_server.py` (port 4095): Sarvam / Edge voice, PCM 24 kHz |

### Knowledge (what she knows)

| Source | How it is used |
|---|---|
| Hyryder page data (`pagebot_hyryder/kb/hyryder_kb.md`, ~5 KB) | Goes **whole into her prompt**. No chunking, no embeddings. Fastest path |
| `toyota_info` / `kb_search` tools | Ask the Galaxy Toyota knowledge base through the test bot on 4063 |
| That knowledge base | Chunks: ~900 characters (300–1400), split where the topic changes; Toyota data in 300-token chunks with 20% overlap. Embeddings: **multilingual-e5-small** (local, CPU, 384-d) + keyword search; **gemini-embedding-001** (768-d) as backup |
| Showroom phone numbers | `D:/galaxy_toyota_bot/data/structured/dealers.json` (18 locations), read locally |

### Tools Neha can use

| Tool | What happens |
|---|---|
| `toyota_info`, `kb_search` | Facts not on the page (needs the 4063 test bot running) |
| `initiate_phone_call` | Small Call card with the showroom's number; one tap opens the dialer |
| `fill_details` | Writes the customer's details on the glass note beside her while they talk |
| `submit_details` | Sends the details, **only after** she asked "Ye details team ko bhej doon?" and the customer said yes |

### Leads (Bitrix24)

- `app/api/lead` is a **dry run**: test leads go to `data/test_leads.jsonl` (not in git).
- Goes live only with `NEHA_LEAD_MODE=live` **and the owner's approval**.
- The webhook is read from the call-transcriber `.env` and is never copied or printed.
- Lead format matches the website's own leads: TITLE "New <car> Enquiry - <name>", source WEB, GT field IDs.

---

## 3. Her behaviour rules (in the prompt)

- **Short:** at most two short sentences, about 30 words.
- **Language:** Hinglish in Roman script. Feminine forms for herself ("bata sakti hoon"), respectful forms for the customer ("aap jaanna chahenge").
- **Facts:** never invents prices, offers, stock, specs or dates. Prices are ex-showroom Delhi, and offers come with "T&C apply".
- **Noise:** never answers horns or background talk. If unclear: "Sorry, aawaz clear nahi aayi, ek baar dobara boliye?"
- **Other questions** (changed 2026-12-23: "Hyryder ke alawa dusra puchein to bhi answer do"). She gives a real short answer first, then brings the talk back to the Hyryder:
  - Any other Toyota car (Fortuner, Innova Hycross, Glanza and others): real answer from the dealer data (`toyota_info`), then a test drive or quote.
  - Galaxy Toyota questions (service, insurance, exchange, finance, U-Trust, timings): from the dealer data or the website search.
  - General car questions (what is a hybrid, petrol vs CNG, tips): a brief answer from general knowledge, with no dealership figures she didn't get from a tool.
  - A competitor car: the Hyryder's real strengths from the page data. She never criticises the other car and never states its figures.
  - Small talk and simple general knowledge: a warm one-line answer. No live internet, so no made-up weather, scores or news.
  - Only things far from cars (code, homework, medical or legal advice): a polite "main Galaxy Toyota ki car assistant hoon".
- **Details:** asked one at a time (name, mobile, then showroom and timeline). Sent only on the customer's yes.

---

## 4. Files that matter

| File | Role |
|---|---|
| `agent/neha_agent.py` | The LiveKit agent: Groq brain, Sarvam voice, tools, noise and interruption settings |
| `app/api/lk-token/route.ts` | Gives the browser a 10-minute ticket for one new room and sends the "neha" agent in |
| `app/api/lk-config/route.ts` | Gives the agent Neha's prompt (only with the agent's own key) |
| `app/utils/lkSession.ts` | Browser side of the LiveKit call |
| `app/utils/nehaVoice.ts` | Plays her voice and feeds her lips |
| `app/utils/leadForm.ts` | Details note and sending the lead |
| `lib/prompt.ts` | Her page prompt and rules |
| `lib/kb.ts` | Facts tools and the Call card's locations |
| `app/SimliGemini.tsx`, `app/LinaCard.tsx` | The card: engine choice, face, chat lines |

---

## 5. Run it (test, laptop)

```bash
# 1. voice helper (4095)
cd /d/avatar_rnd/neha_live && /c/Users/Galaxy/Desktop/acr/.venv/Scripts/python.exe -u tools/edge_tts_server.py
# 2. app (4094): build once after code changes
cd /d/avatar_rnd/neha_live && npx next build
env -u SIMLI_FACE_ID -u SIMLI_BACKGROUND_ID ALLOW_UNAUTHENTICATED_SESSIONS=true npx next start -H 127.0.0.1 -p 4094
# 3. LiveKit agent
cd /d/avatar_rnd/neha_live && agent/.venv/Scripts/python.exe -u agent/neha_agent.py start
# 4. gate (4093) → open http://127.0.0.1:4093/offer/uchyryder/newoffer.php
cd /d/avatar_rnd/pagebot_hyryder && node gate_neha_live.mjs
```

Keys live only in `neha_live/.env.local` (git-ignored): LiveKit, Groq and the agent key. Never commit them, and never
paste them in chat.

---

## 5A. Deploy copy (Hyryder page only)

`D:\avatar_rnd\hyryder_deploy` (made 2026-12-23) holds only the Hyryder page bot, with no laptop paths. It is ready for a private git repo; it has not been pushed or deployed yet.

| Part | What | Where it can run free |
|---|---|---|
| `web/` | The Next app plus a demo copy of the Hyryder page (`/lina/api/site/page`; replaces gate 4093) | Vercel Hobby (deploys on git push, non-commercial), or the Hostinger VPS |
| `agent/` | The LiveKit agent, with a Dockerfile | LiveKit Cloud agent hosting (`lk agent create`; free Build plan minutes) |

Differences from the laptop setup:
- Her voice calls Sarvam directly (`linear16` = raw PCM), so no voice helper (4095) and no ffmpeg are needed.
- All keys come from env vars (see the two `.env.example` files). OpenAI is optional; without it the brain is Groq.
- The page knowledge and `dealers.json` are bundled in `web/kb/`. The facts bot (`GT_TOOL_URL`) is optional.
- Tested on the laptop on port 4097: Neha heard "Hyryder mileage" through horn noise and answered 27.97 km/l; room and agent joined in 1.5 s.

## 6. Known limits

- **OpenAI credits finished** (checked 2026-12-23: `credit_balance_exhausted`). The S2S brain can't speak until credits are added on platform.openai.com (paid; owner's decision). Until then every call runs on Groq + Sarvam.
- **Groq free tier, in numbers:** her prompt is about 3,400 tokens. A question that needs a tool sends it twice (about 7,000 tokens), and each free Groq model allows only a few thousand tokens a minute. So back-to-back questions hit the limit and she says "network slow hai". Only 3 usable Groq models exist (all already in use). No Cerebras key yet: the code is ready and turns Cerebras on as soon as `CEREBRAS_API_KEY` is in `.env.local`. Real fix: a paid Groq plan or OpenAI credits (owner's decision).
- **Groq free tier:** a few calls in a row can use up the per-minute quota. She then says "ek second, network slow hai". Many customers at once need a paid Groq plan or another LLM.
- **Laptop only:** the agent, app and voice helper stop when the laptop sleeps. Production needs an always-on server (owner's decision; it costs money).
- **4063 test bot + KB 4160:** `toyota_info` and `kb_search` need them. Started again on 2026-12-23 (`run_toyota.ps1 -BotPort 4063 -LogName test`, with `HUMAN_BOT_SPEC_FIX=1`, `HUMAN_BOT_SARVAM_POOL=1`). When they are down, other cars' facts can't be looked up.
- **dealers.json** has some shared numbers (Okhla Service = Lajpat showroom, and others). Owner to confirm.
- **Website form:** its timeline dropdown sends different values than it shows (website team to fix).
- **Before production:** remove the test hooks and the TEST tag, and get the owner's review of the real output.

---

## 7. Change log (newest first)

| Date | Change |
|---|---|
| 2026-12-23 | Deploy copy `D:\avatar_rnd\hyryder_deploy` (web + agent, Hyryder only): Sarvam voice called directly, keys from env, demo page inside the app, Dockerfile for LiveKit Cloud; tested on 4097. Not pushed or deployed (see 5A) |
| 2026-12-23 | Cerebras (gpt-oss-120b, llama-3.3-70b) wired in as extra backup brains after the 3 Groq models. Turns on only when `CEREBRAS_API_KEY` is put in `.env.local` (key from cloud.cerebras.ai); not active yet |
| 2026-12-23 | She now answers questions beyond the Hyryder (other Toyota cars from the dealer data, Galaxy Toyota services, general car questions, simple general knowledge), then returns to the Hyryder. Hyryder data rule 0 changed from "Answer only about the Hyryder". 4063 test bot + KB 4160 started again, so `toyota_info` works. Tested 7 questions: Fortuner price, Hycross features, hybrid and India's capital answered; 3 hit the Groq free limit |
| 2026-12-23 | **OpenAI S2S as the agent's brain** (gpt-realtime-2.1, Marin, 0.875) in place of Groq + Sarvam; automatic switch to Groq + Sarvam if OpenAI fails, then 10 minutes straight on Groq. Tested: OpenAI said no credits, both calls still answered correctly |
| 2026-12-23 | This file: flow charts added (whole system, one turn, tools and lead, fallbacks) |
| 2026-12-23 | Off-topic answers: warm one-liners instead of bare refusals; competitor questions answered with Hyryder strengths; customer form "chahenge". Tested with 6 questions |
| 2026-12-23 | Safety: lead is sent only after her consent question; "ek second" line when every model is busy; 3rd Groq model (gpt-oss-120b) added |
| 2026-12-23 | **LiveKit engine**: browser ↔ LiveKit Cloud ↔ Python agent (Groq + Sarvam). Room ready in ~4–7 s (before the tap), reply starts 1.5–2 s after the customer's words |
| 2026-12-23 | Call card: "Moti Nagar se connect karo" shows a small glass card with a Call button (no big sheet) |
| 2026-12-23 | Bitrix24 lead prepared in dry-run mode (same format as website leads) |
| 2026-12-23 | Details note: Neha fills a glass note (and the website's own form) while the customer talks |
| 2026-12-23 | OpenAI credits ran out: S2S engine off, Groq fallback |
| 2026-12-22 | Noise handling: GTCRN on the mic, barge-in only after ~0.5 s of real voice, horns ignored |
| 2026-12-22 | Groq engine + Sarvam / Edge voice helper (4095); recorded greeting plays at once |
| 2026-12-22 | Neha on the Hyryder page with her own filmed face and lips (no Simli) |
