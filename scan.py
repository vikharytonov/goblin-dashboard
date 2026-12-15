#!/usr/bin/env python3
"""CLI entrypoint for Goblin Dashboard (WoW: Forever AH Scanner)."""

import argparse
from pathlib import Path

from ah_scanner import (
    AH_CUT,
    API_BASE,
    BASE_DIR,
    CONFIG_PATH,
    DEFAULT_CONFIG,
    ROLE_PRESETS,
    VENDOR_PRICES,
    WEB_DIR,
    atomic_write_text,
    attach_professions,
    build_html,
    build_milestones,
    build_plan,
    detect_wow_accounts,
    encode_report_json,
    extract_lua_block,
    fetch_all_crafting,
    fetch_houses,
    fetch_json,
    fetch_raid_consumes,
    is_allowed_host,
    is_same_origin_post,
    load_config,
    open_in_browser,
    parse_syndicator,
    refresh_html_template,
    render_report,
    run_cli_setup,
    run_scan,
    save_config,
    serve_report,
    update_history,
    validate_wow_dir,
)


def main() -> None:
    parser = argparse.ArgumentParser(description="Scan WoW: Forever AH and generate Goblin Dashboard HTML report.")
    parser.add_argument("--setup", action="store_true", help="Run interactive CLI setup wizard and save config.json")
    parser.add_argument("--wow-dir", help="Override WoW _forever_/WTF/Account/<id>")
    parser.add_argument("--house", type=int, help="Override forever-ah.com house_key")
    parser.add_argument("--budget-pct", type=float, help="Override max fraction of liquid gold per batch")
    parser.add_argument("--min-sold", type=float, help="Override minimum daily sales velocity")
    parser.add_argument("--max-crafts", type=int, help="Override max crafts to include")
    parser.add_argument("--out", default=str(BASE_DIR / "report.html"), help="Output HTML file path")
    parser.add_argument("--open", action="store_true", help="Open report in default browser")
    parser.add_argument("--serve", action="store_true", help="Run local HTTP server with live UI Re-Scan & Setup screen")
    parser.add_argument("--port", type=int, default=8787, help="Port for --serve mode (default: 8787)")
    args = parser.parse_args()

    if args.setup:
        cfg = run_cli_setup()
        needs_setup = False
    else:
        cfg, needs_setup = load_config()

    if args.wow_dir:
        cfg["wow_dir"] = args.wow_dir
    if args.house is not None:
        cfg["house_key"] = args.house
    if args.budget_pct is not None:
        cfg["budget_pct"] = args.budget_pct
    if args.min_sold is not None:
        cfg["min_sold"] = args.min_sold
    if args.max_crafts is not None:
        cfg["max_crafts"] = args.max_crafts

    out_path = Path(args.out)
    if args.serve:
        serve_report(cfg, needs_setup, out_path, args.port, args.open)
        return

    run_scan(cfg, out_path, needs_setup=needs_setup)
    if args.open:
        open_in_browser(str(out_path))


if __name__ == "__main__":
    main()
