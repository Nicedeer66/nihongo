"""生成网站自带的日文字体。

网站不依赖设备自带的字体显示日语，因为中文设备上的字体会把日语汉字显示成中国写法
（「直」「海」「骨」这些字两边写法不同）。这里把 Zen Maru Gothic 裁剪成只含需要的字，
每种粗细得到两个文件：
  nh-maru-500-core.woff2  句子内容里出现的字、全部假名、标点和拉丁字母。每次都会加载，所以要小。
  nh-maru-500-ext.woff2   其余的常用汉字（JIS 第一水准，约 3000 字）。页面上出现了核心字以外的汉字时
                          浏览器才会下载，比如学习者自己输入的汉字。

用法：pip install fonttools brotli && python3 tools/fonts.py
句子内容增加了新汉字之后重新运行一次。字体许可见 fonts/OFL.txt。
"""
import json
import pathlib
import re
import subprocess
import sys
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / "fonts" / "src"
BASE = "https://raw.githubusercontent.com/googlefonts/zen-marugothic/main/"
WEIGHTS = {500: "ZenMaruGothic-Medium.ttf", 700: "ZenMaruGothic-Bold.ttf"}


def fetch(url: str, dest: pathlib.Path) -> None:
    if dest.exists():
        return
    dest.parent.mkdir(parents=True, exist_ok=True)
    print("下载", url)
    with urllib.request.urlopen(url, timeout=120) as r:
        dest.write_bytes(r.read())


def content_chars() -> set[str]:
    """句子内容里的日语用到的字。中文翻译和中文说明不算，它们用界面字体显示。"""
    chars: set[str] = set()

    def prose(text: str) -> None:
        for seg in re.findall(r"「([^「」]*)」", text or ""):
            chars.update(seg)

    for g in json.loads((ROOT / "content" / "grammar.json").read_text(encoding="utf8")):
        chars.update(g["title"])
        prose(g["explain"])
    for path in sorted((ROOT / "content" / "scenes").glob("*.json")):
        scene = json.loads(path.read_text(encoding="utf8"))
        for group in scene["groups"]:
            for s in group["sentences"]:
                chars.update(s["ja"])
                for alt in s.get("alt", []):
                    chars.update(alt["ja"])
                    prose(alt.get("note", ""))
                for word, meaning in s["words"]:
                    chars.update(word)
                    prose(meaning)
                prose(s.get("note", ""))
    return chars - set("{}|")


def jis_level1() -> set[str]:
    out: set[str] = set()
    for hi in range(0xB0, 0xD0):
        for lo in range(0xA1, 0xFF):
            try:
                out.add(bytes([hi, lo]).decode("euc_jp"))
            except UnicodeDecodeError:
                pass
    return out


def ranges(chars: set[str]) -> str:
    """把一组字写成 CSS 的 unicode-range，相邻的码位合并成区间。"""
    cps = sorted(ord(c) for c in chars)
    out, a, b = [], cps[0], cps[0]
    for cp in cps[1:]:
        if cp == b + 1:
            b = cp
            continue
        out.append(f"U+{a:X}" if a == b else f"U+{a:X}-{b:X}")
        a = b = cp
    out.append(f"U+{a:X}" if a == b else f"U+{a:X}-{b:X}")
    return ",".join(out)


def subset(ttf: pathlib.Path, chars: set[str], out: pathlib.Path) -> None:
    listing = SRC / (out.stem + ".txt")
    listing.write_text("".join(sorted(chars)), encoding="utf8")
    subprocess.run(
        [sys.executable, "-m", "fontTools.subset", str(ttf), f"--text-file={listing}", "--flavor=woff2",
         "--layout-features=kern,palt,ccmp,locl", "--no-hinting", f"--output-file={out}"],
        check=True,
    )
    print(f"{out.name}  {out.stat().st_size / 1024:.0f} KB")


def main() -> None:
    # 核心字：句子内容里出现的字、假名、标点、拉丁字母。每次打开网站都会用到，文件要小。
    core = {c for c in content_chars() if c > " "}
    core.update(chr(c) for c in range(0x21, 0x7F))        # 拉丁字母、数字、半角标点
    core.update(chr(c) for c in range(0x3001, 0x3100))    # 全角标点、平假名、片假名
    core.update(chr(c) for c in range(0xFF01, 0xFF5F))    # 全角字母数字
    core.update("々〆ヶ〜…‥―・「」『』（）")
    # 补充字：其余的常用汉字。只有页面上出现了核心字以外的汉字（比如学习者自己输入的），浏览器才会去下载。
    ext = jis_level1() - core

    SRC.mkdir(parents=True, exist_ok=True)
    fetch(BASE + "OFL.txt", ROOT / "fonts" / "OFL.txt")
    for weight, name in WEIGHTS.items():
        ttf = SRC / name
        fetch(BASE + "fonts/ttf/" + name, ttf)
        subset(ttf, core, ROOT / "fonts" / f"nh-maru-{weight}-core.woff2")
        subset(ttf, ext, ROOT / "fonts" / f"nh-maru-{weight}-ext.woff2")
    (ROOT / "fonts" / "ranges.json").write_text(json.dumps({"core": ranges(core)}) + "\n", encoding="utf8")
    print(f"核心 {len(core)} 个字，补充 {len(ext)} 个字")


if __name__ == "__main__":
    main()
