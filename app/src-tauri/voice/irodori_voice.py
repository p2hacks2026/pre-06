"""Speech worker. The app sends one JSON message per line on stdin.

With an ElevenLabs key it reads with ElevenLabs v4 Turbo (#591, #610) and falls back to the offline Irodori engine.
The app can pick another voice service instead (OpenAI, Google Cloud Text-to-Speech, Azure Speech); each one falls back
to Irodori in the same way."""

from collections import OrderedDict, deque
from array import array
import base64
from contextlib import redirect_stdout
import ctypes
from dataclasses import dataclass
import gc
import io
import json
import os
from pathlib import Path
import random
import re
import shutil
import subprocess
import sys
from threading import Condition, Thread
import time
import urllib.error
import urllib.request
import wave as wav

MODEL = "Aratako/Irodori-TTS-v5-Small"
# The distilled model is made for 4 steps. The normal one sounds robotic with so few, so it gets more on a GPU.
FAST_MODEL = MODEL + "-MF"
STEPS = {"fast": 4, "cuda": 20, "cpu": 4}
THREADS = 6
# Below this much VRAM the codec runs on the CPU, to leave room for NEMU. and other apps.
SMALL_VRAM = 6 * 1024 ** 3


def roomy_gpu():
    if os.environ.get("NEMU_VOICE_DEVICE") == "cpu" or not shutil.which("nvidia-smi"):
        return False
    try:
        answer = subprocess.run(
            ["nvidia-smi", "--query-gpu=memory.total", "--format=csv,noheader,nounits"],
            capture_output=True, text=True, timeout=10, creationflags=subprocess.CREATE_NO_WINDOW,
        )
        return int(answer.stdout.split()[0]) * 1024 ** 2 >= SMALL_VRAM
    except (OSError, ValueError, IndexError, subprocess.SubprocessError):
        return False


# A sentence takes 2-5 s on a GPU but loading takes 40-130 s: load at startup and keep it longer,
# unless that would fill the GPU (a 4 GB one has only 190 MiB left).
GPU = False
IDLE_SECONDS = 180
CACHE_BYTES = 8 * 1024 * 1024
STYLES = {
    "neutral": ("gentle", "友だちに話しかける。自然でやわらかく、少しだけ気だるそう。"),
    "sleepy": ("very sleepy, mumbling", "眠りに落ちる寸前。こもった小さな声で、文の終わりへ向けてどんどんゆっくり小さくなる。"),
    "happy": ("bright and excited", "うれしさが弾けて大はしゃぎ。明るく高めの声で、元気いっぱいに。"),
    "awkward": ("embarrassed", "少し間をおいて、照れを隠すように小さく。"),
}
TIMING = os.environ.get("NEMU_VOICE_TIMING") == "1"
TIMING_OUTPUT = sys.stdout


# ElevenLabs (#591). v4 Turbo is made for real time (about 0.1 s plus the network) and reads audio tags (#610).
CLOUD_URL = "https://api.elevenlabs.io/v1/text-to-speech/{voice}?output_format=pcm_24000"
CLOUD_MODEL = "eleven_v4_turbo"
CLOUD_RATE = 24000
CLOUD_TIMEOUT = 8
# How long to use Irodori after a failure: a network error, too many requests or no credits left.
CLOUD_PAUSE = {"network": 30, "busy": 60, "credits": 1800}
# Eleven v4 has no speed setting, so the way of speaking is an audio tag in front of each sentence.
CLOUD_STYLES = {
    # Higher stability for NEMU.: less breath and wobble ("息遣い多すぎ").
    # NEMU.'s tags come from nemu_tagged(), not from here.
    "neutral": ({"stability": 0.7}, ""),
    "sleepy": ({"stability": 0.7}, ""),
    "happy": ({"stability": 0.4}, ""),
    "awkward": ({"stability": 0.5}, ""),
    # Nelka's lines (#610): calm. Only ElevenLabs has a voice for her.
    "nelka": ({"stability": 0.6}, "[calm] "),
}
NELKA = "nelka"
# NEMU. says every clause sleepily: [sleepy] goes in front of each one ("[sleepy]は1節1節でおく").
NEMU_CLAUSE_TAG = "[sleepy] "
NEMU_OPENER = "[眠たそうな声] "  # once at the start ([疲れた様子で] was dropped: "[疲れた様子で]をなくす")
# Now and then a later clause also gets this ("たまに途中の文節でも[眠そうな様子で]を入れて").
NEMU_SOMETIMES_TAG = "[眠そうな様子で] "
NEMU_SOMETIMES = 0.3  # chance for each clause after the first
# A clause ends after these marks, unless more marks or a closing bracket follow ("〜" is part of a word: ネムで〜す).
CLAUSE_END = re.compile(r"(?<=[、。，,!?！？…♪])(?=[^、。，,!?！？…♪」』）)\]])")


def nemu_tagged(text, chance=random.random):
    """The line with NEMU_CLAUSE_TAG before each clause, NEMU_OPENER once at the start,
    and NEMU_SOMETIMES_TAG before some of the later clauses."""
    clauses = [part.strip() for part in CLAUSE_END.split(text) if part.strip()]
    if not clauses:
        return NEMU_CLAUSE_TAG + NEMU_OPENER + text
    clauses[0] = NEMU_OPENER + clauses[0]
    for index in range(1, len(clauses)):
        if chance() < NEMU_SOMETIMES:
            clauses[index] = NEMU_SOMETIMES_TAG + clauses[index]
    return "".join(NEMU_CLAUSE_TAG + part for part in clauses)


class CloudError(Exception):
    """kind is "key" (the key or voice is wrong; stop until it changes) or a CLOUD_PAUSE key."""

    def __init__(self, kind, status=None, reason="", service="ElevenLabs"):
        # reason is the service's own error name (such as missing_permissions). It never holds the key.
        super().__init__(" ".join(str(part) for part in (service, kind, status, reason) if part))
        self.kind = kind
        self.reason = " ".join(str(part) for part in (status, reason) if part)


def error_name(detail):
    """The service's error name from an error body, such as voice_not_found. Only short ASCII names.
    ElevenLabs puts it in "detail"; OpenAI and Google put it in "error"."""
    try:
        body = json.loads(detail)
        found = body.get("detail") or body.get("error") or {}
        name = found.get("status") or found.get("code") or found.get("type") or "" if isinstance(found, dict) else ""
    except (ValueError, AttributeError):
        return ""
    return name if isinstance(name, str) and len(name) <= 60 and name.replace("_", "").isalnum() and name.isascii() else ""


CLOUD_FAILURES = {"key": "キー・声・モデルの設定", "busy": "混んでいる", "credits": "使える量の超過", "network": "つながらない"}


class Cloud:
    """ElevenLabs. The other services below have the same voice_for and render."""
    name = "ElevenLabs"
    # Only ElevenLabs' NEMU. voice is played faster (faster()): the others have their own speed setting.
    speeds_up = True

    def __init__(self, key, voice, opener=urllib.request.urlopen, nelka=""):
        self.key, self.voice, self.opener, self.nelka = key, voice, opener, nelka

    def voice_for(self, style):
        """The voice ID for a style, or "" when there is none (Nelka without her own voice)."""
        return self.nelka if style == NELKA else self.voice

    def render(self, text, style):
        settings, tag = CLOUD_STYLES[style]
        body = json.dumps({
            "text": tag + text if style == NELKA else nemu_tagged(text), "model_id": CLOUD_MODEL, "language_code": "ja",
            "voice_settings": {"similarity_boost": 0.75, **settings},
        }, ensure_ascii=False).encode("utf-8")
        request = urllib.request.Request(
            CLOUD_URL.format(voice=self.voice_for(style)), data=body, method="POST",
            headers={"xi-api-key": self.key, "Content-Type": "application/json", "Accept": "audio/pcm"},
        )
        try:
            with self.opener(request, timeout=CLOUD_TIMEOUT) as response:
                pcm = response.read()
        except urllib.error.HTTPError as error:
            detail = error.read(2000).decode("utf-8", "replace")
            reason = error_name(detail)
            if error.code in (400, 401, 403, 404, 422) and "quota" not in detail:
                raise CloudError("key", error.code, reason) from None
            if error.code == 429 and "quota" not in detail:
                raise CloudError("busy", error.code, reason) from None
            raise CloudError("credits" if "quota" in detail or error.code == 402 else "busy", error.code, reason) from None
        except (OSError, ValueError):
            raise CloudError("network") from None
        if len(pcm) < 2:
            raise CloudError("network")
        wave = io.BytesIO()
        with wav.open(wave, "wb") as out:
            out.setnchannels(1)
            out.setsampwidth(2)
            out.setframerate(CLOUD_RATE)
            out.writeframes(pcm[:len(pcm) // 2 * 2])
        return wave.getvalue()


def pcm_wave(pcm, rate):
    """Raw 16-bit mono samples as a wave file."""
    wave = io.BytesIO()
    with wav.open(wave, "wb") as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(rate)
        out.writeframes(pcm[:len(pcm) // 2 * 2])
    return wave.getvalue()


class OtherCloud:
    """A voice service other than ElevenLabs. Subclasses set name and make request(text, voice)."""
    name = ""
    speeds_up = False

    def __init__(self, key, voice, opener=urllib.request.urlopen, nelka="", **options):
        self.key, self.voice, self.opener, self.nelka = key, voice, opener, nelka
        self.options = options

    def voice_for(self, style):
        return self.nelka if style == NELKA else self.voice

    def failure(self, code, detail):
        """The CloudError kind for an HTTP error."""
        lowered = detail.lower()
        if code == 402 or "quota" in lowered or "billing" in lowered:
            return "credits"
        if code in (400, 401, 403, 404, 422):
            return "key"
        return "busy"

    def send(self, request):
        try:
            with self.opener(request, timeout=CLOUD_TIMEOUT) as response:
                return response.read()
        except urllib.error.HTTPError as error:
            detail = error.read(2000).decode("utf-8", "replace")
            raise CloudError(self.failure(error.code, detail), error.code, error_name(detail), self.name) from None
        except (OSError, ValueError):
            raise CloudError("network", service=self.name) from None

    def render(self, text, style):
        data = self.send(self.request(text, self.voice_for(style)))
        if len(data) < 2:
            raise CloudError("network", service=self.name)
        return self.wave(data)

    def wave(self, data):
        if data[:4] != b"RIFF":
            raise CloudError("network", reason="not_a_wave", service=self.name)
        return data


class OpenAICloud(OtherCloud):
    """OpenAI's speech endpoint. pcm is 24 kHz 16-bit mono. model, instructions (how to speak) are options."""
    name = "OpenAI"
    URL = "https://api.openai.com/v1/audio/speech"

    def failure(self, code, detail):
        # OpenAI says "insufficient_quota" with 429 when the credits are gone.
        if code == 429 and "insufficient_quota" not in detail:
            return "busy"
        return super().failure(code, detail)

    def request(self, text, voice):
        body = {"model": self.options.get("model") or "gpt-4o-mini-tts", "input": text, "voice": voice, "response_format": "pcm"}
        if self.options.get("instructions"):
            body["instructions"] = self.options["instructions"]
        return urllib.request.Request(
            self.URL, data=json.dumps(body, ensure_ascii=False).encode("utf-8"), method="POST",
            headers={"Authorization": f"Bearer {self.key}", "Content-Type": "application/json"},
        )

    def wave(self, data):
        return pcm_wave(data, 24000)


class GoogleCloud(OtherCloud):
    """Google Cloud Text-to-Speech with an API key. The voice name (ja-JP-Neural2-B) also gives the language."""
    name = "Google"
    URL = "https://texttospeech.googleapis.com/v1/text:synthesize"

    def failure(self, code, detail):
        # RESOURCE_EXHAUSTED is a rate limit or the quota; both pass with time.
        return "busy" if code == 429 else super().failure(code, detail)

    def request(self, text, voice):
        language = "-".join(voice.split("-")[:2]) or "ja-JP"
        body = {
            "input": {"text": text}, "voice": {"languageCode": language, "name": voice},
            "audioConfig": {"audioEncoding": "LINEAR16", "sampleRateHertz": 24000},
        }
        # The key goes in a header, not in the URL, so that it is not in any log of URLs.
        return urllib.request.Request(
            self.URL, data=json.dumps(body, ensure_ascii=False).encode("utf-8"), method="POST",
            headers={"X-Goog-Api-Key": self.key, "Content-Type": "application/json"},
        )

    def wave(self, data):
        try:
            audio = base64.b64decode(json.loads(data)["audioContent"])
        except (ValueError, KeyError, TypeError):
            raise CloudError("network", reason="no_audio", service=self.name) from None
        return super().wave(audio)  # LINEAR16 comes with a wave header


class AzureCloud(OtherCloud):
    """Azure Speech (text to speech REST). The region (japaneast) is an option."""
    name = "Azure"

    def failure(self, code, detail):
        return "busy" if code == 429 else super().failure(code, detail)

    def request(self, text, voice):
        language = "-".join(voice.split("-")[:2]) or "ja-JP"
        escape = lambda value: value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("'", "&apos;").replace('"', "&quot;")
        ssml = f"<speak version='1.0' xml:lang='{escape(language)}'><voice name='{escape(voice)}'>{escape(text)}</voice></speak>"
        region = self.options.get("region") or ""
        return urllib.request.Request(
            f"https://{region}.tts.speech.microsoft.com/cognitiveservices/v1", data=ssml.encode("utf-8"), method="POST",
            headers={
                "Ocp-Apim-Subscription-Key": self.key, "Content-Type": "application/ssml+xml",
                "X-Microsoft-OutputFormat": "riff-24khz-16bit-mono-pcm", "User-Agent": "NEMU",
            },
        )


CLOUDS = {"elevenlabs": Cloud, "openai": OpenAICloud, "google": GoogleCloud, "azure": AzureCloud}


def make_cloud(message):
    """The voice service from a "cloud" message, or None (no key or no voice: Irodori reads)."""
    key, voice = message.get("key", ""), message.get("voice", "")
    kind = CLOUDS.get(message.get("service") or "elevenlabs")
    if not (key and voice and kind):
        return None
    if kind is Cloud:
        return Cloud(key, voice, nelka=message.get("nelka", ""))
    options = {name: message.get(name, "") for name in ("model", "instructions", "region")}
    if kind is AzureCloud and not options["region"]:
        return None
    return kind(key, voice, nelka=message.get("nelka", ""), **options)


# NEMU. speaks this much faster than ElevenLabs reads (Eleven v4 has no speed setting, and tags such as
# [早口で] made it only 4% faster). The pitch stays: WSOLA joins short pieces of the voice where they line up.
NEMU_SPEED = 1.4  # "発声速度はもとの1.4倍"
WSOLA_FRAME = 0.04  # s
WSOLA_SEARCH = 0.01  # s, how far each piece may shift to line up with the last one


def stretch(np, sound, rate, speed):
    """Play `sound` `speed` times as fast with the same pitch (WSOLA: overlap-add with the best-matching offset)."""
    frame = max(int(rate * WSOLA_FRAME) // 2 * 2, 8)
    hop = frame // 2
    search = int(rate * WSOLA_SEARCH)
    if len(sound) < frame + 2 * search or speed == 1:
        return sound
    window = np.hanning(frame)
    count = int((len(sound) - frame - search) / (hop * speed))
    out = np.zeros(count * hop + frame)
    norm = np.zeros_like(out)
    natural = 0  # where the last piece would continue on its own
    for index in range(count):
        target = int(index * hop * speed)
        if index == 0:
            start = 0
        else:
            low, high = max(target - search, 0), min(target + search, len(sound) - frame)
            if high <= low:
                start = min(max(target, 0), len(sound) - frame)
            else:
                # the offset whose start looks most like the continuation of the last piece
                want = sound[natural:natural + hop]
                spans = np.lib.stride_tricks.sliding_window_view(sound[low:high + hop], hop)
                start = low + int(np.argmax(spans @ want))
        out[index * hop:index * hop + frame] += sound[start:start + frame] * window
        norm[index * hop:index * hop + frame] += window
        natural = start + hop
    return out / np.maximum(norm, 1e-3)


def faster(data):
    """A 16-bit mono wave made NEMU_SPEED times as fast. Without numpy the wave is returned as it is."""
    try:
        import numpy as np
    except ImportError:
        return data
    with wav.open(io.BytesIO(data)) as clip:
        rate = clip.getframerate()
        if clip.getnchannels() != 1 or clip.getsampwidth() != 2:
            return data
        sound = np.frombuffer(clip.readframes(clip.getnframes()), dtype="<i2").astype(np.float64) / 32768
    sound = stretch(np, sound, rate, NEMU_SPEED)
    out = io.BytesIO()
    with wav.open(out, "wb") as clip:
        clip.setnchannels(1)
        clip.setsampwidth(2)
        clip.setframerate(rate)
        clip.writeframes((np.clip(sound, -1, 1) * 32767).astype("<i2").tobytes())
    return out.getvalue()


def stage(name):
    """Tell the app which stage the voice is in, for the debug display (#595). Other stdout lines go to the log."""
    print(json.dumps({"stage": name}, ensure_ascii=False), flush=True)


def cloud_status(kind=None, reason=""):
    """Tell the app the last voice service failure (kind is a CloudError kind), or None after it reads again.
    The app shows it on the settings screen. reason is the service's error name and status; never the key."""
    print(json.dumps({"cloud": {"failed": kind, "reason": reason}}, ensure_ascii=False), flush=True)


def timing(event, **fields):
    if TIMING:
        print(json.dumps(dict(event=event, at=time.time(), **fields)), file=TIMING_OUTPUT, flush=True)


def speech_parts(text, finished):
    """Keep the words and remove Markdown decorations. Leave unfinished sentences buffered."""
    text = re.sub(r"^\s*\x60{3,}[^\n]*|^\s*~{3,}[^\n]*", "", text, flags=re.M)
    text = re.sub(r"!?\[([^\[\]\n]+)\]\([^\n)]*\)", r"\1", text)
    text = re.sub(r"^\s{0,3}(?:#{1,6}|[-*+]|>)\s+", "", text, flags=re.M)
    text = re.sub(r"(\*{1,3}|_{1,3})(?=\S)([^\n]+?)(?<=\S)\1", r"\2", text)
    text = re.sub(r"[\x00-\x08\x0b-\x1f\x60]", "", text)
    spans = re.split(r"(?<=[。！？!?])(?=[^。！？!?」』）])|(?<=[。！？!?][」』）])|\n", text)
    if not finished and spans and not spans[-1].rstrip().endswith(tuple("。！？!?")) and not text.endswith("\n"):
        spans.pop()
    for span in spans:
        span = span.strip()
        while len(span) > 88:
            cut = max(span.rfind(mark, 20, 88) for mark in "、，, ") + 1 or 88
            yield span[:cut].strip()
            span = span[cut:].strip()
        if any(char.isalnum() for char in span):
            yield span


@dataclass(frozen=True)
class Job:
    turn: int
    key: tuple[str, str]
    queued: float
    expiry: float | None = None


class WaveFormat(ctypes.Structure):
    _fields_ = [("format", ctypes.c_ushort), ("channels", ctypes.c_ushort),
                ("rate", ctypes.c_uint), ("bytes_per_sec", ctypes.c_uint),
                ("align", ctypes.c_ushort), ("bits", ctypes.c_ushort), ("extra", ctypes.c_ushort)]


class WaveHeader(ctypes.Structure):
    _fields_ = [("data", ctypes.c_void_p), ("size", ctypes.c_uint),
                ("recorded", ctypes.c_uint), ("user", ctypes.c_size_t),
                ("flags", ctypes.c_uint), ("loops", ctypes.c_uint),
                ("next", ctypes.c_void_p), ("reserved", ctypes.c_size_t)]


class WavePosition(ctypes.Structure):
    _fields_ = [("unit", ctypes.c_uint), ("offset", ctypes.c_uint), ("padding", ctypes.c_uint)]


class WindowsOutput:
    """Keep PCM in memory and cancel the actual Windows buffer on stop."""

    def __init__(self, data):
        self.driver = ctypes.windll.winmm
        with wav.open(io.BytesIO(data), "rb") as wave:
            channels, width, rate = wave.getnchannels(), wave.getsampwidth(), wave.getframerate()
            pcm = wave.readframes(wave.getnframes())
        self.align = channels * width
        self.handle = ctypes.c_void_p()
        self.buffer = ctypes.create_string_buffer(pcm)
        self.header = WaveHeader(ctypes.cast(self.buffer, ctypes.c_void_p), len(pcm))
        self.threshold = 0
        if TIMING and width == 2:
            self.threshold = next((i * 2 for i, sample in enumerate(array("h", pcm)) if abs(sample) >= 128), len(pcm))
        fmt = WaveFormat(1, channels, rate, rate * self.align, self.align, width * 8, 0)
        self.check(self.driver.waveOutOpen(ctypes.byref(self.handle), ctypes.c_uint(-1),
                                          ctypes.byref(fmt), ctypes.c_size_t(0), ctypes.c_size_t(0), 0))
        try:
            self.check(self.driver.waveOutPrepareHeader(self.handle, ctypes.byref(self.header), ctypes.sizeof(self.header)))
        except OSError:
            self.driver.waveOutClose(self.handle)
            raise

    @staticmethod
    def check(status):
        if status:
            raise OSError(f"Windows wave output error {status}")

    def start(self):
        self.check(self.driver.waveOutWrite(self.handle, ctypes.byref(self.header), ctypes.sizeof(self.header)))

    def stop(self):
        self.driver.waveOutReset(self.handle)

    def close(self):
        self.stop()
        self.driver.waveOutUnprepareHeader(self.handle, ctypes.byref(self.header), ctypes.sizeof(self.header))
        self.driver.waveOutClose(self.handle)

    def at_sound(self):
        position = WavePosition(4)  # TIME_BYTES
        if self.driver.waveOutGetPosition(self.handle, ctypes.byref(position), ctypes.sizeof(position)):
            return False
        size = position.offset if position.unit == 4 else position.offset * self.align if position.unit == 2 else 0
        return size > self.threshold


class Reader:
    def __init__(self, assets, reference):
        self.reference = reference
        self.presets = {
            entry["text"]: (assets / entry["file"]).read_bytes()
            for entry in json.loads((assets / "presets.json").read_text(encoding="utf-8"))
        }
        self.changed = Condition()
        self.jobs = deque()
        self.clips = deque()
        self.cache = OrderedDict()
        self.cache_bytes = 0
        self.turn = 0
        self.chat = False
        self.preload = False
        self.partial = ""
        self.chat_style = "neutral"  # whose answer is being read: "neutral" (NEMU.) or NELKA
        self.submitted = []
        self.base = 0  # submitted[:base] belongs to earlier answers of the same chat
        self.played = 0
        self.finishing = False
        self.output = None
        self.rendering = None
        self.cloud = None
        self.cloud_config = None  # the service settings last sent by the app
        self.cloud_paused_until = 0.0
        self.cloud_failed = None  # the (kind, reason) last told to the app, so that it is told once

    def reset(self, forget=False):
        self.turn += 1
        self.jobs.clear()
        self.clips.clear()
        self.chat = self.finishing = self.preload = False
        self.partial = ""
        self.submitted = []
        self.base = 0
        self.played = 0
        if forget:
            self.cache.clear()
            self.cache_bytes = 0
        if self.output:
            self.output.stop()

    def add(self, parts, style, expiry=None, direct=False):
        for text in parts:
            job = Job(self.turn, (text, style), time.monotonic(), expiry)
            busy = self.rendering and self.rendering.turn == self.turn
            data = self.get_clip(job.key) if direct and not self.jobs and not busy else None
            if data is not None:
                self.clips.append((job, *data))
            else:
                self.jobs.append(job)

    def handle(self, message):
        with self.changed:
            kind = message["type"]
            if kind == "bubble" and not self.chat:
                self.reset()
                text = message["text"].strip()
                style = message["style"]
                parts = [text] if text in self.presets else speech_parts(text, True)
                # A newer utterance supersedes the next bubble. The deadline also drops cold results.
                self.add(parts, style, time.monotonic() + 15, direct=True)
            elif kind == "warm":
                self.preload = self.preload or GPU
            elif kind == "chatStart":
                self.reset()
                self.chat = self.preload = True
            elif kind == "chatNext":
                # Another answer in the same chat waits for the previous one to finish playing.
                if not self.chat:
                    self.reset()
                self.chat_style = NELKA if message.get("nelka") else "neutral"
                self.chat = True
                # Irodori has no voice for Nelka, so her answers do not load it.
                self.preload = self.preload or self.chat_style != NELKA
                self.finishing = False
                self.partial = ""
                self.base = len(self.submitted)
            elif kind == "chatDelta" and self.chat and not self.finishing:
                self.partial += message["text"]
                if any(mark in message["text"] for mark in "。！？!?\n"):
                    self.update_chat(self.submitted[:self.base] + list(speech_parts(self.partial, False)))
            elif kind == "chatFinish" and self.chat and not self.finishing:
                parts = self.submitted[:self.base] + list(speech_parts(message["text"], True))
                if parts[:len(self.submitted)] != self.submitted:
                    # A CLI can revise its streamed answer. Keep only the matching spoken prefix.
                    heard = 0
                    for final, spoken in zip(parts, self.submitted[:self.played]):
                        if final != spoken:
                            break
                        heard += 1
                    self.reset()
                    self.chat = True
                    self.submitted = parts[:heard]
                    self.played = heard
                self.update_chat(parts)
                self.partial = ""
                self.finishing = True
                self.maybe_end()
            elif kind == "cloud":
                cloud_config = tuple(message.get(name, "") for name in ("service", "key", "voice", "nelka", "model", "instructions", "region"))
                same = self.cloud_config == cloud_config
                self.cloud_config = cloud_config
                # The app sends this at start, on save, and before every chat: a failure never lasts past the next chat
                self.cloud = make_cloud(message)
                self.cloud_paused_until = 0.0
                self.cloud_failed = None  # the app forgets the failure when the key or voice is saved again
                if not same:
                    # Clips made with the other voice would mix two voices.
                    self.cache.clear()
                    self.cache_bytes = 0
            elif kind in ("stop", "forget") or (kind == "chatStop" and self.chat):
                self.reset(forget=kind == "forget")
            self.changed.notify_all()

    def update_chat(self, parts):
        if parts[:len(self.submitted)] == self.submitted:
            self.add(parts[len(self.submitted):], self.chat_style, direct=True)
            self.submitted = parts

    def maybe_end(self):
        if self.finishing and self.played >= len(self.submitted) and not self.output:
            self.chat = self.finishing = False
            self.submitted = []
            self.base = self.played = 0

    def get_clip(self, key):
        # The recorded lines are NEMU.'s voice.
        if key[0] in self.presets and key[1] != NELKA:
            return self.presets[key[0]], "recorded"
        if key in self.cache:
            self.cache.move_to_end(key)
            return self.cache[key], "memory"
        return None

    def cloud_ready(self):
        return self.cloud is not None and time.monotonic() >= self.cloud_paused_until

    def render_cloud(self, key):
        """Read with the voice service. On failure, pause it and return None so that Irodori reads instead."""
        with self.changed:
            cloud = self.cloud if self.cloud_ready() else None
        if cloud is None or not cloud.voice_for(key[1]):
            return None
        started = time.monotonic()
        try:
            wave = cloud.render(*key)
        except CloudError as error:
            print(error, file=sys.stderr, flush=True)
            timing("cloud_failed", kind=error.kind)
            # Shown in the debug display, so that a fall back to Irodori has a visible reason.
            stage(f"{cloud.name} 失敗：{CLOUD_FAILURES[error.kind]}（{error.reason or error.kind}）")
            with self.changed:
                if self.cloud is cloud:
                    if error.kind == "key":
                        self.cloud = None
                    else:
                        self.cloud_paused_until = time.monotonic() + CLOUD_PAUSE[error.kind]
                tell = self.cloud_failed != (error.kind, error.reason)
                self.cloud_failed = (error.kind, error.reason)
            if tell:
                cloud_status(error.kind, error.reason)
            return None
        with self.changed:
            recovered, self.cloud_failed = self.cloud_failed is not None, None
        if recovered:
            cloud_status()
        if key[1] != NELKA and cloud.speeds_up:
            try:
                wave = faster(wave)
            except Exception as error:  # the voice at its own speed is better than none (an error here stopped every voice)
                print(f"faster error: {type(error).__name__}: {error}", file=sys.stderr, flush=True)
        timing("rendered", source="cloud", seconds=round(time.monotonic() - started, 3))
        return wave

    def remember(self, key, wave):
        if len(wave) > CACHE_BYTES:
            return
        while self.cache_bytes + len(wave) > CACHE_BYTES:
            self.cache_bytes -= len(self.cache.popitem(last=False)[1])
        self.cache[key] = wave
        self.cache_bytes += len(wave)

    def render_loop(self, root):
        engine = None
        while True:
            with self.changed:
                # While a clip plays, allow one more to be generated and buffered.
                available = self.changed.wait_for(
                    lambda: self.preload or (self.jobs and not self.clips), IDLE_SECONDS if engine else None
                )
                if not available:
                    engine.close()
                    engine = None
                    gc.collect()
                    timing("unloaded")
                    continue
                # With a voice service, load Irodori only when it is needed as the fallback.
                preload, self.preload = self.preload and not self.cloud_ready(), False
                job = self.jobs.popleft() if self.jobs and not self.clips else None
                self.rendering = job
                clip = self.get_clip(job.key) if job else None
            if job and not clip and job.turn == self.turn:
                cloud = self.cloud
                if self.output is None and cloud is not None and self.cloud_ready():  # while a clip plays, the next one is made ahead
                    stage(f"声を作っている（{cloud.name}）")
                try:
                    wave = self.render_cloud(job.key)
                except Exception as error:  # keep this thread alive: Irodori reads instead
                    print(f"voice service error: {type(error).__name__}: {error}", file=sys.stderr, flush=True)
                    wave = None
                clip = (wave, "cloud") if wave else None
            # Irodori has no voice for Nelka: without a voice service her line is skipped (counted as played).
            if preload or (job and not clip and job.key[1] != NELKA):
                try:
                    if not engine and job:
                        stage("声のモデルを読み込み中")
                    engine = engine or SynthesisProcess(root, self.reference)
                    if job and not clip:
                        if self.output is None:  # while a clip plays, the next one is made ahead
                            stage("声を作っている（Irodori）")
                    if job and not clip:
                        with self.changed:
                            if job.turn != self.turn:
                                self.rendering = None
                                continue
                        clip = engine.render(*job.key), "live"
                except Exception as error:
                    print(f"Irodori error: {type(error).__name__}", file=sys.stderr, flush=True)
                    if engine:
                        engine.close()
                        engine = None
            if job:
                with self.changed:
                    self.rendering = None
                    if job.turn != self.turn:
                        continue
                    if clip:
                        if clip[1] in ("live", "cloud"):
                            self.remember(job.key, clip[0])
                        self.clips.append((job, *clip))
                    else:
                        self.played += 1
                        self.maybe_end()
                    self.changed.notify_all()

    def play_loop(self):
        while True:
            with self.changed:
                self.changed.wait_for(lambda: self.clips)
                job, wave, source = self.clips.popleft()
                self.changed.notify_all()
                if job.turn != self.turn:
                    continue
                if job.expiry and time.monotonic() > job.expiry:
                    timing("expired", source=source)
                    continue
            output = None
            try:
                output = WindowsOutput(wave)
                with self.changed:
                    if job.turn != self.turn:
                        continue
                    output.start()
                    stage("読み上げ中")
                    self.output = output
                    self.played += 1
                    timing("play_start", source=source, queued=round(time.monotonic() - job.queued, 3), size=len(wave))
                    audible = False
                    while job.turn == self.turn and not (output.header.flags & 1):  # WHDR_DONE
                        if TIMING and not audible and output.at_sound():
                            audible = True
                            timing("audible", source=source)
                        self.changed.wait(0.01 if TIMING else 0.04)
            except (OSError, ValueError) as error:
                print(error, file=sys.stderr, flush=True)
                with self.changed:
                    if job.turn == self.turn and self.output is None:
                        self.played += 1
            finally:
                timing("play_end", source=source)
                with self.changed:
                    self.output = None
                    if output:
                        output.close()
                    self.maybe_end()
                    if not self.clips and not self.jobs and not self.rendering:
                        stage("終わり")
                    self.changed.notify_all()


class Engine:
    def __init__(self, root, reference):
        started = time.monotonic()
        timing("loading")
        sys.path.insert(0, str(root / "src"))
        import torch
        import soundfile
        from irodori_tts.inference_runtime import InferenceRuntime, RuntimeKey, SamplingRequest, download_hf_checkpoint
        self.sf, self.torch, self.request = soundfile, torch, SamplingRequest
        codec_ref = root / "hf-cache/hub/models--Aratako--Semantic-DACVAE-Japanese-32dim/refs/main"
        try:
            compatible = codec_ref.read_text(encoding="ascii").strip() == "47376ee24834d7a05a48ebabfe3cde29b3c5e214"
        except OSError:
            compatible = False
        self.reference = {"ref_latent": str(reference)} if compatible else {
            "ref_wav": str(reference.with_name("sample.wav"))
        }
        torch.set_num_threads(THREADS)
        device = os.environ.get("NEMU_VOICE_DEVICE") or ("cuda" if torch.cuda.is_available() else "cpu")
        precision = "bf16" if device.startswith("cuda") else "fp32"
        codec = "cpu" if device.startswith("cuda") and torch.cuda.get_device_properties(device).total_memory < SMALL_VRAM else device
        fast = (root / "hf-cache/hub/models--Aratako--Irodori-TTS-v5-Small-MF").is_dir()
        self.steps = STEPS["fast" if fast else "cuda" if device.startswith("cuda") else "cpu"]
        self.runtime = InferenceRuntime.from_key(RuntimeKey(
            checkpoint=download_hf_checkpoint(FAST_MODEL if fast else MODEL), model_device=device, model_precision=precision,
            codec_device=codec,
        ))
        timing("loaded", device=device, seconds=round(time.monotonic() - started, 3))

    def render(self, text, style):
        tag, caption = STYLES[style]
        started = time.monotonic()
        result = self.runtime.synthesize(self.request(
            text=f"[{tag}]{text}", style_caption=caption, **self.reference,
            num_steps=self.steps, cfg_guidance_mode="alternating",
        ), log_fn=self.trace)
        wave = io.BytesIO()
        samples = result.audio.detach().to("cpu", self.torch.float32).mean(dim=0).numpy()
        self.sf.write(wave, samples, result.sample_rate, format="WAV", subtype="PCM_16")
        timing("rendered", seconds=round(time.monotonic() - started, 3), duration=len(samples) / result.sample_rate)
        return wave.getvalue()

    @staticmethod
    def trace(line):
        if match := re.search(r"\[runtime\] (prepare_reference|sample_rf|decode_latent[^:]*): ([\d.]+) ms", line):
            timing("stage", name=match[1], ms=float(match[2]))


class SynthesisProcess:
    """Initialize the native model libraries in a process without playback or pipe threads."""

    def __init__(self, root, reference):
        self.child = subprocess.Popen(
            [sys.executable, "-I", "-X", "utf8", "-B", "-u", __file__, "--synth", str(root), str(reference)],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, encoding="utf-8",
            creationflags=subprocess.CREATE_NO_WINDOW,
        )

    def render(self, text, style):
        self.child.stdin.write(json.dumps({"text": text, "style": style}, ensure_ascii=False) + "\n")
        self.child.stdin.flush()
        for line in self.child.stdout:
            response = json.loads(line)
            if "wav" in response:
                return base64.b64decode(response["wav"])
            if "error" in response:
                raise RuntimeError(response["error"])
            print(line, end="", flush=True)
        raise RuntimeError("Irodori process stopped")

    def close(self):
        self.child.stdin.close()
        self.child.stdout.close()
        try:
            self.child.wait(timeout=3)
        except subprocess.TimeoutExpired:
            self.child.kill()
            self.child.wait()


def synth_main():
    # Use stdout only for the protocol. Model dependencies also write diagnostics.
    protocol = sys.stdout
    with redirect_stdout(sys.stderr):
        root, reference = map(Path, sys.argv[2:4])
        # Load before handling requests, to overlap with the AI preparing its answer.
        engine = Engine(root, reference)
        for line in sys.stdin:
            request = json.loads(line)
            try:
                wave = engine.render(request["text"], request["style"])
                response = {"wav": base64.b64encode(wave).decode("ascii")}
            except Exception as error:
                response = {"error": type(error).__name__}
            print(json.dumps(response), file=protocol, flush=True)


def main():
    global GPU, IDLE_SECONDS
    GPU = roomy_gpu()
    if GPU:
        IDLE_SECONDS = 900
    root, assets = map(Path, sys.argv[1:3])
    reader = Reader(assets, assets / "reference.pt")

    def listen():
        try:
            for line in sys.stdin:
                reader.handle(json.loads(line))
        finally:
            reader.handle({"type": "forget"})
            # App exit must also stop inference that is already inside PyTorch.
            os._exit(0)

    Thread(target=reader.play_loop, daemon=True).start()
    timing("ready")
    Thread(target=listen, daemon=True).start()
    reader.render_loop(root)


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "--synth":
        synth_main()
    else:
        main()
