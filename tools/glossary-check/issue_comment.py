"""Issue のタイトルと本文を見て、用語辞書とのずれがあれば、Issue に書くコメントを出す（なければ何も出さない）。

見ることは ani_names.py と同じ。.github/workflows/glossary-issue.yml から呼ぶ。

使い方: python3 issue_comment.py <docs/glossary.md> <タイトルと本文を入れたファイル> <リポジトリの URL>
"""
import sys

from ani_names import problems


def main():
    glossary = open(sys.argv[1], encoding="utf-8").read()
    text = open(sys.argv[2], encoding="utf-8").read()
    found = problems(text, glossary)
    if not found:
        return
    print("<!-- glossary-check -->")
    url = sys.argv[3] if len(sys.argv) > 3 else "https://github.com/p2hacks2026/pre-06"
    print(f"用語辞書（[`docs/glossary.md`]({url}/blob/main/docs/glossary.md)）とずれているところがあります。タイトルか本文を直してください。直すと、このコメントが「直りました」に変わります。\n")
    for p in found:
        print(f"- {p}")


if __name__ == "__main__":
    main()
