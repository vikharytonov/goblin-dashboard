"""Scan orchestration, CLI setup wizard, and local HTTP server."""

import json
import os
import platform
import subprocess
import threading
import time
import urllib.parse
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from ah_scanner.api import fetch_all_crafting, fetch_houses, fetch_raid_consumes
from ah_scanner.config import (
    BASE_DIR,
    CONFIG_PATH,
    DEFAULT_CONFIG,
    ROLE_PRESETS,
    atomic_write_text,
    detect_wow_accounts,
    is_allowed_host,
    is_same_origin_post,
    load_config,
    save_config,
    validate_wow_dir,
)
from ah_scanner.lua_parser import attach_professions, parse_syndicator
from ah_scanner.planner import build_milestones, build_plan, load_history_series, update_history
from ah_scanner.renderer import refresh_html_template, render_report


def _load_ah_cache(cache_path: Path, house_key: int) -> dict | None:
    if not cache_path.exists():
        return None
    try:
        data = json.loads(cache_path.read_text(encoding="utf-8"))
        if not isinstance(data, dict) or int(data.get("house_key", -1)) != house_key:
            return None
        recipes = data.get("recipes")
        house_meta = data.get("house_meta")
        consumes = data.get("consumes")
        consumes_key = data.get("consumes_key")
        if (
            not isinstance(recipes, list)
            or not all(isinstance(r, dict) for r in recipes)
            or not isinstance(house_meta, dict)
            or not isinstance(consumes, list)
            or not all(isinstance(c, dict) for c in consumes)
            or not isinstance(consumes_key, list)
        ):
            return None
        return data
    except Exception:
        return None


def _save_ah_cache(
    cache_path: Path,
    house_key: int,
    consumes_key: list[str],
    house_meta: dict,
    recipes: list[dict],
    consumes: list[dict],
    consumes_complete: bool = True,
) -> None:
    payload = {
        "house_key": house_key,
        "last_snapshot": house_meta.get("last_snapshot"),
        "consumes_key": list(consumes_key),
        "consumes_complete": consumes_complete,
        "house_meta": house_meta,
        "recipes": recipes,
        "consumes": consumes,
    }
    atomic_write_text(cache_path, json.dumps(payload))


def _fetch_ah_data(house_key: int, consumes_cfg: list[str], cache_path: Path) -> tuple[list[dict], dict, list[dict], bool]:
    cached = _load_ah_cache(cache_path, house_key)
    if (
        cached
        and cached.get("consumes_complete", True)
        and cached.get("consumes_key") == consumes_cfg
        and cached.get("last_snapshot")
    ):
        try:
            houses = fetch_houses()
            match = next((h for h in houses if int(h.get("house_key", -1)) == house_key), None)
            if match and match.get("last_snapshot") == cached["last_snapshot"]:
                print(f"AH snapshot unchanged ({cached['last_snapshot']}); using cached market data.", flush=True)
                return cached["recipes"], cached["house_meta"], cached["consumes"], False
        except Exception as exc:
            print(f"[warn] Snapshot check failed ({exc}); fetching live AH data.", flush=True)

    try:
        recipes, house_meta = fetch_all_crafting(house_key)
        consume_errors: list[str] = []
        consumes = fetch_raid_consumes(house_key, consumes_cfg, errors=consume_errors)
        _save_ah_cache(
            cache_path,
            house_key,
            consumes_cfg,
            house_meta,
            recipes,
            consumes,
            consumes_complete=len(consume_errors) == 0,
        )
        return recipes, house_meta, consumes, False
    except Exception as exc:
        if cached:
            print(f"[warn] AH API unavailable ({exc}); reusing cached snapshot {cached.get('last_snapshot')}.", flush=True)
            wanted = {n.lower() for n in consumes_cfg}
            filtered_consumes = [c for c in cached["consumes"] if str(c.get("name", "")).lower() in wanted]
            return cached["recipes"], cached["house_meta"], filtered_consumes, True
        raise


def run_scan(cfg: dict, out_path: Path, needs_setup: bool = False) -> dict:
    wow_dir = cfg.get("wow_dir", "")
    sv_dir = Path(wow_dir) / "SavedVariables" if wow_dir else Path("/nonexistent")
    characters = parse_syndicator(sv_dir)
    attach_professions(sv_dir, characters)
    liquid_gold = sum(c["money"] for c in characters if c.get("show_gold", True))
    budget_pct = float(cfg.get("budget_pct", DEFAULT_CONFIG["budget_pct"]))
    budget_cap = max(50000, int(liquid_gold * budget_pct)) if liquid_gold else 250000

    house_key = int(cfg.get("house_key", DEFAULT_CONFIG["house_key"]))
    consumes_cfg = list(cfg.get("consumes", ROLE_PRESETS["Prot Warrior"]))
    print(f"Loaded {len(characters)} characters ({liquid_gold // 10000}g {(liquid_gold % 10000) // 100}s liquid). Scanning house {house_key}...", flush=True)
    recipes, house_meta, consumes, ah_stale = _fetch_ah_data(house_key, consumes_cfg, BASE_DIR / "ah_cache.json")
    shopping, crafts, plan_totals = build_plan(
        characters,
        recipes,
        budget_cap,
        float(cfg.get("min_sold", DEFAULT_CONFIG["min_sold"])),
        int(cfg.get("max_crafts", DEFAULT_CONFIG["max_crafts"])),
    )
    milestones = build_milestones(characters)

    history_path = BASE_DIR / "history.json"
    if needs_setup:
        gold_delta, char_deltas, history_count = None, {}, 0
        history_series = []
    else:
        gold_delta, char_deltas, history_count = update_history(history_path, characters, liquid_gold)
        history_series = load_history_series(history_path, limit=30)

    now = datetime.now(timezone.utc)
    realm_label = cfg.get("realm_label") or f"{house_meta.get('region', 'eu').upper()} {house_meta.get('name', 'AH')}"
    payload = {
        "meta": {
            "realm_label": realm_label,
            "house_id": house_meta.get("house_id", 114),
            "house_key": house_key,
            "snapshot_ts": house_meta.get("last_snapshot", "unknown"),
            "generated_at": now.strftime("%Y-%m-%d %H:%M UTC"),
            "generated_iso": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "generated_date": now.strftime("%Y-%m-%d"),
            "history_count": history_count,
            "needs_setup": needs_setup,
            "ah_stale": ah_stale,
        },
        "summary": {
            "liquid_gold": liquid_gold,
            "gold_delta": gold_delta,
            "budget_cap": budget_cap,
            "budget_cap_pct": int(round(budget_pct * 100)),
            "budget_used_pct": int(round((plan_totals["total_spend"] / liquid_gold * 100) if liquid_gold else 0)),
            **plan_totals,
        },
        "shopping": shopping,
        "crafts": crafts,
        "consumes": consumes,
        "characters": [
            {
                "name": ch["name"],
                "race": ch["race"],
                "class_name": ch["class_name"],
                "level": ch["level"],
                "money": ch["money"],
                "gold_delta": char_deltas.get(ch["name"]),
                "professions": ch["professions"],
            }
            for ch in characters
        ],
        "milestones": milestones,
        "history": history_series,
    }

    render_report(payload, out_path)
    spend_g = plan_totals["total_spend"] / 10000
    profit_g = plan_totals["total_profit"] / 10000
    print(f"Report written: {out_path} | {len(crafts)} crafts | Spend: {spend_g:.2f}g | Est. Net Profit: +{profit_g:.2f}g/day", flush=True)
    return payload


def run_cli_setup() -> dict:
    print("=== Goblin Dashboard — Interactive Setup ===\n")
    cfg, _ = load_config()

    detected = detect_wow_accounts()
    if detected:
        print("Detected WoW _forever_ account folders:")
        for idx, p in enumerate(detected, 1):
            print(f"  [{idx}] {p}")
        choice = input("Select number or paste custom path [default: 1]: ").strip()
        if choice.isdigit() and 1 <= int(choice) <= len(detected):
            cfg["wow_dir"] = detected[int(choice) - 1]
        elif choice:
            cfg["wow_dir"] = choice
        else:
            cfg["wow_dir"] = detected[0]
    else:
        default_dir = cfg.get("wow_dir", "")
        cfg["wow_dir"] = input(f"Path to WoW _forever_/WTF/Account/<id> [{default_dir}]: ").strip() or default_dir

    print("\nFetching available auction houses from forever-ah.com...")
    try:
        houses = fetch_houses()
        real_houses = [h for h in houses if h["region"] in ("eu", "us")]
        for h in real_houses[:20]:
            print(f"  key={h['house_key']:2d} | {h['label']}")
    except Exception as exc:
        print(f"  (Could not list houses: {exc})")

    hk = input(f"Enter house_key [default: {cfg['house_key']}]: ").strip()
    if hk.isdigit():
        cfg["house_key"] = int(hk)
    lbl = input(f"Realm label for report header [default: {cfg['realm_label']}]: ").strip()
    if lbl:
        cfg["realm_label"] = lbl

    roles = list(ROLE_PRESETS.keys())
    print("\nRaid Consume Watchlist Presets:")
    for idx, r in enumerate(roles, 1):
        print(f"  [{idx}] {r}: {', '.join(ROLE_PRESETS[r])}")
    rchoice = input("Pick preset number [default: 1]: ").strip()
    if rchoice.isdigit() and 1 <= int(rchoice) <= len(roles):
        role = roles[int(rchoice) - 1]
        cfg["role_preset"] = role
        cfg["consumes"] = list(ROLE_PRESETS[role])

    bp = input(f"Max % of liquid gold per daily batch [default: {int(cfg['budget_pct'] * 100)}]: ").strip()
    if bp.isdigit():
        cfg["budget_pct"] = max(0.05, min(0.80, int(bp) / 100.0))

    saved = save_config(cfg)
    print(f"\nSaved configuration to {CONFIG_PATH}\n")
    return saved


def open_in_browser(target: str) -> None:
    sys_name = platform.system()
    if sys_name == "Windows":
        os.startfile(target)  # type: ignore[attr-defined]
    elif sys_name == "Darwin":
        subprocess.Popen(["open", target], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    else:
        subprocess.Popen(["xdg-open", target], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def serve_report(cfg: dict, needs_setup: bool, out_path: Path, port: int, auto_open: bool) -> None:
    state = {"cfg": cfg, "needs_setup": needs_setup, "scan_started_at": None, "last_payload": None}
    if not out_path.exists():
        state["last_payload"] = run_scan(state["cfg"], out_path, needs_setup=state["needs_setup"])
    else:
        refresh_html_template(out_path)

    scan_lock = threading.Lock()
    state_lock = threading.Lock()
    houses_cache = {"data": None}

    class ReportHandler(BaseHTTPRequestHandler):
        def _send_security_headers(self) -> None:
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("X-Frame-Options", "DENY")
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header(
                "Content-Security-Policy",
                "default-src 'self'; "
                "script-src 'self' 'unsafe-inline' https://cdn.tailwindcss.com https://wow.zamimg.com; "
                "style-src 'self' 'unsafe-inline' https://wow.zamimg.com; "
                "img-src 'self' data: https://wow.zamimg.com; "
                "connect-src 'self' https://nether.wowhead.com https://wow.zamimg.com; "
                "frame-ancestors 'none'",
            )

        def _check_host(self) -> bool:
            if not is_allowed_host(self.headers.get("Host"), port):
                self._send_json(403, {"error": "Invalid Host header."})
                return False
            return True

        def _is_same_origin(self) -> bool:
            return is_same_origin_post(
                self.headers.get("Origin"),
                self.headers.get("Sec-Fetch-Site"),
                port,
            )

        def _send_json(self, status: int, body) -> None:
            raw = json.dumps(body).encode("utf-8")
            self.send_response(status)
            self._send_security_headers()
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def do_GET(self) -> None:
            if not self._check_host():
                return
            parsed = urllib.parse.urlparse(self.path)
            route = parsed.path
            if route in ("/", "/index.html", "/report.html"):
                html = out_path.read_bytes()
                self.send_response(200)
                self._send_security_headers()
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Cache-Control", "no-store")
                self.send_header("Content-Length", str(len(html)))
                self.end_headers()
                self.wfile.write(html)
                return
            if route == "/api/status":
                scanning = scan_lock.locked()
                with state_lock:
                    started = state["scan_started_at"]
                elapsed = int(time.time() - started) if (scanning and started) else 0
                self._send_json(200, {"scanning": scanning, "elapsed_sec": elapsed})
                return
            if route == "/api/report":
                with state_lock:
                    payload = state["last_payload"]
                if payload is not None:
                    self._send_json(200, payload)
                else:
                    self._send_json(404, {"error": "No in-memory report yet."})
                return
            if route == "/api/config":
                with state_lock:
                    cfg_copy = dict(state["cfg"])
                    setup_flag = state["needs_setup"]
                self._send_json(200, {
                    "config": cfg_copy,
                    "detected_accounts": detect_wow_accounts(),
                    "role_presets": ROLE_PRESETS,
                    "needs_setup": setup_flag,
                })
                return
            if route == "/api/detect":
                qs = urllib.parse.parse_qs(parsed.query)
                check_dir = (qs.get("dir") or [""])[0].strip()
                valid, _ = validate_wow_dir(check_dir)
                self._send_json(200, {
                    "detected_accounts": detect_wow_accounts(),
                    "valid": valid,
                })
                return
            if route == "/api/houses":
                try:
                    with state_lock:
                        cached = houses_cache["data"]
                    if cached is None:
                        fetched = fetch_houses()
                        with state_lock:
                            houses_cache["data"] = fetched
                            cached = fetched
                    self._send_json(200, {"houses": cached})
                except Exception as exc:
                    self._send_json(500, {"error": str(exc)})
                return
            self.send_error(404)

        def do_POST(self) -> None:
            if not self._check_host():
                return
            if not self._is_same_origin():
                self._send_json(403, {"error": "Cross-origin POST rejected."})
                return
            route = urllib.parse.urlparse(self.path).path

            if route == "/api/config":
                try:
                    length = int(self.headers.get("Content-Length", "0"))
                except ValueError:
                    self._send_json(400, {"error": "Invalid Content-Length header."})
                    return
                if length <= 0 or length > 65536:
                    self._send_json(413, {"error": "Invalid request payload size."})
                    return
                try:
                    incoming = json.loads(self.rfile.read(length).decode("utf-8"))
                    ok_dir, dir_or_err = validate_wow_dir(str(incoming.get("wow_dir", "")))
                    if not ok_dir:
                        self._send_json(400, {"error": dir_or_err})
                        return
                    consumes_raw = incoming.get("consumes", [])
                    if not isinstance(consumes_raw, list):
                        self._send_json(400, {"error": "consumes must be a list."})
                        return
                    role_preset = str(incoming.get("role_preset", "")).strip()
                    sanitized = {
                        "wow_dir": dir_or_err,
                        "house_key": max(1, int(incoming.get("house_key", 22))),
                        "realm_label": str(incoming.get("realm_label", "Goblin Dashboard")).strip()[:64] or "Goblin Dashboard",
                        "budget_pct": max(0.05, min(0.80, float(incoming.get("budget_pct", 0.25)))),
                        "min_sold": max(10.0, min(50000.0, float(incoming.get("min_sold", 100.0)))),
                        "max_crafts": max(1, min(20, int(incoming.get("max_crafts", 6)))),
                        "role_preset": role_preset if role_preset in ROLE_PRESETS else DEFAULT_CONFIG["role_preset"],
                        "consumes": [str(x).strip()[:80] for x in consumes_raw if str(x).strip()][:30],
                    }
                    saved = save_config(sanitized)
                    with state_lock:
                        state["cfg"] = saved
                        state["needs_setup"] = False
                    self._send_json(200, {"ok": True, "config": saved})
                except Exception as exc:
                    self._send_json(400, {"error": str(exc)})
                return

            if route != "/api/rescan":
                self.send_error(404)
                return
            if not scan_lock.acquire(blocking=False):
                self._send_json(409, {"error": "A scan is already in progress."})
                return
            with state_lock:
                state["scan_started_at"] = time.time()
                cfg_snapshot = dict(state["cfg"])
            try:
                payload = run_scan(cfg_snapshot, out_path, needs_setup=False)
                with state_lock:
                    state["last_payload"] = payload
                self._send_json(200, payload)
            except Exception as exc:
                self._send_json(500, {"error": str(exc)})
            finally:
                with state_lock:
                    state["scan_started_at"] = None
                scan_lock.release()

        def log_message(self, fmt: str, *msg_args) -> None:
            print(f"[http] {fmt % msg_args}", flush=True)

    url = f"http://127.0.0.1:{port}/"
    server = ThreadingHTTPServer(("127.0.0.1", port), ReportHandler)
    print(f"Serving Goblin Dashboard at {url} (Ctrl+C to stop)", flush=True)
    if auto_open:
        open_in_browser(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")
    finally:
        server.server_close()
