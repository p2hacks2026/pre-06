"""動きとコードの対応（docs/motions.md）が、用語辞書の「定義済み」の ani_ とコードに合っているかを確かめる。

1. 用語辞書の「定義済み」の ani_（「ani_」そのものを除く）が、すべて「名前のある動き」にあるか
2. 「名前のある動き」の動きの名前が、すべて用語辞書の「定義済み」にあるか
3. ` で囲んで書いたコードでの名前（`walkTo`、`"stretch"` など）が、書いたファイル（app/src/ の中）のどれかに本当にあるか。
   「名前のある動き」は「場所」の列のファイル、「名前のない動き」は説明の中に書いた `◯◯.ts` を見る。
   コードの名前を変えたのに docs/motions.md を直し忘れると落ちる

使い方: python3 code_map.py <docs/glossary.md> <docs/motions.md> <app/src のフォルダ>
"""
import os
import re
import sys

from check import parse

NAMED, UNNAMED = "名前のある動き", "名前のない動き"
FILE = re.compile(r"^[\w\-/]+\.(?:ts|tsx|rs|css)$")


def code_names(cell):
    return [n for n in re.findall(r"`([^`]+)`", cell) if not FILE.match(n)]


def files_in(cell):
    return [n for n in re.findall(r"`([^`]+)`", cell) if FILE.match(n)]


def find(names, files, src_dir, where, errors):
    texts = []
    for f in files:
        path = os.path.join(src_dir, f)
        if os.path.isfile(path):
            texts.append(open(path, encoding="utf-8").read())
        else:
            errors.append(f"{where}の場所「{f}」が {src_dir} にない")
    if not texts:
        return
    for name in names:
        # `Motion.rest` や `setFollow("chase")` は、区切った1つずつ（Motion・rest、setFollow・"chase"）を探す
        if not all(any(tok in x for x in texts) for tok in re.findall(r'"[^"]+"|[A-Za-z_]\w*', name)):
            errors.append(f"{where}のコードでの名前「{name}」が、{'・'.join(files)} にない。コードに合わせて直す")


def check(glossary_text, motions_text, src_dir):
    gsec, _ = parse(glossary_text)
    defined = {t for t in gsec.get("定義済み", {}) if t.startswith("ani_") and t != "ani_"}
    msec, _ = parse(motions_text)
    named = {t: c for t, (_, c) in msec.get(NAMED, {}).items() if t != "動きの名前"}
    unnamed = {t: c for t, (_, c) in msec.get(UNNAMED, {}).items() if t != "コードでの名前"}
    errors = []
    for t in sorted(defined - set(named)):
        errors.append(f"用語辞書の「定義済み」の「{t}」が、docs/motions.md の「{NAMED}」にない。コードでの名前と場所を足す")
    for t in sorted(set(named) - defined):
        errors.append(f"docs/motions.md の「{NAMED}」の「{t}」が、用語辞書の「定義済み」にない")
    for t, c in named.items():
        if len(c) < 3:
            errors.append(f"docs/motions.md の「{t}」の列が足りない")
            continue
        find(code_names(c[1]), files_in(c[2]), src_dir, f"docs/motions.md の「{t}」", errors)
    for t, c in unnamed.items():
        desc = c[1] if len(c) > 1 else ""
        find(code_names(t) + [n for n in code_names(desc) if n not in ("IdleAct",)], files_in(desc), src_dir,
             f"docs/motions.md の「{t}」", errors)
    return errors


def main():
    glossary = open(sys.argv[1], encoding="utf-8").read()
    motions = open(sys.argv[2], encoding="utf-8").read()
    errors = check(glossary, motions, sys.argv[3])
    for e in errors:
        print(f"::error file=docs/motions.md::{e}")
    if errors:
        sys.exit(1)
    print("動きとコードの対応のチェック：問題なし")


if __name__ == "__main__":
    main()
