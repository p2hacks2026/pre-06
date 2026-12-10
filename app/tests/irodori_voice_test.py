"""Run with Python 3.12. Unit tests do not load the model or play sound."""
import importlib.util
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


if __name__ == "__main__":
    unittest.main()
