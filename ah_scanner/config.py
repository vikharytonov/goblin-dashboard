"""Configuration loading, validation, path detection, and atomic file I/O."""

import json
import os
import platform
import tempfile
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
CONFIG_PATH = BASE_DIR / "config.json"
WEB_DIR = BASE_DIR / "web"

ROLE_PRESETS = {
    "Prot Warrior": [
        "Elixir of the Mongoose",
        "Mighty Rage Potion",
        "Greater Stoneshield Potion",
        "Elixir of Superior Defense",
        "Elemental Sharpening Stone",
    ],
    "Melee DPS": [
        "Elixir of the Mongoose",
        "Mighty Rage Potion",
        "Elixir of Giants",
        "Elemental Sharpening Stone",
        "Winterfall Firewater",
    ],
    "Caster DPS": [
        "Greater Arcane Elixir",
        "Elixir of Shadow Power",
        "Major Mana Potion",
        "Brilliant Wizard Oil",
        "Flask of Supreme Power",
    ],
    "Healer": [
        "Major Mana Potion",
        "Mageblood Potion",
        "Brilliant Mana Oil",
        "Nightfin Soup",
        "Flask of Distilled Wisdom",
    ],
}

DEFAULT_CONFIG = {
    "wow_dir": "",
    "house_key": 22,
    "realm_label": "EU PvE Horde",
    "budget_pct": 0.25,
    "min_sold": 100.0,
    "max_crafts": 6,
    "role_preset": "Prot Warrior",
    "consumes": list(ROLE_PRESETS["Prot Warrior"]),
}


def atomic_write_text(path: Path, content: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(dir=str(path.parent), prefix=f".{path.name}.", suffix=".tmp")
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            handle.write(content)
        os.replace(tmp_path, path)
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise


def is_allowed_host(host: str | None, port: int) -> bool:
    if not host:
        return False
    return host.strip().lower() in {f"127.0.0.1:{port}", f"localhost:{port}"}


def is_same_origin_post(origin: str | None, sec_fetch_site: str | None, port: int) -> bool:
    allowed = {f"http://127.0.0.1:{port}", f"http://localhost:{port}"}
    if origin:
        return origin.strip().lower() in allowed
    return (sec_fetch_site or "").strip().lower() == "same-origin"


def validate_wow_dir(raw_dir: str) -> tuple[bool, str]:
    cleaned = raw_dir.strip()
    if not cleaned:
        return True, ""
    if "\x00" in cleaned or cleaned.startswith("\\\\") or cleaned.startswith("//"):
        return False, "Invalid folder path."
    try:
        resolved = Path(cleaned).resolve(strict=True)
    except OSError:
        return False, f"Folder not found: {cleaned}"
    if not (resolved / "SavedVariables").is_dir():
        return False, f"SavedVariables folder not found inside: {cleaned}"
    return True, str(resolved)


def detect_wow_accounts() -> list[str]:
    """Auto-detect WoW _forever_/WTF/Account/<id> paths across Linux, Windows, and macOS."""
    home = Path.home()
    roots = []
    sys_name = platform.system()
    if sys_name == "Windows":
        for drive in ("C:", "D:", "E:"):
            roots.extend([
                Path(f"{drive}/Program Files (x86)/World of Warcraft"),
                Path(f"{drive}/Program Files/World of Warcraft"),
                Path(f"{drive}/Games/World of Warcraft"),
            ])
    elif sys_name == "Darwin":
        roots.append(Path("/Applications/World of Warcraft"))
    else:
        roots.extend([
            home / "Games/battlenet/drive_c/Program Files (x86)/World of Warcraft",
            home / "Games/world-of-warcraft/drive_c/Program Files (x86)/World of Warcraft",
            home / ".wine/drive_c/Program Files (x86)/World of Warcraft",
        ])

    found = []
    for root in roots:
        acc_dir = root / "_forever_" / "WTF" / "Account"
        if not acc_dir.is_dir():
            continue
        for child in sorted(acc_dir.iterdir()):
            if child.is_dir() and child.name != "SavedVariables" and (child / "SavedVariables").is_dir():
                found.append(str(child))
    return found


def load_config() -> tuple[dict, bool]:
    cfg = dict(DEFAULT_CONFIG)
    if CONFIG_PATH.exists():
        try:
            saved = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
            cfg.update(saved)
            return cfg, False
        except Exception as exc:
            print(f"[warn] Ignoring unreadable {CONFIG_PATH.name}: {exc}", flush=True)
    detected = detect_wow_accounts()
    if detected:
        cfg["wow_dir"] = detected[0]
    return cfg, True


def save_config(cfg: dict) -> dict:
    merged = dict(DEFAULT_CONFIG)
    merged.update(cfg)
    atomic_write_text(CONFIG_PATH, json.dumps(merged, indent=2))
    return merged
