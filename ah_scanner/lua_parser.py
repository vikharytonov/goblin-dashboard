"""Lua SavedVariables parsing for Syndicator and ForeverArtisan."""

import glob
import re
from pathlib import Path


def extract_lua_block(text: str, open_brace_idx: int) -> str:
    depth = 0
    i = open_brace_idx
    n = len(text)
    in_quote: str | None = None
    while i < n:
        ch = text[i]
        if in_quote:
            if ch == "\\" and i + 1 < n:
                i += 2
                continue
            if ch == in_quote:
                in_quote = None
            i += 1
            continue
        if ch in ('"', "'"):
            in_quote = ch
            i += 1
            continue
        if ch == "-" and i + 1 < n and text[i + 1] == "-":
            nl = text.find("\n", i + 2)
            i = n if nl == -1 else nl + 1
            continue
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                return text[open_brace_idx : i + 1]
        i += 1
    return ""


def parse_syndicator(sv_dir: Path) -> list[dict]:
    path = sv_dir / "Syndicator.lua"
    if not path.exists():
        return []
    text = path.read_text(encoding="utf-8", errors="ignore")
    chars_match = re.search(r'\["Characters"\]\s*=\s*\{', text)
    if not chars_match:
        return []
    chars_block = extract_lua_block(text, chars_match.end() - 1)
    if not chars_block:
        return []

    headers = list(re.finditer(r'^\s*\["([^"\n]+-[^"\n]+)"\]\s*=\s*\{', chars_block, re.M))
    characters = []
    for m in headers:
        full_key = m.group(1)
        body = extract_lua_block(chars_block, m.end() - 1)
        if '["money"]' not in body:
            continue
        money = int((re.search(r'\["money"\]\s*=\s*(\d+)', body) or [0, 0])[1])
        cls = (re.search(r'\["className"\]\s*=\s*"([^"]+)"', body) or ["", "?"])[1]
        race = (re.search(r'\["race"\]\s*=\s*"([^"]+)"', body) or ["", "?"])[1]
        faction = (re.search(r'\["faction"\]\s*=\s*"([^"]+)"', body) or ["", "?"])[1]
        dm = re.search(r'\["details"\]\s*=\s*\{', body)
        details_block = extract_lua_block(body, dm.end() - 1) if dm else ""
        sm = re.search(r'\["show"\]\s*=\s*\{', details_block)
        show_block = extract_lua_block(details_block, sm.end() - 1) if sm else ""
        show_gold = not bool(re.search(r'\["gold"\]\s*=\s*false\b', show_block))
        lvls = [int(x) for x in re.findall(r"\|Hitem:\d+::::::::(\d+):", body) if 1 <= int(x) <= 60]
        equipped_ids = set(re.findall(r'\["itemID"\]\s*=\s*(\d+),', body))
        characters.append({
            "key": full_key,
            "name": full_key.rsplit("-", 1)[0],
            "class_name": cls.title(),
            "race": race,
            "faction": faction,
            "level": max(lvls) if lvls else 1,
            "money": money,
            "show_gold": show_gold,
            "equipped_ids": equipped_ids,
            "guid": None,
            "professions": [],
            "learned": {},
        })

    return characters


def attach_professions(sv_dir: Path, characters: list[dict]) -> None:
    fish_path = sv_dir / "ForeverArtisan_Fishing.lua"
    if fish_path.exists():
        ftxt = fish_path.read_text(encoding="utf-8", errors="ignore")
        for m in re.finditer(r'\["[^"]*-([0-9A-Fa-f]{8})"\]\s*=\s*\{', ftxt):
            guid = m.group(1)
            blk = extract_lua_block(ftxt, m.end() - 1)
            mh = re.search(r'\["mh"\]\s*=\s*(\d+)', blk)
            if not mh:
                continue
            for ch in characters:
                if mh.group(1) in ch["equipped_ids"]:
                    ch["guid"] = guid
                    break

    for path in sorted(glob.glob(str(sv_dir / "ForeverArtisan_*.lua"))):
        prof = Path(path).stem.replace("ForeverArtisan_", "")
        if prof in ("Contacts", "Core", "Camping"):
            continue
        txt = Path(path).read_text(encoding="utf-8", errors="ignore")
        for ch in characters:
            m = None
            if ch.get("guid"):
                m = re.search(rf'\["[^"]*{re.escape(ch["guid"])}[^"]*"\]\s*=\s*\{{', txt)
            if not m and ch.get("key"):
                m = re.search(rf'\["{re.escape(ch["key"])}"\]\s*=\s*\{{', txt)
            if not m:
                continue
            blk = extract_lua_block(txt, m.end() - 1)
            rm = re.search(r'\["recipes"\]\s*=\s*\{', blk)
            rblk = extract_lua_block(blk, rm.end() - 1) if rm else ""
            meta_blk = blk.replace(rblk, "", 1) if rblk else blk

            sk = re.search(r'\["(?:skill|r)"\]\s*=\s*(\d+)', meta_blk)
            smax = re.search(r'\["(?:skillMax|max)"\]\s*=\s*(\d+)', meta_blk)
            if sk or smax:
                ch["professions"].append({
                    "name": prof,
                    "skill": int(sk.group(1)) if sk else 0,
                    "max": int(smax.group(1)) if smax else 0,
                })

            if not rblk:
                continue
            learned_set = set()
            for rmatch in re.finditer(r'^\s*\["([^"]+)"\]\s*=\s*\{', rblk, re.M):
                rname = rmatch.group(1)
                if rname in ("reagents", "tools", "recipes"):
                    continue
                entry = extract_lua_block(rblk, rmatch.end() - 1)
                if '["learned"] = false' not in entry:
                    learned_set.add(rname.lower())
            if learned_set:
                ch["learned"][prof] = learned_set
