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


class AckTests(unittest.TestCase):
    setUp = SpeechTests.setUp
    send = SpeechTests.send

    def test_ack_plays_first_and_does_not_count_as_read(self):
        self.send("chatStart")
        self.send("ack", text="いたっ！")
        self.assertEqual(self.reader.clips[0][1:], (b"sample", "recorded"))
        self.assertFalse(self.reader.clips[0][0].counted)
        self.send("chatFinish", text="開けたよ。")
        self.assertEqual([job.key[0] for job in self.reader.jobs], ["開けたよ。"])

    def test_ack_needs_a_chat_and_a_recording(self):
        self.send("ack", text="いたっ！")
        self.assertFalse(self.reader.clips)
        self.send("chatStart")
        self.send("ack", text="うーん")
        self.assertFalse(self.reader.clips)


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
        self.assertEqual((body["model_id"], body["text"]), ("eleven_v4_turbo", "[sleepy] [眠たそうな声] [疲れた様子で] ここだよ。"))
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
            "[sleepy] [眠たそうな声] [疲れた様子で] ん…[sleepy] おはよう。[sleepy] まだちょっと、[sleepy] 眠いかも",
        )


class NemuSometimesTests(unittest.TestCase):
    def test_sometimes_a_later_clause_gets_the_extra_tag(self):
        self.assertEqual(
            voice.nemu_tagged("おはよう。まだ眠い", chance=lambda: 0.0),
            "[sleepy] [眠たそうな声] [疲れた様子で] おはよう。[sleepy] [眠そうな様子で] まだ眠い",
        )


class ClauseTests(unittest.TestCase):
    def test_wave_dash_and_quoted_marks_stay_in_the_clause(self):
        self.assertEqual(
            voice.nemu_tagged("ネムで〜す！頭に「！」が出るよ。", chance=lambda: 1.0),
            "[sleepy] [眠たそうな声] [疲れた様子で] ネムで〜す！[sleepy] 頭に「！」が出るよ。",
        )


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


class MuffleTests(unittest.TestCase):
    def tone(self, hz, seconds=1.0):
        import math
        out = io.BytesIO()
        with voice.wav.open(out, "wb") as clip:
            clip.setnchannels(1)
            clip.setsampwidth(2)
            clip.setframerate(24000)
            clip.writeframes(voice.array("h", (int(8000 * math.sin(2 * math.pi * hz * i / 24000)) for i in range(int(24000 * seconds)))).tobytes())
        return out.getvalue()

    def test_muffle_raises_pitch_and_cuts_highs(self):
        try:
            import numpy as np
            import librosa  # noqa: F401
        except ImportError:
            self.skipTest("librosa is not installed")

        def spectrum(data):
            with voice.wav.open(io.BytesIO(data)) as clip:
                self.assertEqual((clip.getframerate(), clip.getnchannels()), (24000, 1))
                sound = np.frombuffer(clip.readframes(clip.getnframes()), dtype="<i2").astype(float)
            return np.abs(np.fft.rfft(sound)), len(sound), np.abs(sound).max()

        low, frames, _ = spectrum(voice.muffle(self.tone(300)))
        self.assertEqual(frames, 24000)  # same length: same speed
        self.assertAlmostEqual(low.argmax() / 1.0, 300 * 2 ** (voice.MUFFLE_STEPS / 12), delta=6)
        # A low and a high tone together: the high one gets much weaker than the low one.
        low_tone, high_tone = self.tone(300), self.tone(6000)
        with voice.wav.open(io.BytesIO(low_tone)) as a, voice.wav.open(io.BytesIO(high_tone)) as b:
            both = (np.frombuffer(a.readframes(24000), "<i2").astype(int) // 2 + np.frombuffer(b.readframes(24000), "<i2") // 2)
        mixed = io.BytesIO()
        with voice.wav.open(mixed, "wb") as clip:
            clip.setnchannels(1)
            clip.setsampwidth(2)
            clip.setframerate(24000)
            clip.writeframes(both.astype("<i2").tobytes())
        after, _, _ = spectrum(voice.muffle(mixed.getvalue()))
        high = after[int(6000 * 2 ** (voice.MUFFLE_STEPS / 12)) - 50:int(6000 * 2 ** (voice.MUFFLE_STEPS / 12)) + 50].max()
        self.assertLess(high, after.max() * 0.8)
        _, _, peak = spectrum(voice.muffle(self.tone(300)))
        self.assertAlmostEqual(peak, 8000, delta=200)
        self.assertEqual(voice.muffle(b"not a wave" * 0 + self.tone(300, 0.01)), self.tone(300, 0.01))

    def test_breaths_between_words_are_turned_down(self):
        try:
            import numpy as np
        except ImportError:
            self.skipTest("numpy is not installed")
        t = np.arange(24000) / 24000
        voice_part = np.sin(2 * np.pi * 200 * t) * (t < 0.5)
        breath = np.random.default_rng(0).normal(0, 0.02, 24000) * (t >= 0.5)
        out = voice.quiet_breaths(np, voice_part + breath, 24000)
        self.assertLess(np.abs(out[15000:]).mean(), np.abs(breath[15000:]).mean() * 0.2)
        self.assertAlmostEqual(np.abs(out[2000:10000]).max(), 1.0, delta=0.05)


if __name__ == "__main__":
    unittest.main()
