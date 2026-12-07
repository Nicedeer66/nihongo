"""列出需要人工听一下的音频。

语音合成按平常带汉字的写法念，汉字怎么读由模型自己判断。这个脚本用分词词典 SudachiPy
给每句话标一遍读音，和我们标的注音比较；不一样的地方，就是模型最可能念错的地方
（比如「開いて」词典给的是「ひらいて」，我们标的是「あいて」）。

用法：pip install sudachipy sudachidict_core && python3 tools/reading-risk.py
加 --mp3 会把这些句子的音频按顺序拼成一个文件，方便连着听（需要 ffmpeg）：
  python3 tools/reading-risk.py --mp3 待听.mp3
"""
import json
import pathlib
import re
import subprocess
import sys
import tempfile

from sudachipy import dictionary, tokenizer

ROOT = pathlib.Path(__file__).resolve().parent.parent
RUBY = re.compile(r"\{([^{}|]+)\|([^{}|]+)\}")
KANJI = re.compile(r"[㐀-䶿一-鿿々〆ヶ]")
# src/shared/ruby.mjs 里 TTS_READING、TTS_SPELLING 登记过的词，交给语音合成时用的是注音（或指定写法），不用再听
_ruby = (ROOT / "src" / "shared" / "ruby.mjs").read_text(encoding="utf8")
BY_READING = set(re.findall(r"'([^']+)'", re.search(r"TTS_READING = new Set\(\[(.*?)\]\)", _ruby, re.S).group(1)))
BY_READING |= set(re.findall(r"\['([^']+)',", re.search(r"TTS_SPELLING = new Map\(\[(.*?)\]\)", _ruby, re.S).group(1)))


def hira(text: str) -> str:
    return "".join(chr(ord(c) - 0x60) if "ァ" <= c <= "ヶ" else c for c in text)


def pieces(markup: str):
    """拆成 (正文, 读音或 None)"""
    out, last = [], 0
    for m in RUBY.finditer(markup):
        if m.start() > last:
            out.extend((c, None) for c in markup[last:m.start()])
        out.append((m.group(1), m.group(2)))
        last = m.end()
    out.extend((c, None) for c in markup[last:])
    return out


def risks(markup: str, tok):
    """返回 [(那一段正文, 我们的读音, 词典的读音)]"""
    ps = pieces(markup)
    plain = "".join(p for p, _ in ps)
    # 注音片段的边界和每个字的“我们的读音”
    ours, bounds, pos = [], {0}, 0
    for text, reading in ps:
        ours.append((pos, pos + len(text), reading if reading else text,
                     bool(reading) and not re.search(r"[0-9０-９]", text) and text not in BY_READING))
        pos += len(text)
        bounds.add(pos)
    tokens, pos = [], 0
    for m in tok.tokenize(plain, tokenizer.Tokenizer.SplitMode.C):
        s = m.surface()
        tokens.append((pos, pos + len(s), hira(m.reading_form())))
        pos += len(s)
    # 把词典的词和注音片段对齐：找两边边界都重合的最小段落，逐段比较读音
    out, i, j, start = [], 0, 0, 0
    while i < len(tokens):
        end = tokens[i][1]
        while end not in bounds:
            i += 1
            end = tokens[i][1]
        seg_tokens = [t for t in tokens if t[0] >= start and t[1] <= end]
        seg_ours = [o for o in ours if o[0] >= start and o[1] <= end]
        if any(o[3] for o in seg_ours) and KANJI.search(plain[start:end]):
            mine = hira("".join(o[2] for o in seg_ours))
            theirs = "".join(t[2] for t in seg_tokens)
            if mine != theirs:
                out.append((plain[start:end], mine, theirs))
        start = end
        i += 1
    return out


def main() -> None:
    tok = dictionary.Dictionary().create()
    found = []
    for path in sorted((ROOT / "content" / "scenes").glob("*.json")):
        scene = json.loads(path.read_text(encoding="utf8"))
        for group in scene["groups"]:
            for s in group["sentences"]:
                items = [(s["id"], s["ja"])] + [(f"{s['id']}-a{i + 1}", a["ja"]) for i, a in enumerate(s.get("alt", []))]
                for cid, markup in items:
                    r = risks(markup, tok)
                    if r:
                        found.append((cid, RUBY.sub(r"\1", markup), r))
    for n, (cid, text, r) in enumerate(found, 1):
        detail = "；".join(f"「{seg}」标的是 {mine}，词典给 {theirs}" for seg, mine, theirs in r)
        print(f"{n:3d}. {cid}  {text}　{detail}")
    print(f"\n共 {len(found)} 段需要听一下")

    if len(sys.argv) > 2 and sys.argv[1] == "--mp3":
        out = pathlib.Path(sys.argv[2]).resolve()
        with tempfile.TemporaryDirectory() as tmp:
            beep = pathlib.Path(tmp, "gap.mp3")
            subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "anullsrc=r=24000:cl=mono", "-t", "1.2",
                            "-c:a", "libmp3lame", "-b:a", "48k", str(beep)], check=True)
            listing = pathlib.Path(tmp, "list.txt")
            lines = []
            for cid, _, _ in found:
                lines.append(f"file '{ROOT / 'audio' / (cid + '.mp3')}'")
                lines.append(f"file '{beep}'")
            listing.write_text("\n".join(lines) + "\n", encoding="utf8")
            subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", str(listing),
                            "-ac", "1", "-c:a", "libmp3lame", "-b:a", "48k", str(out)], check=True)
        print(f"已拼成 {out}")


if __name__ == "__main__":
    main()
