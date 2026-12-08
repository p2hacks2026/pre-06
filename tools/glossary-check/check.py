"""用語辞書（docs/glossary.md）を変える PR を確かめる。

「定義済み」「使わない」に足したり変えたりした行に出どころ（リンク）がなければ落とす。
「定義済み」の意味を変えた行は、出どころの列に「変更：」（前の定義）がなければ落とす。
「定義済み」「使わない」から行を消したときも落とす（人が決めたものを AI がまちがえて消さないように）。
ただし、意味の列が同じで用語名だけ変わった行（用語名の変更）は、消したことにしない。新しい用語名の行に出どころがあればよい。
「未定義」への追加・変更・削除は何も確かめない。

使い方: python3 check.py <変更前の glossary.md> <変更後の glossary.md>
変更前のファイルがなければ（初めて作るとき）、空として扱う。
"""
import re
import sys

GUARDED = ("定義済み", "使わない")
LINK = re.compile(r"\[[^\]]+\](?:\((https?://[^)\s]+)\)|\[([^\]]*)\])?")


def parse(text):
    """欄ごとに {用語: (行全体, 列のリスト)} と、参照リンクの名前の集合を返す。"""
    sections, refs, current = {}, set(), None
    for line in text.splitlines():
        h = re.match(r"^##\s+(.+?)\s*$", line)
        if h:
            current = h.group(1)
            sections.setdefault(current, {})
            continue
        r = re.match(r"^\[([^\]]+)\]:\s*\S+", line)
        if r:
            refs.add(r.group(1))
            continue
        if current and line.startswith("|"):
            cells = [c.strip() for c in line.strip().strip("|").split("|")]
            if not cells or cells[0] in ("用語", "使わない表記") or set(cells[0]) <= set("-: "):
                continue
            sections[current][cells[0]] = (line.strip(), cells)
    return sections, refs


def has_source(cell, refs):
    for m in LINK.finditer(cell):
        url, ref = m.group(1), m.group(2)
        name = ref if ref else re.match(r"\[([^\]]+)\]", m.group(0)).group(1)
        if url or name in refs:
            return True
    return False


def check(before, after):
    old, _ = parse(before)
    new, refs = parse(after)
    errors = []
    for sec in GUARDED:
        o, n = old.get(sec, {}), new.get(sec, {})
        for term, (line, cells) in n.items():
            if o.get(term, (None,))[0] == line:
                continue
            source = cells[-1] if len(cells) >= 3 else ""
            if not has_source(source, refs):
                errors.append(f"「{sec}」の「{term}」に出どころ（誰が・いつ・リンク）がない: {line}")
            if sec == "定義済み" and term in o and o[term][1][1:-1] != cells[1:-1] and "変更：" not in source:
                errors.append(f"「定義済み」の「{term}」の意味が変わったのに、出どころに「変更：日付、誰が、前の定義」がない")
        renamed = {t for t in o if t not in n and any(
            c[1:-1] == o[t][1][1:-1] for nt, (_, c) in n.items() if nt not in o)}
        for term in o:
            if term not in n and term not in renamed:
                errors.append(f"「{sec}」から「{term}」が消えている。人が決めたものなので、消すなら人がこのチェックを通さずにマージする")
    return errors


def main():
    try:
        before = open(sys.argv[1], encoding="utf-8").read()
    except FileNotFoundError:
        before = ""
    after = open(sys.argv[2], encoding="utf-8").read()
    errors = check(before, after)
    for e in errors:
        print(f"::error file=docs/glossary.md::{e}")
    if errors:
        sys.exit(1)
    print("用語辞書のチェック：問題なし")


if __name__ == "__main__":
    main()
