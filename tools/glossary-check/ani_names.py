"""PR の本文と、変えた Markdown のファイルで足した行にある ani_ の名前が、用語辞書の「定義済み」にあるかを確かめる。

「定義済み」にない ani_ の名前があれば落とす。用語辞書（docs/glossary.md）そのものは見ない（「未定義」に足すため）。
日本語は言葉の切れ目が分からないので、「ani_」が出てくるたびに、そこから「定義済み」のどれかの名前が始まっているかを見る。
どれも始まっていなければ、続く文字（句読点・空白・かっこなどの手前まで、最大 12 文字）を出して落とす。「ani_」のあとがすぐ空白・句読点・「〜」のときと、ファイル名やコードの名前の一部（`ani_names.py` など、前に英数字や「/」が付くもの）は名前として扱わない。

使い方: python3 ani_names.py <docs/glossary.md> <調べるテキスト>...
"""
import re
import sys

from check import parse

STOP = r"\s、。，．,.・:：;；!！?？（）()「」『』\[\]【】|`*'\"<>/→〜~＋+＝="
TAIL = re.compile(r"(?<![A-Za-z0-9_/.\-])ani_([^" + STOP + r"]{1,12})")


def defined(glossary_text):
    sections, _ = parse(glossary_text)
    return set(sections.get("定義済み", {}))


def unknown(text, known):
    names = sorted((k for k in known if k.startswith("ani_") and k != "ani_"), key=len, reverse=True)
    bad = set()
    for m in TAIL.finditer(text):
        if not any(text.startswith(n, m.start()) for n in names):
            bad.add("ani_" + m.group(1))
    return sorted(bad)


def main():
    known = defined(open(sys.argv[1], encoding="utf-8").read())
    errors = []
    for path in sys.argv[2:]:
        try:
            text = open(path, encoding="utf-8").read()
        except FileNotFoundError:
            continue
        for name in unknown(text, known):
            errors.append(f"「{name}」が用語辞書の「定義済み」にない（{path}）。組み合わせなら ani_ の名前を並べて書き、新しい名前が要るなら「未定義」に足して人に聞く")
    for e in errors:
        print(f"::error::{e}")
    if errors:
        sys.exit(1)
    print("ani_ の名前のチェック：問題なし")


if __name__ == "__main__":
    main()
