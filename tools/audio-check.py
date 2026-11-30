"""检查生成的音频有没有“说完一句后又多出一段声音”这类毛病。

做法：找出每段音频里有声音的部分。如果最后一段很短，而且前面隔着明显的停顿，
同时句子在那个位置并没有句号、逗号之类该停顿的地方，就列为可疑。
另外按假名数估算正常时长，明显偏长的也列出来。

用法：pip install librosa && python3 tools/audio-check.py
加 --ids 只输出可疑的编号（一行一个），方便交给 tts.mjs 重做。
加 --course en 检查英语课（content-en/、audio-en/），时长按音节估算。
"""
import json
import pathlib
import re
import sys

import librosa
import numpy as np

ROOT = pathlib.Path(__file__).resolve().parent.parent
SMALL = set("ゃゅょぁぃぅぇぉャュョァィゥェォ")


def morae(text: str) -> int:
    # 拉丁字母的词（ATM、JR 等）按每个字母两拍估算
    latin = sum(2 for c in text if c.isascii() and c.isalpha())
    return latin + sum(1 for c in text if ("\u3041" <= c <= "\u30ff" or c == "ー") and c not in SMALL)


EN = "--course" in sys.argv and sys.argv[sys.argv.index("--course") + 1] == "en"
AUDIO = ROOT / ("audio-en" if EN else "audio")
CONTENT = ROOT / ("content-en" if EN else "content") / "scenes"
FIELD = "en" if EN else "ja"


def syllables(text: str) -> int:
    # 英语按元音字母组估算音节，数字每位算一个
    n = 0
    for w in re.findall(r"[A-Za-z']+|\d", text):
        if w.isdigit():
            n += 1
            continue
        groups = re.findall(r"[aeiouy]+", w.lower())
        k = len(groups) - (1 if w.lower().endswith("e") and len(groups) > 1 else 0)
        n += max(k, 1)
    return n


def main() -> None:
    manifest = json.loads((AUDIO / "manifest.json").read_text(encoding="utf8"))
    readings = {}
    for path in sorted(CONTENT.glob("*.json")):
        scene = json.loads(path.read_text(encoding="utf8"))
        for g in scene["groups"]:
            for s in g["sentences"]:
                items = [(s["id"], s[FIELD])] + [(f"{s['id']}-a{i + 1}", a[FIELD]) for i, a in enumerate(s.get("alt", []))]
                for cid, ja in items:
                    readings[cid] = re.sub(r"\{[^|}]*\|([^}]*)\}", r"\1", ja)
    rows = []
    for cid in sorted(manifest):
        y, sr = librosa.load(AUDIO / f"{cid}.mp3", sr=16000)
        segs = librosa.effects.split(y, top_db=35)
        segs = [(a / sr, b / sr) for a, b in segs if (b - a) / sr > 0.04]
        if not segs:
            rows.append((cid, "没有声音", 0))
            continue
        reading = readings.get(cid, "")
        if EN:
            breaks = len(re.findall(r"[.,?!;:—]", reading.rstrip(".?!")))
        else:
            breaks = len(re.findall(r"[。、？！，]", reading.rstrip("。？！")))
        voiced = sum(b - a for a, b in segs)
        rate = voiced / max(syllables(reading) if EN else morae(reading), 1)
        reasons = []
        last_gap = segs[-1][0] - segs[-2][1] if len(segs) > 1 else 0
        last_len = segs[-1][1] - segs[-1][0]
        if (last_gap > 0.22 and last_len < 0.7 and breaks == 0) or (last_gap > 0.15 and last_len < 0.45):
            reasons.append(f"句尾多出 {last_len:.2f} 秒（停顿 {last_gap:.2f} 秒后）")
        gaps = sum(1 for i in range(1, len(segs)) if segs[i][0] - segs[i - 1][1] > 0.22)
        if gaps > breaks + 1:
            reasons.append(f"停顿 {gaps} 次，句中只有 {breaks} 处标点")
        rows.append((cid, "；".join(reasons), rate))
    rates = np.array([r for _, _, r in rows if r])
    med = float(np.median(rates))
    flagged = []
    for cid, reason, rate in rows:
        extra = f"偏长（每拍 {rate:.2f} 秒，中位数 {med:.2f}）" if rate > med * 1.7 else ""
        why = "；".join(x for x in [reason, extra] if x)
        if why:
            flagged.append((cid, why))
    if "--ids" in sys.argv:
        print("\n".join(cid for cid, _ in flagged))
        return
    for cid, why in flagged:
        print(f"{cid}  {readings.get(cid, '')}　{why}")
    print(f"\n共检查 {len(rows)} 段，可疑 {len(flagged)} 段")


if __name__ == "__main__":
    main()
