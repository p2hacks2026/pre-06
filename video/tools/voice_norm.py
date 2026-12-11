"""声の大きさをそろえる：元の mp3（ElevenLabs）を -14 LUFS・ピーク -1.5 dBTP にして public/voice/ に書く。
使い方：python tools/voice_norm.py <元の mp3 のフォルダ>
"""
import json, pathlib, subprocess, sys

src = pathlib.Path(sys.argv[1])
out = pathlib.Path(__file__).resolve().parent.parent / "public" / "voice"
TARGET = "I=-14:TP=-1.5:LRA=11"
PRE = "highpass=f=80,acompressor=threshold=-24dB:ratio=3:attack=5:release=80:makeup=2"  # 山を押さえてから上げる
for f in sorted(src.glob("*.mp3")):
    r = subprocess.run(["ffmpeg", "-hide_banner", "-i", str(f), "-af", f"{PRE},loudnorm={TARGET}:print_format=json", "-f", "null", "-"],
                       capture_output=True, text=True)
    m = json.loads(r.stderr[r.stderr.rindex("{"):])
    af = (f"{PRE},loudnorm={TARGET}:measured_I={m['input_i']}:measured_TP={m['input_tp']}:measured_LRA={m['input_lra']}"
          f":measured_thresh={m['input_thresh']}:offset={m['target_offset']}:linear=true")
    subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", str(f), "-af", af, "-ar", "44100", "-b:a", "192k",
                    str(out / f.name)], check=True)
    print(f.name, m["input_i"], "->", -14)
