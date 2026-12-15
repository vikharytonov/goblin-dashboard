"""Goblin Dashboard (WoW: Forever AH Scanner) package."""

from ah_scanner.api import API_BASE, fetch_all_crafting, fetch_houses, fetch_json, fetch_raid_consumes
from ah_scanner.config import (
    BASE_DIR,
    CONFIG_PATH,
    DEFAULT_CONFIG,
    ROLE_PRESETS,
    WEB_DIR,
    atomic_write_text,
    detect_wow_accounts,
    is_allowed_host,
    is_same_origin_post,
    load_config,
    save_config,
    validate_wow_dir,
)
from ah_scanner.lua_parser import attach_professions, extract_lua_block, parse_syndicator
from ah_scanner.planner import AH_CUT, VENDOR_PRICES, build_milestones, build_plan, load_history_series, update_history
from ah_scanner.renderer import build_html, encode_report_json, refresh_html_template, render_report
from ah_scanner.server import open_in_browser, run_cli_setup, run_scan, serve_report

__all__ = [
    "AH_CUT",
    "API_BASE",
    "BASE_DIR",
    "CONFIG_PATH",
    "DEFAULT_CONFIG",
    "ROLE_PRESETS",
    "VENDOR_PRICES",
    "WEB_DIR",
    "atomic_write_text",
    "attach_professions",
    "build_html",
    "build_milestones",
    "build_plan",
    "detect_wow_accounts",
    "encode_report_json",
    "extract_lua_block",
    "fetch_all_crafting",
    "fetch_houses",
    "fetch_json",
    "fetch_raid_consumes",
    "is_allowed_host",
    "is_same_origin_post",
    "load_config",
    "load_history_series",
    "open_in_browser",
    "parse_syndicator",
    "refresh_html_template",
    "render_report",
    "run_cli_setup",
    "run_scan",
    "save_config",
    "serve_report",
    "update_history",
    "validate_wow_dir",
]
