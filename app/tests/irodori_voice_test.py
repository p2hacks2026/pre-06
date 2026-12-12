"""Run with Python 3.12. Unit tests do not load the model or play sound."""
from contextlib import redirect_stderr, redirect_stdout
import importlib.util
import io
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest


spec = importlib.util.spec_from_file_location(
    "irodori_voice", Path(__file__).resolve().parents[1] / "src-tauri/voice/irodori_voice.py",
)
voice = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = voice
spec.loader.exec_module(voice)


class SpeechTests(unittest.TestCase):
    def setUp(self):
        assets = TemporaryDirectory()
        self.addCleanup(assets.cleanup)
        root = Path(assets.name)
        (root / "presets.json").write_text(
            '[{"text":"いたっ！","style":"happy","file":"hit.wav"}]', encoding="utf-8",
        )
        (root / "hit.wav").write_bytes(b"sample")
        self.reader = voice.Reader(root, root / "reference.pt")

    def send(self, kind, **fields):
        self.reader.handle({"type": kind, **fields})

    def test_exact_text_and_style(self):
        self.send("bubble", text="いたっ！", style="happy")
        self.assertEqual(self.reader.clips[0][1:], (b"sample", "recorded"))
        self.send("bubble", text="いたっ！", style="neutral")
        self.assertEqual(self.reader.clips[0][1:], (b"sample", "recorded"))
        self.send("bubble", text="いたい！", style="happy")
        self.assertFalse(self.reader.clips)
        self.assertEqual(self.reader.jobs[0].key, ("いたい！", "happy"))

    def test_chat_stream_and_completion_share_a_queue(self):
        self.send("chatStart")
        self.send("chatDelta", text="ドアを")
        self.assertFalse(self.reader.jobs)
        self.send("chatDelta", text="開けたよ。")
        self.assertEqual(len(self.reader.jobs), 1)
        self.send("chatDelta", text="風が気持ちよかった。")
        self.send("chatFinish", text="ドアを開けたよ。風が気持ちよかった。明日も晴れるといいな")
        self.assertEqual(
            [job.key[0] for job in self.reader.jobs],
            ["ドアを開けたよ。", "風が気持ちよかった。", "明日も晴れるといいな"],
        )

    def test_warm_loads_only_with_a_gpu(self):
        for gpu in (False, True):
            voice.GPU = gpu
            self.send("warm")
            self.assertEqual(self.reader.preload, gpu)

    def test_next_answer_waits_for_the_previous_one(self):
        self.send("chatStart")
        self.send("chatNext")
        self.send("chatFinish", text="開けたよ。")
        turn = self.reader.turn
        self.send("chatNext")
        self.send("chatDelta", text="涼しいね。")
        self.send("chatFinish", text="涼しいね。")
        self.assertEqual(self.reader.turn, turn)
        self.assertEqual([job.key[0] for job in self.reader.jobs], ["開けたよ。", "涼しいね。"])

    def test_stop_drops_pending_and_late_completion(self):
        self.send("chatStart")
        self.send("chatDelta", text="ドアを開けたよ。")
        old_turn = self.reader.jobs[0].turn
        self.send("chatStop")
        self.send("chatFinish", text="ドアを開けたよ。")
        self.assertGreater(self.reader.turn, old_turn)
        self.assertFalse(self.reader.jobs)
        self.assertFalse(self.reader.clips)

    def test_cache_uses_style_and_forget_clears_it(self):
        self.reader.remember(("ここだよ。", "neutral"), b"cache")
        self.send("chatStart")
        self.send("chatFinish", text="ここだよ。")
        self.assertEqual(self.reader.clips[0][1:], (b"cache", "memory"))
        self.send("forget")
        self.assertFalse(self.reader.clips)
        self.assertEqual(self.reader.cache_bytes, 0)
        self.assertFalse(self.reader.cache)
        self.assertEqual(self.reader.get_clip(("いたっ！", "happy")), (b"sample", "recorded"))


class FakeResponse:
    def __init__(self, body):
        self.body = body

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False

    def read(self):
        return self.body


def fail(code, detail=""):
    def opener(request, timeout):
        raise voice.urllib.error.HTTPError(request.full_url, code, "error", {}, io.BytesIO(detail.encode()))
    return opener


class CloudTests(unittest.TestCase):
    setUp = SpeechTests.setUp
    send = SpeechTests.send

    def test_resent_cloud_turns_it_back_on_and_keeps_the_cache(self):
        self.send("cloud", key="secret", voice="voice1", nelka="")
        self.reader.remember(("ここだよ。", "neutral"), b"cache")
        self.reader.cloud = None  # stopped after a failure
        self.send("cloud", key="secret", voice="voice1", nelka="")
        self.assertIsNotNone(self.reader.cloud)
        self.send("cloud", key="secret", voice="voice1", nelka="")
        self.assertIn(("ここだよ。", "neutral"), self.reader.cache)
        self.send("cloud", key="secret", voice="voice2", nelka="")
        self.assertNotIn(("ここだよ。", "neutral"), self.reader.cache)

    def test_cloud_reads_pcm_as_wave_and_never_logs_the_key(self):
        sent = []

        def opener(request, timeout):
            sent.append(request)
            return FakeResponse(b"\x01\x00" * 240)

        self.reader.cloud = voice.Cloud("secret", "voice1", opener)
        wave = self.reader.render_cloud(("ここだよ。", "sleepy"))
        with voice.wav.open(io.BytesIO(wave)) as clip:
            self.assertEqual((clip.getframerate(), clip.getnframes()), (24000, 240))
        self.assertIn("/voice1?output_format=pcm_24000", sent[0].full_url)
        body = json.loads(sent[0].data)
        self.assertEqual((body["model_id"], body["text"]), ("eleven_v4_turbo", "[sleepy] [眠たそうな声] ここだよ。"))
        self.assertNotIn("speed", body["voice_settings"])
        self.assertEqual(sent[0].get_header("Xi-api-key"), "secret")

    def test_failures_fall_back_to_irodori(self):
        cases = [
            (fail(401, '{"detail":{"status":"invalid_api_key"}}'), None),
            (fail(400, '{"detail":{"status":"invalid_request"}}'), None),
            (fail(401, '{"detail":{"status":"quota_exceeded"}}'), "credits"),
            (fail(429, '{"detail":{"status":"too_many_concurrent_requests"}}'), "busy"),
            (fail(500), "busy"),
        ]
        for opener, pause in cases:
            cloud = voice.Cloud("secret", "voice1", opener)
            self.reader.cloud, self.reader.cloud_paused_until = cloud, 0.0
            with redirect_stderr(io.StringIO()) as log:
                self.assertIsNone(self.reader.render_cloud(("ここだよ。", "neutral")))
            self.assertNotIn("secret", log.getvalue())
            if pause is None:
                self.assertIsNone(self.reader.cloud)
            else:
                self.assertIs(self.reader.cloud, cloud)
                self.assertFalse(self.reader.cloud_ready())

    def test_failure_reason_is_shown_without_the_key(self):
        self.reader.cloud = voice.Cloud("secret", "voice1", fail(401, '{"detail":{"status":"missing_permissions","message":"secret"}}'))
        shown = io.StringIO()
        with redirect_stderr(io.StringIO()) as log, redirect_stdout(shown):
            self.assertIsNone(self.reader.render_cloud(("ここだよ。", "neutral")))
        self.assertIn("missing_permissions", shown.getvalue())
        self.assertIn("401", log.getvalue())
        self.assertNotIn("secret", shown.getvalue() + log.getvalue())

    def test_failure_is_told_to_the_app_once_and_cleared_after_success(self):
        def lines(text):
            return [json.loads(line)["cloud"] for line in text.splitlines() if '"cloud"' in line]

        shown = io.StringIO()
        with redirect_stderr(io.StringIO()), redirect_stdout(shown):
            for _ in range(2):
                self.reader.cloud = voice.Cloud("secret", "voice1", fail(401, '{"detail":{"status":"invalid_api_key"}}'))
                self.assertIsNone(self.reader.render_cloud(("ここだよ。", "neutral")))
        self.assertEqual(lines(shown.getvalue()), [{"failed": "key", "reason": "401 invalid_api_key"}])
        self.assertNotIn("secret", shown.getvalue())

        shown = io.StringIO()
        with redirect_stdout(shown):
            self.reader.cloud = voice.Cloud("secret", "voice1", lambda request, timeout: FakeResponse(b"\x01\x00" * 240))
            self.assertIsNotNone(self.reader.render_cloud(("ここだよ。", "neutral")))
            self.assertIsNotNone(self.reader.render_cloud(("またね。", "neutral")))
        self.assertEqual(lines(shown.getvalue()), [{"failed": None, "reason": ""}])

    def test_network_error_pauses_the_cloud(self):
        def opener(request, timeout):
            raise voice.urllib.error.URLError("offline")

        self.reader.cloud = voice.Cloud("secret", "voice1", opener)
        with redirect_stderr(io.StringIO()):
            self.assertIsNone(self.reader.render_cloud(("ここだよ。", "neutral")))
        self.assertFalse(self.reader.cloud_ready())

    def test_cloud_message_sets_the_voice_and_clears_the_cache(self):
        self.reader.remember(("ここだよ。", "neutral"), b"cache")
        self.send("cloud", key="secret", voice="voice1")
        self.assertTrue(self.reader.cloud_ready())
        self.assertFalse(self.reader.cache)
        self.send("cloud", key="", voice="")
        self.assertIsNone(self.reader.cloud)


class NemuTagTests(unittest.TestCase):
    def test_sleepy_before_every_clause(self):
        self.assertEqual(
            voice.nemu_tagged("ん…おはよう。まだちょっと、眠いかも", chance=lambda: 1.0),
            "[sleepy] [眠たそうな声] ん…[sleepy] おはよう。[sleepy] まだちょっと、[sleepy] 眠いかも",
        )


class NemuSometimesTests(unittest.TestCase):
    def test_sometimes_a_later_clause_gets_the_extra_tag(self):
        self.assertEqual(
            voice.nemu_tagged("おはよう。まだ眠い", chance=lambda: 0.0),
            "[sleepy] [眠たそうな声] おはよう。[sleepy] [眠そうな様子で] まだ眠い",
        )


class ClauseTests(unittest.TestCase):
    def test_wave_dash_and_quoted_marks_stay_in_the_clause(self):
        self.assertEqual(
            voice.nemu_tagged("ネムで〜す！頭に「！」が出るよ。", chance=lambda: 1.0),
            "[sleepy] [眠たそうな声] ネムで〜す！[sleepy] 頭に「！」が出るよ。",
        )


class FasterTests(unittest.TestCase):
    def test_faster_keeps_the_pitch(self):
        try:
            import numpy as np
        except ImportError:
            self.skipTest("numpy is not installed")
        rate = 24000
        tone = np.sin(2 * np.pi * 300 * np.arange(rate * 2) / rate) * 0.5
        out = voice.stretch(np, tone, rate, 1.15)
        self.assertAlmostEqual(len(tone) / len(out), 1.15, delta=0.02)
        spectrum = np.abs(np.fft.rfft(out[2000:-2000]))
        self.assertAlmostEqual(spectrum.argmax() * rate / (len(out) - 4000), 300, delta=5)


class NelkaTests(unittest.TestCase):
    setUp = SpeechTests.setUp
    send = SpeechTests.send

    def test_nelka_answer_uses_her_style_and_does_not_load_irodori(self):
        self.send("chatNext", nelka=True)
        self.assertFalse(self.reader.preload)
        self.send("chatFinish", text="いたっ！")
        # NEMU.'s recording is not used for Nelka's line.
        self.assertEqual([job.key for job in self.reader.jobs], [("いたっ！", "nelka")])
        self.send("chatNext")
        self.assertTrue(self.reader.preload)
        self.send("chatFinish", text="ここだよ。")
        self.assertEqual(self.reader.jobs[-1].key, ("ここだよ。", "neutral"))

    def test_nelka_reads_with_her_own_voice_only(self):
        sent = []

        def opener(request, timeout):
            sent.append(request)
            return FakeResponse(b"\x01\x00" * 240)

        self.send("cloud", key="secret", voice="voice1", nelka="voice2")
        self.reader.cloud.opener = opener
        self.assertIsNotNone(self.reader.render_cloud(("ここだよ。", "nelka")))
        self.assertIn("/voice2?", sent[0].full_url)
        self.assertEqual(json.loads(sent[0].data)["text"], "[calm] ここだよ。")
        self.send("cloud", key="secret", voice="voice1")
        self.reader.cloud.opener = opener
        self.assertIsNone(self.reader.render_cloud(("ここだよ。", "nelka")))
        self.assertEqual(len(sent), 1)
        self.assertTrue(self.reader.cloud_ready())


def wave_bytes(frames=240, rate=24000):
    out = io.BytesIO()
    with voice.wav.open(out, "wb") as clip:
        clip.setnchannels(1)
        clip.setsampwidth(2)
        clip.setframerate(rate)
        clip.writeframes(b"\x01\x00" * frames)
    return out.getvalue()


class OtherServiceTests(unittest.TestCase):
    """OpenAI, Google and Azure: chosen by the "cloud" message, and Irodori reads when they fail."""
    setUp = SpeechTests.setUp
    send = SpeechTests.send

    def answer(self, body):
        sent = []

        def opener(request, timeout):
            sent.append(request)
            return FakeResponse(body)

        self.reader.cloud.opener = opener
        return sent

    def test_openai_reads_pcm_with_the_model_and_instructions(self):
        self.send("cloud", service="openai", key="secret", voice="marin", model="gpt-4o-mini-tts", instructions="眠そうに")
        self.assertEqual(self.reader.cloud.name, "OpenAI")
        sent = self.answer(b"\x01\x00" * 240)
        wave = self.reader.render_cloud(("ここだよ。", "sleepy"))
        with voice.wav.open(io.BytesIO(wave)) as clip:
            self.assertEqual((clip.getframerate(), clip.getnframes()), (24000, 240))
        body = json.loads(sent[0].data)
        self.assertEqual((body["model"], body["voice"], body["input"], body["response_format"], body["instructions"]),
                         ("gpt-4o-mini-tts", "marin", "ここだよ。", "pcm", "眠そうに"))
        self.assertEqual(sent[0].get_header("Authorization"), "Bearer secret")

    def test_google_sends_the_key_in_a_header_and_reads_the_wave(self):
        self.send("cloud", service="google", key="secret", voice="ja-JP-Neural2-B")
        sent = self.answer(json.dumps({"audioContent": voice.base64.b64encode(wave_bytes()).decode()}).encode())
        self.assertEqual(self.reader.render_cloud(("ここだよ。", "neutral")), wave_bytes())
        self.assertNotIn("secret", sent[0].full_url)
        self.assertEqual(sent[0].get_header("X-goog-api-key"), "secret")
        body = json.loads(sent[0].data)
        self.assertEqual(body["voice"], {"languageCode": "ja-JP", "name": "ja-JP-Neural2-B"})

    def test_azure_uses_the_region_and_escapes_the_text(self):
        self.send("cloud", service="azure", key="secret", voice="ja-JP-NanamiNeural", region="japaneast")
        sent = self.answer(wave_bytes())
        self.assertEqual(self.reader.render_cloud(("<b>&", "neutral")), wave_bytes())
        self.assertEqual(sent[0].full_url, "https://japaneast.tts.speech.microsoft.com/cognitiveservices/v1")
        self.assertIn(b"&lt;b&gt;&amp;", sent[0].data)
        self.assertEqual(sent[0].get_header("Ocp-apim-subscription-key"), "secret")
        # without a region Azure cannot be reached, so Irodori reads
        self.send("cloud", service="azure", key="secret", voice="ja-JP-NanamiNeural")
        self.assertIsNone(self.reader.cloud)

    def test_other_services_are_not_sped_up(self):
        self.send("cloud", service="azure", key="secret", voice="ja-JP-NanamiNeural", region="japaneast")
        self.answer(wave_bytes(2400))
        self.assertEqual(self.reader.render_cloud(("ここだよ。", "neutral")), wave_bytes(2400))

    def test_every_service_falls_back_to_irodori_and_tells_the_app(self):
        cases = {
            "openai": [(401, '{"error":{"code":"invalid_api_key"}}', "key", "401 invalid_api_key"),
                       (429, '{"error":{"code":"insufficient_quota"}}', "credits", "429 insufficient_quota"),
                       (429, '{"error":{"code":"rate_limit_exceeded"}}', "busy", "429 rate_limit_exceeded")],
            "google": [(403, '{"error":{"status":"PERMISSION_DENIED"}}', "key", "403 PERMISSION_DENIED"),
                       (429, '{"error":{"status":"RESOURCE_EXHAUSTED"}}', "busy", "429 RESOURCE_EXHAUSTED")],
            "azure": [(401, "", "key", "401"), (429, "", "busy", "429"), (503, "", "busy", "503")],
        }
        for service, failures in cases.items():
            for code, detail, kind, reason in failures:
                with self.subTest(service=service, code=code, kind=kind):
                    self.send("cloud", service=service, key="secret", voice="ja-JP-A", region="japaneast")
                    self.reader.cloud.opener = fail(code, detail)
                    shown = io.StringIO()
                    with redirect_stderr(io.StringIO()) as log, redirect_stdout(shown):
                        self.assertIsNone(self.reader.render_cloud(("ここだよ。", "neutral")))
                    told = [json.loads(line) for line in shown.getvalue().splitlines()]
                    self.assertIn({"cloud": {"failed": kind, "reason": reason}}, told)
                    self.assertTrue(any(line.get("stage", "").startswith(self.reader_name(service)) for line in told))
                    self.assertNotIn("secret", shown.getvalue() + log.getvalue())
                    # a wrong key stops the service; the others pause it. Either way Irodori reads now.
                    self.assertFalse(self.reader.cloud_ready())

    @staticmethod
    def reader_name(service):
        return voice.CLOUDS[service].name + " 失敗"

    def test_network_error_and_unknown_service(self):
        self.send("cloud", service="openai", key="secret", voice="marin")

        def offline(request, timeout):
            raise voice.urllib.error.URLError("offline")

        self.reader.cloud.opener = offline
        with redirect_stderr(io.StringIO()), redirect_stdout(io.StringIO()):
            self.assertIsNone(self.reader.render_cloud(("ここだよ。", "neutral")))
        self.assertFalse(self.reader.cloud_ready())
        self.send("cloud", service="nothing", key="secret", voice="marin")
        self.assertIsNone(self.reader.cloud)

    def test_nelka_needs_her_own_voice_on_other_services(self):
        self.send("cloud", service="openai", key="secret", voice="marin")
        sent = self.answer(b"\x01\x00" * 240)
        self.assertIsNone(self.reader.render_cloud(("ここだよ。", "nelka")))
        self.send("cloud", service="openai", key="secret", voice="marin", nelka="cedar")
        sent = self.answer(b"\x01\x00" * 240)
        self.assertIsNotNone(self.reader.render_cloud(("ここだよ。", "nelka")))
        self.assertEqual(json.loads(sent[0].data)["voice"], "cedar")


if __name__ == "__main__":
    unittest.main()
