# Goblin Dashboard

Zero-dependency Python 3 + shadcn-styled local dashboard that scans live **WoW: Forever** Auction House snapshots (`forever-ah.com`) and your local addon `SavedVariables` to generate a daily shopping list, crafting plan, raid-consume buy signals, and character gold/profession tracker.

## Features
- **Dynamic Craft & Shopping Plan:** Re-ranks learned recipes on every scan using live AH prices, NPC vendor savings, `5%` AH cut, and `< 5%` daily-volume safety caps.
- **Raid-Consume Watchlist:** Role presets (`Prot Warrior`, `Melee DPS`, `Caster DPS`, `Healer`) + custom items with `BUY NOW`, `BUY DIP`, `FAIR`, and `WAIT` signals.
- **Character Progress Tracking:** Reads local `Syndicator.lua` & `ForeverArtisan_*.lua` (optional) and records daily gold/level/skill snapshots in `history.json`.
- **4-Step Setup Wizard & Live Re-Scan:** Built-in localhost UI (`127.0.0.1`) with one-click folder detection and live re-scanning.

## Quick Start (Linux, Windows, macOS)
Requires **Python 3.10+** (standard library only, no `pip install`).

```bash
python3 ./scan.py --serve --open
```

- First launch opens the **4-step Setup Wizard** automatically.
- Prefer terminal setup? Run `python3 scan.py --setup`.
- Run unit tests: `python3 -m unittest discover -s tests -v`.

## Project Structure
- `scan.py` — Thin CLI entrypoint (`--serve`, `--setup`, one-off scan).
- `ah_scanner/` — Core Python package (`config.py`, `lua_parser.py`, `api.py`, `planner.py`, `renderer.py`, `server.py`).
- `web/` — Frontend sources (`template.html`, `styles.css`, `app.js`), bundled into standalone `report.html` at render time.
- `tests/` — Standard-library `unittest` suite.

## Privacy & Security
- **100% local:** Binds strictly to `127.0.0.1`, enforces same-origin checks on `POST` endpoints, and never uploads character/account data.
- **Git-safe:** `config.json`, `history.json`, and `report.html` are gitignored so personal character names, gold balances, and OS paths are never committed.
- **External requests:** Read-only `GET` requests to `https://forever-ah.com/v1/*` (market data), plus `cdn.tailwindcss.com` (UI styling) and `wow.zamimg.com` (Wowhead Forever item icons & tooltips).
