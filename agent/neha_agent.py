"""
Neha on LiveKit (owner 2026-12-23: "LiveKit ... implement on this project").

The visitor's browser (app/utils/lkSession.ts) joins a LiveKit Cloud room over WebRTC. This agent is dispatched into the
same room by name ("neha", from the token made in app/api/lk-token) and does the talking:

    visitor mic --WebRTC--> silero VAD --> Sarvam Saaras v4 (hears) --> Sarvam 105B (thinks) --> Sarvam Bulbul (speaks)
                                                                         |
                                     tools: RPC "neha.tool" to the visitor's browser, which runs the SAME code as the
                                     other engines (facts from /lina/api/kb, the Call card, the details note, the lead)

Her face stays in the browser: her voice arrives there as an audio track and drives the lips as before.
Keys (deploy copy, 2026-12-23): all from environment variables (agent/.env locally, LiveKit Cloud secrets when
deployed): LIVEKIT_URL/KEY/SECRET, GROQ_API_KEY, SARVAM_API_KEY, NEHA_AGENT_KEY, NEHA_APP_URL, optional OPENAI_API_KEY
and CEREBRAS_API_KEY. Nothing is printed.
Her voice: Sarvam Bulbul called directly (linear16 = raw PCM 24 kHz). Without SARVAM_API_KEY: a voice helper at EDGE_TTS_URL.

Run (test):  python neha_agent.py dev      Deploy:  lk agent create  (see ../README.md)
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import sys
import time
from pathlib import Path

import aiohttp
from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent / ".env")                     # deploy copy: agent/.env (git-ignored)

from livekit import rtc  # noqa: E402
from livekit.agents import (  # noqa: E402
    Agent,
    AgentServer,
    AgentSession,
    APIConnectionError,
    APIConnectOptions,
    JobContext,
    JobProcess,
    RunContext,
    StopResponse,
    cli,
    function_tool,
    llm,
    room_io,
    tts,
    utils,
)
from livekit.agents.types import DEFAULT_API_CONNECT_OPTIONS  # noqa: E402
from livekit.plugins import groq, silero  # noqa: E402
from livekit.agents import stt as lk_stt  # noqa: E402


log = logging.getLogger("neha-agent")

APP = os.getenv("NEHA_APP_URL", "http://127.0.0.1:4094/lina")
VOICE_URL = os.getenv("EDGE_TTS_URL", "http://127.0.0.1:4095/pcm")
SARVAM_KEY = os.getenv("SARVAM_API_KEY", "").strip()           # never printed
SARVAM_URL = "https://api.sarvam.ai/text-to-speech/stream"
SARVAM_V2 = "https://api.sarvam.ai/v2"                             # OpenAI-compatible chat completions (Sarvam 105B)
# pure-Indian default: saaras:v4 hears, sarvam-105b-conversations thinks, bulbul:v4-flash speaks. Groq/Gemini/Cerebras
# stay only as automatic fallbacks when Sarvam's credits or rate limits are exhausted.
SARVAM_KEYTERMS = '["Hyryder", "High Rider", "Galaxy Toyota", "Neha", "EMI", "CNG", "test drive"]'
AGENT_KEY = os.getenv("NEHA_AGENT_KEY", "")
# same order as app/api/groq/chat: qwen is the quickest with good spoken Hinglish; gpt-oss-20b when its quota is used up
MODELS = [m.strip() for m in os.getenv("GROQ_MODELS", "qwen/qwen3.8-27b,openai/gpt-oss-20b,openai/gpt-oss-120b").split(",") if m.strip()]
# 2026-12-23 test: the old hint turned "10-12 lakh" into Arabic letters; this one (a whole Hinglish sentence with the
# numbers and car words customers use) got all 7 test questions right
STT_PROMPT = ("Haan ji, mujhe 10-12 lakh ke budget mein family car chahiye. Hyryder ka mileage, on-road price, test drive, "
              "service, brake, SUV, EMI kitni banegi?")

# the same filter as the browser's isNoiseText (app/utils/groqSession.ts): Whisper's inventions on noise are not questions
_NOISE = re.compile(r"^(you|uh+|um+|hmm+|ah+|oh+|music|applause|silence|bye bye|thank you|thanks)$")
_JUNK = re.compile(r"(thanks? (you )?for watching|subtitles? by|amara\.org|please subscribe|like and subscribe|transcribed by)")


def is_noise_text(t: str) -> bool:
    s = re.sub(r"[.!?,\s]+$", "", (t or "").strip().lower())
    if len(s) < 2 or re.match(r"^[\[(].*[\])]$", s) or _NOISE.match(s) or _JUNK.search(s):
        return True
    return "98104" in s or s == STT_PROMPT.lower().rstrip(".")


# ---------------------------------------------------------------- hearing (2026-12-23)
# Root cause of "she stops hearing / samajh nahi pai": Groq's free Whisper allows 100 requests a DAY per model; after
# that every sentence failed (429) and she heard nothing. Sarvam saaras:v3 (codemix: Hindi, English and Hinglish in one
# line) got all 11 test questions right in 0.3-0.5 s, also with horn noise, so it hears first; the two Groq Whisper models
# (each with its own daily 100) are the backups. A failing service is left at once, without retries.
class SarvamSTT(lk_stt.STT):
    def __init__(self) -> None:
        super().__init__(capabilities=lk_stt.STTCapabilities(streaming=False, interim_results=False))
        self._http: aiohttp.ClientSession | None = None

    @property
    def model(self) -> str:
        return os.getenv("SARVAM_STT_MODEL", "saaras:v4")

    @property
    def provider(self) -> str:
        return "sarvam"

    async def _recognize_impl(self, buffer, *, language=None, conn_options: APIConnectOptions) -> lk_stt.SpeechEvent:
        if self._http is None:
            self._http = utils.http_context.http_session()
        wav = rtc.combine_audio_frames(buffer).to_wav_bytes()
        form = aiohttp.FormData()
        form.add_field("file", wav, filename="a.wav", content_type="audio/wav")
        form.add_field("model", self.model)
        form.add_field("language_code", "unknown")
        if self.model.startswith("saaras"):
            # translit: Hindi in Roman letters ("Mujhe das baarah lakh ke budget mein..."), the script she answers in;
            # codemix gave Devanagari and her replies then mixed scripts (test 2026-12-23)
            form.add_field("mode", os.getenv("SARVAM_STT_MODE", "translit"))
            if self.model.startswith("saaras:v4"):                  # v4 keyterm prompting: keep car/brand names right
                form.add_field("keyterms", os.getenv("SARVAM_KEYTERMS", SARVAM_KEYTERMS))
        try:
            async with self._http.post("https://api.sarvam.ai/speech-to-text", data=form,
                                       headers={"api-subscription-key": os.environ["SARVAM_API_KEY"]},
                                       timeout=aiohttp.ClientTimeout(total=conn_options.timeout + 5)) as r:
                if r.status != 200:
                    raise APIConnectionError(f"sarvam stt {r.status}")
                j = await r.json()
        except APIConnectionError:
            raise
        except Exception as e:
            raise APIConnectionError(f"sarvam stt: {type(e).__name__}") from e
        # Silence and traffic can be misclassified as unrelated languages.
        if float(j.get("language_probability") or 0) < 0.8 and str(j.get("language_code") or "").split("-")[0] not in ("", "unknown", "hi", "en"):
            j["transcript"] = ""
        return lk_stt.SpeechEvent(type=lk_stt.SpeechEventType.FINAL_TRANSCRIPT,
                                  alternatives=[lk_stt.SpeechData(text=str(j.get("transcript", "")).strip(),
                                                                  language=str(j.get("language_code") or "hi-IN"))])


def hearing(vad) -> lk_stt.STT:
    order = [x.strip() for x in os.getenv("NEHA_STT_ORDER", "sarvam,groq,groq-v3").split(",") if x.strip()]
    made = {"sarvam": lambda: SarvamSTT() if os.getenv("SARVAM_API_KEY") else None,
            "groq": lambda: groq.STT(model="whisper-large-v3-turbo", language="hi", prompt=STT_PROMPT),
            "groq-v3": lambda: groq.STT(model="whisper-large-v3", language="hi", prompt=STT_PROMPT)}
    stts = [s for s in (made[k]() for k in order if k in made) if s is not None]
    if len(stts) == 1:
        return stts[0]
    return lk_stt.FallbackAdapter(stts, vad=vad, attempt_timeout=6.0, max_retry_per_stt=0, retry_interval=0.5)


def sarvam_llm():
    """Sarvam 105B Conversations over its OpenAI-compatible /v2 endpoint (streaming + function tools, no new dependency)."""
    if not SARVAM_KEY:
        return None
    import openai as _oa
    from livekit.plugins import openai as lk_openai
    client = _oa.AsyncClient(api_key=SARVAM_KEY, base_url=SARVAM_V2,
                             default_headers={"api-subscription-key": SARVAM_KEY}, max_retries=0, timeout=10.0)
    return lk_openai.LLM(model=os.getenv("SARVAM_LLM_MODEL", "sarvam-105b-conversations"), client=client,
                         temperature=0.5, max_completion_tokens=400)


# ---------------------------------------------------------------- her voice: the helper's streamed Sarvam PCM16 24 kHz
class HelperTTS(tts.TTS):
    def __init__(self) -> None:
        super().__init__(capabilities=tts.TTSCapabilities(streaming=False), sample_rate=24000, num_channels=1)
        self._http: aiohttp.ClientSession | None = None

    @property
    def model(self) -> str:
        return "neha-helper"

    @property
    def provider(self) -> str:
        return "local"

    def http(self) -> aiohttp.ClientSession:
        if self._http is None:
            self._http = utils.http_context.http_session()
        return self._http

    def synthesize(self, text: str, *, conn_options: APIConnectOptions = DEFAULT_API_CONNECT_OPTIONS) -> "HelperStream":
        return HelperStream(tts=self, input_text=text, conn_options=conn_options)


class HelperStream(tts.ChunkedStream):
    def __init__(self, *, tts: HelperTTS, input_text: str, conn_options: APIConnectOptions) -> None:
        super().__init__(tts=tts, input_text=input_text, conn_options=conn_options)
        self._helper = tts

    async def _run(self, output_emitter: tts.AudioEmitter) -> None:
        text = spoken(self._input_text)
        output_emitter.initialize(request_id=utils.shortuuid(), sample_rate=24000, num_channels=1, mime_type="audio/pcm")
        if not text:
            output_emitter.flush()
            return
        try:
            if SARVAM_KEY:                                  # deploy copy: Sarvam directly, raw PCM (linear16)
                req = self._helper.http().post(SARVAM_URL, json={
                    "text": text[:3000], "language_code": os.getenv("SARVAM_TTS_LANG", "hi-IN"),
                    "speaker": os.getenv("SARVAM_TTS_SPEAKER", "simran_hi_automobile"),
                    "model": os.getenv("SARVAM_TTS_MODEL", "bulbul:v4-flash"), "pace": float(os.getenv("SARVAM_TTS_PACE", "1.0")),
                    "speech_sample_rate": 24000, "output_audio_codec": "linear16"},
                    headers={"api-subscription-key": SARVAM_KEY}, timeout=aiohttp.ClientTimeout(total=20))
            else:
                req = self._helper.http().post(VOICE_URL, json={"text": text}, timeout=aiohttp.ClientTimeout(total=20))
            async with req as r:
                r.raise_for_status()
                async for chunk, _ in r.content.iter_chunks():
                    output_emitter.push(chunk)
            output_emitter.flush()
        except Exception as e:
            raise APIConnectionError(f"voice helper: {type(e).__name__}") from e


def _lakh(a: str, b: str | None) -> str:
    # owner 2026-12-24: "10 point 99 lakh nhi bol rhi h, 10 rs 99 lakh bol rhi h" -- she wants
    # "das point ninyanve lakh", never "das rupaye ninyanve lakh" (currency split inside the number).
    return f"{a} point {b} lakh" if b else f"{a} lakh"


CUR = r"(?:₹|Rs\.?|INR)"
UNIT = r"(?:lakh|lac|लाख)"
SEP = r"(?:\s*[-–—]\s*|\s+(?:to|se|से)\s+)"
PRICE_RANGE = (rf"({CUR}\s*)?(\d{{1,3}})(?:\.(\d{{1,2}}))?(?:\s*({UNIT}))?({SEP})"
               rf"({CUR}\s*)?(\d{{1,3}})(?:\.(\d{{1,2}}))?(?:\s*({UNIT}))?")
PRICE_SINGLE = rf"({CUR}\s*)?(\d{{1,3}})(?:\.(\d{{1,2}}))?(?:\s*({UNIT}))\b"
PRICE_SHORT_LAKH = rf"({CUR}\s*)(\d{{1,3}})\.(\d{{1,2}})\s*L\b"
RUPEE_DECIMAL = rf"({CUR}\s*)(\d{{1,3}})\.(\d{{1,2}})\b"
# repair currency glued INSIDE a number ("10 rupaye 99 lakh", "10 ₹ 99 lakh", "10 point 99 rupaye lakh")
BROKEN_LAKH = (rf"(\d{{1,3}})\s*(?:{CUR}|rupaye|rupees)\s*(?:point\s*)?(\d{{1,2}})\s*(?:rupaye\s*)?({UNIT})\b"
               rf"|(\d{{1,3}})\s*point\s*(\d{{1,2}})\s*(?:{CUR}|rupaye|rupees)\s*({UNIT})\b")


def _price_range(m: re.Match) -> str:
    c1, a, b, u1, sep, c2, c, d, u2 = m.groups()
    # keep plain numbers / integer-rupee ranges alone (e.g. "5 to 7 seat", "₹18,500 - ₹22,000")
    if not (u1 or u2 or ((c1 or c2) and (b or d))):
        return m[0]
    out = f"{_lakh(a, b)} se {_lakh(c, d)}{' rupaye' if (c1 or c2) and not (b or d) else ''}"
    return f"{out} tak" if re.fullmatch(r"[-–—]", sep.strip()) else out


def say_fix(t: str) -> str:
    """Pronunciation (owner 2026-12-23: "Hyryder ko 'hi-reader' bol rahi hai ... hard-coded kar do"). Only what the voice
    reads changes; the chat shows the words as written. Each rule was checked by a Sarvam round trip (speak, then
    transcribe): "Hyryder" in English came back "hi-ridder", "High Rider" came back right; "km/l" was "kilometre by L",
    "T&C" "T N C".
    Prices (owner 2026-12-24 "10 point 99 lakh nhi bol rhi, 10 rs 99 lakh bol rhi"): every lakh figure is spoken as
    "10 point 99 lakh" (das point ninyanve lakh), never with ₹/Rs/rupaye split inside the number. Same as lib/sayfix.ts."""
    t = re.sub(r"\b(?:Hyryder|Hyrider|Hyrydr|Hairaider|Hi-?rider)\b", "High Rider", t, flags=re.I)
    t = t.replace("लाखों", "lakh").replace("लाख", "lakh").replace("रुपये", "rupaye").replace("रुपया", "rupaye")
    t = t.replace("रू.", "rupaye").replace("से", "se")
    t = re.sub(BROKEN_LAKH, lambda m: _lakh(m[1] or m[4], m[2] or m[5]), t, flags=re.I)
    t = re.sub(PRICE_RANGE, _price_range, t, flags=re.I)
    t = re.sub(PRICE_SINGLE, lambda m: f"{_lakh(m[2], m[3])}{' rupaye' if m[1] and not m[3] else ''}", t, flags=re.I)
    t = re.sub(PRICE_SHORT_LAKH, lambda m: _lakh(m[2], m[3]), t)
    t = re.sub(RUPEE_DECIMAL, lambda m: _lakh(m[2], m[3]), t, flags=re.I)
    t = re.sub(CUR + r"\s*([\d,]+)", r"\1 rupaye", t)
    t = re.sub(r"\bkm\s*/\s*l(?:itre|iter)?\b", "km per litre", t, flags=re.I)
    t = re.sub(r"\bkm\s*/\s*kg\b", "km per kg", t, flags=re.I)
    t = re.sub(r"\bkm\s*/\s*h(?:r)?\b", "km per hour", t, flags=re.I)
    t = re.sub(r"\bT\s*&\s*C\b", "terms and conditions", t, flags=re.I)
    # last-resort for bare decimals left in a price sentence, never engine size ("1.5L") or mileage ("27.97 km")
    if re.search(r"(?:price|₹|lakh|ex-showroom|on-road|rupaye|Rs\.?|INR|petrol|hybrid|cng|variant)", t, re.I):
        t = re.sub(r"\b(\d{1,2})\.(\d{2})\s*L\b", lambda m: _lakh(m[1], m[2]), t, flags=re.I)
        t = re.sub(r"\b(\d{1,2})\.(\d{2})\b(?!\s*(?:L\b|km|kg|lakh|lac|%|percent|rupaye|rupees|rs|inr))",
                   lambda m: _lakh(m[1], m[2]), t, flags=re.I)
    t = re.sub(r"(\d)\.(\d+)", r"\1 point \2", t)
    t = re.sub(r"(\d)\s*%", r"\1 percent", t)
    return re.sub(r"\s*&\s*", " and ", t)


def spoken(t: str) -> str:
    """What is read aloud: no markdown, brackets, emojis or thinking tags (as app/api/groq/chat clean()), pronunciation fixed."""
    t = re.sub(r"<think>[\s\S]*?</think>", "", t)
    t = re.sub(r"\([^)]*\)|\[[^\]]*\]", "", t)
    t = re.sub(r"[*_#`\"“”]", "", t)
    return say_fix(re.sub(r"\s+", " ", t).strip())


# English or Hindi (2026-12-23 test: English questions got Hinglish answers although the prompt says to match): an
# all-Roman line with no Hindi word is English, and that turn gets a one-line instruction to answer in English
_HINDI_WORDS = re.compile(r"\b(hai|hain|ka|ki|ke|ko|mein|mujhe|kya|kitna|kitni|nahi|aap|batao|bataiye|karo|karna|karni|chahiye|"
                          r"kaisi|kaisa|wala|wali|par|se|aur|bhi|haan|ji|mera|meri|hum|kab|kahan|kyun|dena|lena|baat)\b", re.I)


def is_english(t: str) -> bool:
    words = re.findall(r"[A-Za-z']+", t or "")
    return len(words) >= 3 and all(ord(c) < 128 for c in t) and not _HINDI_WORDS.search(t)


# ---------------------------------------------------------------- Neha
class Neha(Agent):
    def __init__(self, instructions: str, room: rtc.Room, chat_ctx: llm.ChatContext | None = None,
                 tools: list | None = None) -> None:
        super().__init__(instructions=instructions, chat_ctx=chat_ctx, tools=tools or [])
        self.room = room
        self.visitor = ""

        self.collecting = False
        self.awaiting = ""
        self.known_fields = set()
        self.hyryder_page = False
        self.page_rules = instructions

    async def llm_node(self, chat_ctx, tools, model_settings):
        # The text and speech paths share the same dispatch and consent boundary.
        msgs = [m for m in chat_ctx.items if getattr(m, "type", "") == "message" and m.role in ("user","assistant")]
        if msgs and msgs[-1].role == "user":
            q = (msgs[-1].text_content or "").lower().strip()
            pending, self.awaiting = self.awaiting, ""
            answer = re.sub(r"[,.!?।]+", "", q).strip()
            if pending in ("saved","sent") and answer in {"haan bhej dijiye", "bhej do", "send it", "please send", "yes please", "haan sab sahi hai details team ko bhej dijiye"}:
                self.awaiting = pending
                yield "Test details pehle hi local file mein save ho gayi hain." if pending == "saved" else "Details pehle hi bhej di hain."
                return
            if self.collecting and self.hyryder_page:
                yes = answer in {"haan", "yes", "haan ji", "ji haan", "yes please", "haan bhej dijiye", "bhej do", "send it", "please send", "हाँ", "हां"}
                if pending == "number" and (yes or answer in {"haan number sahi hai", "number sahi hai", "yes correct", "correct"}):
                    if "name" not in self.known_fields:
                        yield "Aapka naam kya hai?"
                        return
                    if "showroom" not in self.known_fields or "timeline" not in self.known_fields:
                        yield "Aapka preferred showroom kaunsa hai aur gaadi kab tak lene ka plan hai?"
                        return
                    self.awaiting = "send"
                    yield "May I send these details to the showroom team?" if answer.startswith(("yes","correct")) else "Ye details showroom team ko bhej doon?"
                    return
                button = answer == "haan sab sahi hai details team ko bhej dijiye"
                if button or (pending == "send" and yes):
                    result = await self.browser("submit_details", {})
                    if result.startswith(("Sent to", "Already sent")):
                        self.collecting = False
                        self.awaiting = "saved" if "TEST-" in result else "sent"
                        if "TEST-" in result:
                            yield "Test details local file mein save ho gayi hain. Koi appointment confirm nahi hui."
                        else:
                            yield "Details bhej di hain. Appointment showroom confirm karega."
                    elif result.startswith("Not sent"):
                        yield "Naam aur mobile number dono chahiye. Pehle details check kar lein."
                    else:
                        yield "Submission confirm nahi hua. Kripya details check karein."
                    return
            declining = re.search(r"\b(cancel|stop|mat bhej\w*|nahi chahiye|not interested|no thanks|don't book|do not book|don't send|do not send)\b", q)
            if declining or (self.collecting and re.fullmatch(r"(?:no|nahi|nahin|nahi ji|no thank you)[.! ]*", q)):
                self.collecting = False
                if not re.search(r"price|difference|mileage|features|kitna|compare", q):
                    if re.search(r"cancel|mat bhej|don't send|do not send", q):
                        yield ("I will stop here. Please contact the showroom to change any existing booking." if is_english(q) and not re.search(r"mat|karo|meri|nahi",q) else "Theek hai, main yahin rukti hoon. Pehle se koi booking hai toh use cancel karne ke liye showroom se baat karein.")
                    else:
                        yield "Okay." if is_english(q) else "Theek hai."
                    return
            elif (re.search(r"test[ -]?drive|book(?:ing)?|call ?back|price quote|appointment|sales executive|टेस्ट ड्राइव", q)
                  and not re.search(r"amount|available|kitne|kitna|charge|nahi|don't|not now", q)):
                self.collecting = True
            elif len(msgs)>1 and re.fullmatch(r"(?:yes|haan|ji haan|sure|okay)[.! ]*", q) and re.search(
                    r"test drive|call ?back|appointment|quote", (msgs[-2].text_content or "").lower()):
                self.collecting = True
            if self.collecting and self.hyryder_page:
                # Persist only explicit values; do not let an acknowledgement stand in for a tool call.
                raw = (msgs[-1].text_content or "").strip()
                fields = {}
                if re.search(r"test[ -]?drive",q):
                    fields["interest"] = "Test drive"
                rules = {
                    "name": r"\b(?:mera naam|my name is|naam hai)\s+([a-z][a-z .'-]{1,45}?)(?=\s+(?:hai|and|aur|mobile|phone)\b|[.,;]|$)",
                    "budget": r"\b(?:budget(?: is| hai)?\s*)?((?:\d+(?:\.\d+)?\s*[-–]\s*)?\d+(?:\.\d+)?\s*(?:lakh|lac)s?)\b",
                    "appointment": r"\b((?:next |this )?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|weekend|tomorrow|kal))\b",
                    "showroom": r"\b(dwarka|motinagar|chattarpur|shalimar|najafgarh|narela|okhla|mundka|rajapuri|lajpatnagar)\s+showroom\b",
                    "variant": r"\b((?:hybrid |cng )?[esgv](?: at| dt)?)\s+variant\b",
                    "fuel": r"\b(petrol|hybrid|cng|neodrive)\b",
                }
                if not re.search(r"\b(or|ya|versus|vs|nahi|not|maybe|compare|difference|price|offer)\b|\?",q):
                    for k,pattern in rules.items():
                        m = re.search(pattern,raw,re.I)
                        if m:
                            fields[k] = m[1].strip()
                mobile = re.search(r"(?<!\d)(?:\+?91[ -]?|0)?([6-9](?:[ -]?\d){9})(?!\d)",raw)
                if mobile and not re.search(r"\b(wrong|galat|not|nahi)\b",q):
                    fields["mobile"] = re.sub(r"\D","",mobile[1])
                if fields:
                    result = await self.browser("fill_details",fields)
                    if "Noted on the customer's screen" in result:
                        en = is_english(q) and not re.search(r"\b(naam|hai|chahiye|karni|mera|karo|sirf|ko)\b",q)
                        missing = result.partition("Still needed:")[2].split(".")[0]
                        if "name" in missing:
                            yield "What is your name?" if en else "Aapka naam kya hai?"
                            return
                        if "mobile" in missing and not re.search(r"\b(mobile|number|phone)\b.*\d",q):
                            yield "Please share your ten digit mobile number." if en else "Aapka das ankon ka mobile number kya hai?"
                            return
                        if "mobile" in fields:
                            digits = fields["mobile"]
                            self.awaiting = "number"
                            num = " ".join(digits[:5]) + ", " + " ".join(digits[5:])
                            yield ("Is this number correct? " if en else "Kya ye number sahi hai? ") + num + "."
                            return
            if self.collecting and re.search(r"\b(mobile|phone|number|contact)\b",q):
                number = re.search(r"\+?\d[\d -]*",q)
                if number and not re.fullmatch(r"(?:91|0)?[6-9]\d{9}",re.sub(r"\D","",number[0])):
                    yield ("Please repeat your ten digit mobile number." if is_english(q) else "Mobile number das ankon ka hona chahiye. Kripya poora number dobara bataiye.")
                    return
            if not self.collecting and self.hyryder_page:
                reply = self.guidance(q)
                if reply:
                    yield reply
                    return
        if not self.collecting:
            tools = [tool for tool in tools if getattr(tool, "id", getattr(tool, "name", "")) not in ("fill_details","submit_details")]
        async for delta in Agent.default.llm_node(self, chat_ctx, tools, model_settings):
            yield delta

    def guidance(self, q: str) -> str:
        # Short, non-binding answers to common advisory intents. No invented quotes.
        en = is_english(q) and not re.search(r"\b(kaunsi|milta|hogi|kitne|pata|gaadi|aap|chahiye|batao|hai|hain|bataiye|liye|karo|padegi)\b",q)
        def say(hi, english):
            return english if en else hi
        if re.search(r"\b(booking amount|booking fee|booking deposit)\b",q):
            return say("Booking amount showroom team se confirm karna hoga. Aap kaunsa variant dekh rahe hain?", "The showroom needs to confirm the booking amount. Which variant are you considering?")
        if re.search(r"\bsafety\b",q) and "6 airbags" in self.page_rules.lower():
            return say("Hyryder mein chhe airbags hain. Baaki safety features variant ke hisaab se showroom se confirm karne honge.", "The Hyryder has six airbags. The showroom can confirm other safety features by variant.")
        if re.search(r"\b(down ?payment|emi|interest rate)\b",q):
            return say("EMI aur down payment finance team confirm karegi. Aap kaunsa variant dekh rahe hain?", "Our finance team can confirm the down payment and EMI. Which variant are you considering?")
        if re.search(r"\b(offers?|discounts?|benefits?)\b", q) and "exchange" not in q:
            if re.search(r"benefits up to\s*₹3 lakh",self.page_rules,re.I):
                return say("Page par teen lakh rupaye tak ke benefits ka zikr hai. Aaj ka offer aur aapki eligibility showroom confirm karega.", "The page advertises benefits up to three lakh rupees. The showroom must confirm current validity and eligibility.")
            return say("Aaj ka offer showroom se confirm karna hoga.", "The showroom needs to confirm today's offer.")
        if re.search(r"\b(connected features|connectivity|carplay|android auto)\b",q):
            return say("Connected features variant ke hisaab se showroom se confirm karne honge. Aap kaunsa variant dekh rahe hain?", "The showroom can verify connectivity by variant. Which one are you considering?")
        if re.search(r"hybrid",q) and re.search(r"petrol|neodrive|neo drive",q):
            return say("NeoDrive petrol mein mild hybrid assist hai. Strong hybrid mein electric motor se city traffic mein petrol bach sakta hai. Aap roz kitne kilometre chalaate hain?", "NeoDrive uses mild hybrid assistance. The strong hybrid can save fuel in city traffic. How far do you drive daily?")
        if re.search(r"\b(vs\.?|versus|compare|comparison)\b",q) and re.search(r"creta|vitara|seltos|brezza|innova",q):
            return say("Hyryder ka strong hybrid shehar mein fuel bachane mein madad karta hai. Doosri gaadi ke exact specs mere paas nahi hain. Aap mileage compare karna chahenge ya space?", "The Hyryder strong hybrid can save fuel in city traffic. I don't have verified figures for the other car. Is mileage or space your priority?")
        if re.search(r"\b(on[- ]?road|price|booking|test drive|mileage|exchange|insurance|service|features)\b",q):
            return ""
        if re.search(r"family|parivaar", q):
            return say("Family ke liye pehle seating dekhte hain. Aapke saath aam taur par kitne log safar karte hain?", "How many people usually travel together in your family?")
        if re.search(r"daily|office|commute",q):
            return say("Office ke liye running cost dekhte hain. Roz kitne kilometre ka aana jaana hai?", "For commuting, running cost matters. How far is your daily round trip?")
        if re.search(r"long[- ]distance|highway|long trip",q):
            return say("Lambe safar ke liye comfort aur luggage space zaroori hain. Aksar kitne log saath jaate hain?", "For long trips, comfort and luggage space matter. How many people normally travel together?")
        if re.search(r"low[- ]maintenance|maintenance cost",q):
            return say("Service ka kharcha usage par depend karta hai. Aap mahine mein kitne kilometre chalate hain?", "Service costs depend on usage. How many kilometres do you drive per month?")
        if re.search(r"\b(budget|lakh|lac)\b",q) and re.search(r"\d|das|baarah|barah",q):
            return say("Aapke budget mein insurance aur registration bhi shaamil hain, ya aap ex showroom price dekh rahe hain?", "Does your budget include insurance and registration, or is it for the ex-showroom price?")
        if re.search(r"pata nahi|suggest|recommend|best variant|best option",q):
            return say("Chaliye, use ke hisaab se chunate hain. Aap zyada shehar mein chalate hain ya highway par?", "Do you drive mostly in the city or on highways?")
        return ""

    async def browser(self, name: str, args: dict) -> str:
        """Runs a tool in the visitor's browser (same code as the other engines) and returns what the model should know."""
        if name in ("fill_details", "submit_details") and not self.collecting:
            return "No lead requested. Answer the question without asking for contact details."
        if not self.visitor:
            return "The customer's screen is not connected. Offer a callback from the team."
        try:
            result = await self.room.local_participant.perform_rpc(
                destination_identity=self.visitor, method="neha.tool",
                payload=json.dumps({"name": name, "args": args}), response_timeout=15.0)
            if name == "fill_details" and "Noted on the customer's screen" in result:
                for field in ("name", "mobile", "showroom", "timeline"):
                    label = "buying timeline" if field == "timeline" else field
                    if label + " = " in result:
                        self.known_fields.add(field)
                if "mobile = " in result:
                    self.awaiting = "number"
            return result
        except Exception as e:
            log.warning("tool %s failed: %s", name, type(e).__name__)
            return "The dealership data could not be reached right now. Offer a callback from the team."

    @function_tool
    async def toyota_info(self, context: RunContext, question: str) -> str:
        """Call this before saying any Galaxy Toyota fact that the PAGE KNOWLEDGE in your instructions does not show: prices,
        EMI, offers, specs, mileage, variants, colours, safety, comparisons, showroom and service centre addresses, timings
        and phone numbers, warranty, insurance, exchange, documents, service. Returns the exact answer from the
        dealership's data.

        Args:
            question: The customer's question as they asked it (Hinglish ok), with the car named
        """
        return await self.browser("toyota_info", {"question": question})

    @function_tool
    async def kb_search(self, context: RunContext, query: str) -> str:
        """Search the Galaxy Toyota website for anything toyota_info had no answer for.

        Args:
            query: what to look for
        """
        return await self.browser("kb_search", {"query": query})

    @function_tool
    async def initiate_phone_call(self, context: RunContext, location: str) -> str:
        """The customer asks to be connected to, to call, or for the number of a Galaxy Toyota location. Shows a Call
        button for it on their screen. Returns the line to say.

        Args:
            location: The place and the kind, as the customer said it: e.g. Moti Nagar showroom, Okhla service centre
        """
        return await self.browser("initiate_phone_call", {"location": location})

    @function_tool
    async def submit_details(self, context: RunContext) -> str:
        """Sends the noted details to the Galaxy Toyota team. Only after the customer has said yes to sending them."""
        # consent guard (as app/api/groq/chat): only right after she asked "ye details team ko bhej doon?" and it was said
        # (test 2026-12-23: her question failed on a rate limit, the model still sent on "haan bhej dijiye")
        last = ""
        for item in reversed(self.chat_ctx.items):
            if getattr(item, "type", "") == "message" and item.role == "assistant" and (item.text_content or "").strip():
                last = item.text_content.lower()
                break
        turns = [m for m in self.chat_ctx.items if getattr(m, "type", "") == "message" and m.role in ("user", "assistant")]
        answer = (turns[-1].text_content or "").strip().lower() if turns and turns[-1].role == "user" else ""
        words = re.sub(r"[ ,.!?।]+", " ", answer).strip().split()
        yes = set("haan haanji ha han yes ok okay sure bilkul ahead हाँ हां".split())
        action = set("bhej send भेज".split())
        allowed = yes | action | set("ji please it do go dijiye deejiye de karo kar sakte hain theek hai जी दीजिए दो".split())
        consent = bool(set(words) & yes or (set(words) & action and len(words) > 1))
        asked = re.search(r"bhej|send|भेज", last) and re.search(r"team|details|जानकारी|डिटेल", last)
        if not (asked and consent and set(words) <= allowed and not re.search(r"already sent|bhej diya|sent to", last)):
            return ("Not sent yet. First ask the customer in one short line: 'Ye details team ko bhej doon?' and wait for "
                    "their yes; only then call submit_details.")
        return await self.browser("submit_details", {})

    async def on_user_turn_completed(self, turn_ctx: llm.ChatContext, new_message: llm.ChatMessage) -> None:
        # owner 2026-12-22: noise must never become a made-up question
        if is_noise_text(new_message.text_content or ""):
            log.info("noise text ignored")
            raise StopResponse()
        if is_english(new_message.text_content or ""):
            turn_ctx.add_message(role="system", content="The customer spoke English: answer this in English only.")


async def app_config(car: str) -> dict:
    """Neha's page prompt, greeting and details-tool schema from the Next app (app/api/lk-config: lib/prompt.ts)."""
    async with aiohttp.ClientSession() as s:
        async with s.get(f"{APP}/api/lk-config", params={"car": car}, headers={"x-neha-agent": AGENT_KEY},
                         timeout=aiohttp.ClientTimeout(total=10)) as r:
            r.raise_for_status()
            return await r.json()


# ---------------------------------------------------------------- the worker
# OpenAI failed in a call (no credits, outage): the next calls start straight on Groq for 10 minutes, so only one
# visitor waits for the switch (jobs run as threads of this one process, so this is shared)
S2S_DOWN_UNTIL = [0.0]
S2S_COOLDOWN_S = float(os.getenv("NEHA_S2S_COOLDOWN_S", "600"))

# one warm job runner is enough for a test laptop (more of them starved its CPU and LiveKit skipped jobs); the load
# threshold is high because the laptop runs the browser, the app and the voice helper as well
server = AgentServer(num_idle_processes=1, load_threshold=0.98, initialize_process_timeout=30.0)


def prewarm(proc: JobProcess) -> None:
    proc.userdata["vad"] = silero.VAD.load(min_silence_duration=0.45, min_speech_duration=0.18, activation_threshold=0.72)
    try:  # loading it inside a call costs ~2.6 s
        from livekit.plugins import noise_cancellation  # noqa: F401
    except Exception:
        pass


server.setup_fnc = prewarm


@server.rtc_session(agent_name="neha")
async def entrypoint(ctx: JobContext) -> None:
    meta = {}
    try:
        meta = json.loads(ctx.job.metadata or "{}")
    except ValueError:
        pass
    car = re.sub(r"[^a-z0-9_]", "", str(meta.get("car", "")).lower())[:40]
    # join the room at once (the visitor's card waits for Neha to appear), and fetch her prompt meanwhile
    cfg, _ = await asyncio.gather(app_config(car), ctx.connect())

    # pure-Indian default (owner 2026-12-23): NEHA_LK_BRAIN=sarvam = Saaras v4 hears, Sarvam 105B thinks, Bulbul speaks;
    # Groq/Gemini/Cerebras are automatic fallbacks only if Sarvam fails. NEHA_LK_BRAIN=s2s keeps OpenAI Realtime (one
    # model) when OPENAI_API_KEY is set, and moves to the Sarvam pipeline by itself if it fails mid-call.
    brain = os.getenv("NEHA_LK_BRAIN", "sarvam").lower()

    def make_neha(chat_ctx: llm.ChatContext | None = None) -> Neha:
        holder: list[Neha] = []

        async def fill_details(raw_arguments: dict, context: RunContext) -> str:
            return await holder[0].browser("fill_details", raw_arguments)

        # fill_details takes the shared enum lists (app/utils/leadForm.ts), so its schema comes from the app
        n = Neha(cfg["instructions"], ctx.room, chat_ctx=chat_ctx,
                 tools=[function_tool(fill_details, raw_schema=cfg["fill_details"])])
        holder.append(n)
        return n

    def pipeline_session() -> AgentSession:
        # pure-Indian first: sarvam-105b-conversations (no reasoning overhead, ~1 s first token, Hinglish-native).
        # A failed/rate-limited model is left at once for the next one, and the session stays on it.
        brains = []
        sv = sarvam_llm()
        if sv is not None and brain != "groq":
            brains.append(sv)
        # 2026-12-23 speed: gpt-oss "thinks" before it speaks (750 characters of reasoning by default, measured): low
        # effort keeps the first word at ~0.4-0.8 s; qwen does not think at all
        def effort(m: str) -> dict:
            return {"reasoning_effort": "low"} if "gpt-oss" in m else ({"reasoning_effort": "none"} if "qwen" in m else {})
        brains += [groq.LLM(model=m, temperature=0.5, max_completion_tokens=400, max_retries=0, **effort(m)) for m in MODELS]
        # 2026-12-23: Groq's free tier gives each model only 100 answers a day and 8,000 tokens a minute (~3 answers a
        # minute with Neha's prompt). Gemini Flash-Lite (the app's existing GEMINI_API_KEY, free tier) answers when all
        # Groq models are busy: first word ~1 s in the test, with correct Hyryder facts
        gkey = os.getenv("GEMINI_API_KEY", "").strip()
        if gkey:
            import openai as _oa
            from livekit.plugins import openai as lk_openai
            gclient = _oa.AsyncClient(api_key=gkey, base_url="https://generativelanguage.googleapis.com/v1beta/openai/",
                                      max_retries=0, timeout=10.0)
            for m in [x.strip() for x in os.getenv("GEMINI_MODELS", "gemini-3.1-flash-lite").split(",") if x.strip()]:
                brains.append(lk_openai.LLM(model=m, client=gclient, temperature=0.5, max_completion_tokens=400))
        # owner 2026-12-23: Cerebras (free tier, its own per-minute limit) after the Groq models, only when
        # CEREBRAS_API_KEY is in .env.local; the key is never printed
        ckey = os.getenv("CEREBRAS_API_KEY", "").strip()
        if ckey:
            import openai as _oa
            from livekit.plugins import openai as lk_openai
            cclient = _oa.AsyncClient(api_key=ckey, base_url="https://api.cerebras.ai/v1", max_retries=0, timeout=10.0)
            for m in [x.strip() for x in os.getenv("CEREBRAS_MODELS", "gpt-oss-120b,llama-3.3-70b").split(",") if x.strip()]:
                brains.append(lk_openai.LLM.with_cerebras(model=m, client=cclient, temperature=0.5))
        return AgentSession(
            vad=ctx.proc.userdata["vad"],
            stt=hearing(ctx.proc.userdata["vad"]),
            # a brain that has not started its answer in 2.5 s is skipped (was 4 s: a slow or queued model meant silence)
            llm=llm.FallbackAdapter(brains, attempt_timeout=6.0, first_token_timeout=2.5, max_retry_per_llm=0, sticky=True)
            if len(brains) > 1 else brains[0],
            tts=HelperTTS(),
            turn_handling={
                "turn_detection": "vad",
                "endpointing": {"min_delay": 0.45, "max_delay": 2.5},
                # owner 2026-12-22 "horn / khadkhad pe Neha na ruke": half a second of voice before she stops, and if
                # it was only noise (no words), she carries on with what she was saying
                "interruption": {"enabled": True, "mode": "vad", "min_duration": 0.5,
                                 "resume_false_interruption": True, "false_interruption_timeout": 1.0},
                # off 2026-12-23: the early guess doubled tokens per turn and hit Groq free 8k TPM (English turns always redid it)
                "preemptive_generation": {"enabled": os.getenv("NEHA_PREEMPTIVE", "0") == "1"},
            },
        )

    def s2s_session() -> AgentSession:
        from openai.types.beta.realtime.session import TurnDetection
        from openai.types.realtime import AudioTranscription
        from livekit.plugins import openai as lk_openai
        OPENAI_KEY = os.getenv("OPENAI_API_KEY", "").strip()   # deploy copy: from env only (never printed)
        if not OPENAI_KEY:
            raise RuntimeError("no OPENAI_API_KEY")
        key = OPENAI_KEY if os.getenv("NEHA_LK_TEST_S2S_FAIL") != "1" else "sk-test-invalid"   # fallback test
        return AgentSession(
            llm=lk_openai.realtime.RealtimeModel(
                model=os.getenv("NEHA_S2S_MODEL", "gpt-realtime-2.1"),
                voice=os.getenv("NEHA_S2S_VOICE", "marin"),
                speed=float(os.getenv("NEHA_S2S_SPEED", "0.875")),
                api_key=key,
                input_audio_noise_reduction="near_field",
                input_audio_transcription=AudioTranscription(model="gpt-4o-mini-transcribe", prompt=STT_PROMPT),
                # owner 2026-12-22 noise: a higher bar than OpenAI's 0.5, so horns and far voices start no turn
                turn_detection=TurnDetection(type="server_vad", threshold=0.65, prefix_padding_ms=300,
                                             silence_duration_ms=550, create_response=True, interrupt_response=True),
            ),
        )

    audio_in: dict = {}
    if os.getenv("NEHA_LK_NOISE", "1") == "1":
        try:  # LiveKit Cloud's noise cancellation (Krisp BVC: keeps only the voice nearest the mic)
            from livekit.plugins import noise_cancellation
            audio_in["noise_cancellation"] = noise_cancellation.BVC()
        except Exception as e:
            log.warning("noise cancellation off: %s", type(e).__name__)
    # the room is not deleted when a session closes (the OpenAI -> Sarvam pipeline switch closes one); the room's own 30 s
    # empty timeout (app/api/lk-token) removes it after the visitor leaves
    room_options = room_io.RoomOptions(audio_input=room_io.AudioInputOptions(**audio_in), close_on_disconnect=True,
                                       delete_room_on_close=False)

    state = {"session": None, "neha": None, "kind": "", "switching": False}
    last_sorry = [0.0]

    def on_error(ev) -> None:
        err = getattr(ev, "error", None)
        sess = state["session"]
        if state["kind"] == "s2s" and isinstance(err, llm.RealtimeModelError) and not err.recoverable:
            log.warning("OpenAI realtime failed (%s): moving this call to the Sarvam pipeline", type(getattr(err, "error", err)).__name__)
            S2S_DOWN_UNTIL[0] = time.monotonic() + S2S_COOLDOWN_S
            asyncio.ensure_future(switch_to_pipeline())
            return
        if isinstance(err, llm.LLMError) and not err.recoverable and sess is not None:
            # every brain busy (free limit or credits used up): a short line instead of silence, at most once in 20 s
            now = asyncio.get_event_loop().time()
            if now - last_sorry[0] > 20:
                last_sorry[0] = now
                sess.say("Sorry, ek second, network thoda slow hai. Kya aap ek baar dobara bolenge?", add_to_chat_ctx=False)

    async def begin(kind: str, chat_ctx: llm.ChatContext | None = None) -> None:
        n = make_neha(chat_ctx)
        n.hyryder_page = car == "offer_hyryder"
        n.collecting = kind == "s2s"
        n.visitor = state["neha"].visitor if state["neha"] else ""
        sess = s2s_session() if kind == "s2s" else pipeline_session()
        sess.on("error", on_error)
        if kind != "s2s":
            def timing(ev):
                m = ev.metrics
                for key in ("ttft", "ttfb", "end_of_utterance_delay", "transcription_delay"):
                    value = getattr(m, key, None)
                    if isinstance(value, (int, float)):
                        log.info("timing %s %s %.3f", type(m).__name__, key, value)
            sess.on("metrics_collected", timing)
        await sess.start(agent=n, room=ctx.room, room_options=room_options)
        state.update(session=sess, neha=n, kind=kind)
        log.info("brain: %s", kind)

    async def switch_to_pipeline() -> None:
        if state["switching"] or state["kind"] != "s2s":
            return
        state["switching"] = True
        old, hist = state["session"], state["neha"].chat_ctx
        try:
            await old.aclose()
        except Exception:
            pass
        await begin("sarvam", hist)
        # only when the customer had already said something (2026-12-23 test: OpenAI failed before the first word, and
        # this line cut her recorded greeting for nothing)
        if any(getattr(m, "role", "") == "user" for m in getattr(hist, "items", [])):
            state["session"].say("Sorry, ek second ki dikkat thi. Ab boliye, main sun rahi hoon.", add_to_chat_ctx=False)

    try:
        s2s_ok = brain == "s2s" and time.monotonic() >= S2S_DOWN_UNTIL[0]
        if brain == "s2s" and not s2s_ok:
            log.info("OpenAI failed a few minutes ago: this call starts on the Sarvam pipeline")
        await begin("s2s" if s2s_ok else "sarvam")
    except Exception as e:
        log.warning("OpenAI realtime could not start (%s): Sarvam pipeline answers", type(e).__name__)
        await begin("sarvam")

    visitor = await ctx.wait_for_participant()
    state["neha"].visitor = visitor.identity

    # the browser says when to begin: {said} = the recorded greeting it already played (then she does not greet again)
    started = asyncio.Event()

    async def on_start(data: rtc.RpcInvocationData) -> str:
        if started.is_set():
            return "ok"
        started.set()
        said, skip = "", False
        try:
            j = json.loads(data.payload or "{}")
            said, skip = str(j.get("said", "")).strip()[:400], bool(j.get("skip"))
        except ValueError:
            pass
        if skip:  # a typed question came first: no greeting, it is answered at once
            return "ok"
        n, sess = state["neha"], state["session"]
        if said:
            c = n.chat_ctx.copy()
            c.add_message(role="assistant", content=said)
            await n.update_chat_ctx(c)
        elif cfg.get("greeting"):
            if state["kind"] == "s2s":   # a realtime model has no separate voice to read a fixed line: it says it itself
                sess.generate_reply(instructions=f'Say exactly this greeting, nothing more: "{cfg["greeting"]}"')
            else:
                sess.say(cfg["greeting"])
        return "ok"

    async def on_text(data: rtc.RpcInvocationData) -> str:
        text = str(json.loads(data.payload or "{}").get("text", "")).strip()[:500]
        sess = state["session"]
        if text and sess is not None:
            sess.interrupt()
            sess.generate_reply(user_input=text)
        return "ok"

    ctx.room.local_participant.register_rpc_method("neha.start", on_start)
    ctx.room.local_participant.register_rpc_method("neha.text", on_text)


if __name__ == "__main__":
    cli.run_app(server)
