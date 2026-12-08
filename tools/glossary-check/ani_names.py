"""PR・Issue の本文やタイトル、変えた Markdown のファイルで足した行が、用語辞書（docs/glossary.md）に従っているかを確かめる。

見ること：
1. ani_ の名前が「定義済み」にあるか。日本語は言葉の切れ目が分からないので、「ani_」が出てくるたびに、そこから「定義済み」の
   どれかの名前が始まっているかを見る。どれも始まっていなければ、続く文字（句読点・空白・かっこなどの手前まで、最大 12 文字）を出す。
   「定義済み」の名前のすぐあとに、同じ種類の文字（カタカナのあとにカタカナ、漢字のあとに漢字）が続くときは、
   別の名前（「ani_ジャンプ台」など）とみなして出す。
   「ani_」のあとがすぐ空白・句読点・「〜」のときと、ファイル名やコードの名前の一部（前に英数字や「/」が付くもの）は名前として扱わない。
   ` で囲んだもの（ファイル名や、名前そのものの話）も見ない。
2. 「使わない」の表記を使っていないか。「」や ` で囲んだもの（その言葉そのものの話）と、> で始まる引用の行は見ない。
   1文字の表記（「窓」など）は、前後に漢字が付いた別の言葉（「窓口」など）を見ない。

用語辞書そのものは見ない（「未定義」に足すため）。

使い方: python3 ani_names.py <docs/glossary.md> <調べるテキスト>...
"""
import re
import sys

from check import parse

STOP = r"\s、。，．,.・:：;；!！?？（）()「」『』\[\]【】|`*'\"<>/→〜~＋+＝="
TAIL = re.compile(r"(?<![A-Za-z0-9_/.\-])ani_([^" + STOP + r"]{1,12})")
KATA = re.compile(r"[ァ-ヺー]")
KANJI = re.compile(r"[一-龯々]")


def defined(glossary_text):
    sections, _ = parse(glossary_text)
    return set(sections.get("定義済み", {}))


def banned(glossary_text):
    sections, _ = parse(glossary_text)
    return {t: cells[1] if len(cells) > 1 else "" for t, (_, cells) in sections.get("使わない", {}).items()}


def same_kind(a, b):
    return bool((KATA.match(a) and KATA.match(b)) or (KANJI.match(a) and KANJI.match(b)))


def unknown(text, known):
    text = re.sub(r"`[^`\n]*`", "", text)
    names = sorted((k for k in known if k.startswith("ani_") and k != "ani_"), key=len, reverse=True)
    bad = set()
    for m in TAIL.finditer(text):
        hit = next((n for n in names if text.startswith(n, m.start())), None)
        if hit is None:
            bad.add("ani_" + m.group(1))
            continue
        end = m.start() + len(hit)
        if end < len(text) and same_kind(hit[-1], text[end]):
            bad.add("ani_" + m.group(1))
    return sorted(bad)


def banned_used(text, words):
    found = set()
    for line in text.splitlines():
        body = re.sub(r"^\+", "", line)
        if body.lstrip().startswith(">"):
            continue
        body = re.sub(r"`[^`]*`", "", body)
        for w in words:
            for m in re.finditer(re.escape(w), body):
                s, e = m.start(), m.end()
                if s > 0 and e < len(body) and body[s - 1] == "「" and body[e] == "」":
                    continue
                if len(w) == 1 and ((s > 0 and KANJI.match(body[s - 1])) or (e < len(body) and KANJI.match(body[e]))):
                    continue
                found.add(w)
    return sorted(found)


def problems(text, glossary_text):
    """見つけたずれを、人が読める文のリストで返す。"""
    known = defined(glossary_text)
    words = banned(glossary_text)
    out = []
    for name in unknown(text, known):
        out.append(f"「{name}」が用語辞書の「定義済み」にない。組み合わせなら ani_ の名前を並べて書き、名前のない動きはコードでの名前（`hop` など）で書く。新しい名前が要るなら「未定義」に足して人に聞く")
    for w in banned_used(text, words):
        out.append(f"「{w}」は用語辞書の「使わない」にある。「{words[w]}」と書く")
    return out


def main():
    glossary = open(sys.argv[1], encoding="utf-8").read()
    errors = []
    for path in sys.argv[2:]:
        try:
            text = open(path, encoding="utf-8").read()
        except FileNotFoundError:
            continue
        errors += [f"{p}（{path}）" for p in problems(text, glossary)]
    for e in errors:
        print(f"::error::{e}")
    if errors:
        sys.exit(1)
    print("用語辞書の名前と表記のチェック：問題なし")


if __name__ == "__main__":
    main()
