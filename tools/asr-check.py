"""用语音识别检查音频有没有念错：把每段音频转回文字，和原句对比。默认检查英语课，加 --course ja 检查日语课。

tools/audio-check.py 只能发现“句尾多了一段声音”，听不出念错了字。DeepSeek 的语音合成主要是为中文
训练的，碰到短的、看不出语言的写法会自己猜：it 念成字母 I T，数字念成中文（Terminal 2 念成“二”）。
这个工具能把这类问题全部找出来。

做法：用 Whisper（small.en，开源，在本机运行）识别每段音频，和页面上显示的英语句子对比。
对比前两边都统一成小写、去掉标点、缩写展开、数字和英文数字词统一，所以 two 和 2、OK 和 okay 不算错。
识别结果缓存在 audio-en/asr.json 里（按音频的版本号），句子没改就不重新识别。
识别程序自己也会听错（比如把 weight 写成 wait、把人名 Lin 写成 Ling）。人工核对过、确认音频没问题的，
用 --accept 记进 audio-en/asr-ok.json，以后不再列出；音频重新生成后这条确认自动失效（按音频文件的内容判断）。

用法（第一次运行会下载约 500MB 的识别模型，要能访问 huggingface.co）：
  pip install faster-whisper librosa
  HF_HUB_DISABLE_XET=1 python3 tools/asr-check.py          检查全部，列出对不上的
  加 --course ja                                            检查日语课：识别结果用 SudachiPy 转成假名读音，和注音逐字对比
                                                            （需要 pip install sudachipy sudachidict_core，模型用多语言的 turbo，约 1.6GB）
  加 --ids                                                  只输出可疑的编号（一行一个）
  加 --accept s02-01 s03-03-a1                              确认这几段没问题（核对过识别结果之后）
注意：识别程序自己也会听错，列出来的要看一眼识别结果再决定要不要重做。
"""
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
JA = "--course" in sys.argv and sys.argv[sys.argv.index("--course") + 1] == "ja"
AUDIO = ROOT / ("audio" if JA else "audio-en")
CONTENT = ROOT / ("content" if JA else "content-en") / "scenes"
FIELD = "ja" if JA else "en"
CACHE = AUDIO / "asr.json"
ACCEPTED = AUDIO / "asr-ok.json"
MODEL = "turbo" if JA else "small.en"   # 日语用 large-v3-turbo，small 的日语听错太多
METHOD = MODEL + "+pad0.3"   # 识别方法变了就重新识别
RUBY = re.compile(r"\{([^{}|]+)\|([^{}|]+)\}")


def hira(text: str) -> str:
    return "".join(chr(ord(c) - 0x60) if "ァ" <= c <= "ヶ" else c for c in text)


_tok = None


def sudachi_only(text: str) -> str:
    """给不带注音的句子用分词词典标读音（返回片假名），用来和识别结果在同一个标准下比较"""
    global _tok
    if _tok is None:
        from sudachipy import dictionary
        _tok = dictionary.Dictionary().create()
    return "".join(m.reading_form() for m in _tok.tokenize(text))


def reading(text: str) -> str:
    """日语句子的假名读音：带注音标记的取标好的读音，识别结果用 SudachiPy 标读音。只留假名和长音符号。"""
    global _tok
    if RUBY.search(text) or not re.search(r"[一-鿿々]", text):
        t = RUBY.sub(r"\2", text)
    else:
        if _tok is None:
            from sudachipy import dictionary
            _tok = dictionary.Dictionary().create()
        t = "".join(m.reading_form() for m in _tok.tokenize(re.sub(r"[\s?？!！、。,.「」…]", "", text)))
    return re.sub(r"[^ぁ-ゖー]", "", hira(t))

def kanji_number(n: int) -> str:
    """把阿拉伯数字换成汉字数字（12 → 十二），识别程序常把数字写成阿拉伯数字，换成汉字后分词词典才能标出读音"""
    d = "〇一二三四五六七八九"
    if n < 10:
        return d[n]
    out = ""
    for value, unit in ((10000, "万"), (1000, "千"), (100, "百"), (10, "十")):
        q, n = divmod(n, value)
        if q:
            out += ("" if q == 1 and unit != "万" else kanji_number(q)) + unit
    return out + (d[n] if n else "")


UNITS = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split()
TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split()
WORD2NUM = {w: str(i) for i, w in enumerate(UNITS)}
WORD2NUM.update({w: str((i + 2) * 10) for i, w in enumerate(TENS)})
CONTRACT = [
    (r"\bcan't\b", "can not"), (r"\bcannot\b", "can not"), (r"\bwon't\b", "will not"), (r"n't\b", " not"),
    (r"'m\b", " am"), (r"'re\b", " are"), (r"'ve\b", " have"), (r"'ll\b", " will"), (r"'d\b", " would"),
    (r"\blet's\b", "let us"), (r"\bokay\b", "ok"), (r"\bo\.k\.", "ok"), (r"'s\b", " is"),
    (r"\bgonna\b", "going to"), (r"\bwanna\b", "want to"), (r"\bgotta\b", "got to"),
]
DECADES = {w + "ies": str((i + 2) * 10) + "s" for i, w in enumerate(["twent", "thirt", "fort", "fift", "sixt", "sevent", "eight", "ninet"])}


def norm(text: str) -> list[str]:
    t = text.lower().replace("’", "'").replace("‘", "'").replace("%", " percent")
    t = re.sub(r"\b([a-z])\.(?=[a-z]\.)", r"\1", t)   # d.c. → dc.
    for pat, rep in CONTRACT:
        t = re.sub(pat, rep, t)
    t = re.sub(r"(\d):(\d)", r"\1\2", t)          # 6:15 → 615（识别程序常写成 615）
    t = re.sub(r"(\d)(st|nd|rd|th)\b", r"\1", t)  # 86th → 86
    t = re.sub(r"[^a-z0-9' ]+", " ", t)
    out = []
    for w in t.split():
        w = w.strip("'")
        if not w:
            continue
        w = {"ugh": "uh", "aww": "aw", "mmm": "hmm", "mm": "hmm"}.get(w, w)   # 感叹词的写法不统一
        w = DECADES.get(w, w)
        w = WORD2NUM.get(w, w)
        # 连着的数字合在一起：fourteen twelve → 1412，seven thirty → 730
        if w.isdigit() and out and out[-1].isdigit():
            out[-1] += w
        else:
            out.append(w)
    return out


def load_items():
    items = {}
    for path in sorted(CONTENT.glob("*.json")):
        scene = json.loads(path.read_text(encoding="utf8"))
        for g in scene["groups"]:
            for s in g["sentences"]:
                items[s["id"]] = s[FIELD]
                for i, a in enumerate(s.get("alt", [])):
                    items[f"{s['id']}-a{i + 1}"] = a[FIELD]
    return items


def transcribe_all(ids, manifest):
    cache = json.loads(CACHE.read_text(encoding="utf8")) if CACHE.exists() else {}
    import hashlib
    # 按音频文件本身的内容记缓存：同一句话重新生成（或用了备用写法）后会重新识别
    key = lambda i: hashlib.sha1((AUDIO / f"{i}.mp3").read_bytes()).hexdigest()[:16] + "|" + METHOD
    todo = [i for i in ids if i in manifest and cache.get(i, {}).get("hash") != key(i)]
    if todo:
        import librosa
        from faster_whisper import WhisperModel
        import numpy as np
        model = WhisperModel(MODEL, device="cpu", compute_type="int8")
        for n, cid in enumerate(todo, 1):
            y, _ = librosa.load(AUDIO / f"{cid}.mp3", sr=16000)
            # 音频开头的静音剪掉了，识别程序会漏掉第一个词，前面补 0.3 秒静音
            y = np.concatenate([np.zeros(4800, dtype=y.dtype), y])
            segs, _ = model.transcribe(y, beam_size=5, language="ja" if JA else "en", condition_on_previous_text=False)
            cache[cid] = {"hash": key(cid), "heard": "".join(s.text for s in segs).strip()}
            if n % 20 == 0 or n == len(todo):
                CACHE.write_text(json.dumps(dict(sorted(cache.items())), ensure_ascii=False, indent=1) + "\n", encoding="utf8")
                print(f"已识别 {n} / {len(todo)}", file=sys.stderr)
    for cid in list(cache):
        if cid not in manifest:
            del cache[cid]
    CACHE.write_text(json.dumps(dict(sorted(cache.items())), ensure_ascii=False, indent=1) + "\n", encoding="utf8")
    return cache


def main() -> None:
    manifest = json.loads((AUDIO / "manifest.json").read_text(encoding="utf8"))
    items = load_items()
    cache = transcribe_all(sorted(items), manifest)
    accepted = json.loads(ACCEPTED.read_text(encoding="utf8")) if ACCEPTED.exists() else {}
    accepted = {k: v for k, v in accepted.items() if k in cache and v.get("hash") == cache[k]["hash"]}
    if "--accept" in sys.argv:
        for cid in sys.argv[sys.argv.index("--accept") + 1:]:
            if cid in cache:
                accepted[cid] = {"hash": cache[cid]["hash"], "heard": cache[cid]["heard"]}
                print(f"已确认 {cid}：{cache[cid]['heard']}")
        ACCEPTED.write_text(json.dumps(dict(sorted(accepted.items())), ensure_ascii=False, indent=1) + "\n", encoding="utf8")
        return
    flagged = []
    for cid, ref in sorted(items.items()):
        if cid in accepted:
            continue
        if cid not in cache:
            flagged.append((cid, ref, "", "没有音频"))
            continue
        heard = cache[cid]["heard"]
        reasons = []
        if JA:
            import difflib
            # 识别结果只有汉字，看不出汉字念的是哪个音，所以这里只能查出整个词念错、多了或漏了音的情况。
            # 文字和原句一样（标点、空格、数字写法不算）就算通过；不一样的，用同一个分词词典给两边标读音再比，
            # 读音一样也算通过（比如识别程序写成了同音的别的汉字）。
            pt = lambda x: re.sub(r"[\s、。，．,.!！?？「」『』（）()・…〜~ー-]", "", x)
            plain_ref = RUBY.sub(r"\1", ref)
            if pt(plain_ref) == pt(heard) or reading(sudachi_only(plain_ref)) == reading(heard) or reading(ref) == reading(heard):
                continue
            # 识别程序把「ワン」当成英语的 one 写成 1，把「十二時」写成 12時：换回来再比一次
            if "ワン" in plain_ref:
                heard = re.sub(r"(?<![\d.])1(?![\d.])", "ワン", heard)
            heard = re.sub(r"\d+", lambda m: kanji_number(int(m.group())), heard)
            if pt(plain_ref) == pt(heard) or reading(sudachi_only(plain_ref)) == reading(heard) or reading(ref) == reading(heard):
                continue
            a, b = reading(ref), reading(heard)
            sm = difflib.SequenceMatcher(a=a, b=b, autojunk=False)
            for op, i1, i2, j1, j2 in sm.get_opcodes():
                if op != "equal":
                    reasons.append(f"{a[i1:i2] or '（无）'} → {b[j1:j2] or '（无）'}")
            if reasons:
                flagged.append((cid, RUBY.sub(r"\1", ref) + "（" + a + "）", heard + "（" + b + "）", "；".join(reasons)))
            continue
        # 原句是小写的词，识别出来却是全大写：多半是被念成了一个个字母（it → I T）
        ref_upper = set(re.findall(r"\b[A-Z]{2,}\b", ref))
        for w in re.findall(r"\b[A-Z]{2,}\b|\b(?:[A-Z]\.){2,}", heard):
            if w.replace(".", "") not in ref_upper and w.replace(".", "") not in {"OK", "US", "DC"}:
                reasons.append(f"念成了字母 {w}")
        a, b = norm(ref), norm(heard)
        if a != b and "".join(a) != "".join(b):   # 只差空格的（minibar 和 mini bar）不算
            import difflib
            sm = difflib.SequenceMatcher(a=a, b=b, autojunk=False)
            for op, i1, i2, j1, j2 in sm.get_opcodes():
                if op != "equal":
                    reasons.append(f"{' '.join(a[i1:i2]) or '（无）'} → {' '.join(b[j1:j2]) or '（无）'}")
        if reasons:
            flagged.append((cid, ref, heard, "；".join(dict.fromkeys(reasons))))
    if "--ids" in sys.argv:
        print("\n".join(cid for cid, *_ in flagged))
        return
    for cid, ref, heard, why in flagged:
        print(f"{cid}\n  原句：{ref}\n  听到：{heard}\n  差别：{why}")
    print(f"\n共检查 {len(items)} 段，对不上 {len(flagged)} 段")


if __name__ == "__main__":
    main()
