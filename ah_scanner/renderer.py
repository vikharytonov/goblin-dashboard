"""HTML report assembly from modular web/ sources."""

import json
import re
from pathlib import Path

from ah_scanner.config import WEB_DIR, atomic_write_text

JS_FILES = ("app.js", "overview.js", "views.js", "setup.js")
TEMPLATE_FILES = ("template.html", "styles.css", *JS_FILES)


def encode_report_json(payload: dict) -> str:
    return (
        json.dumps(payload)
        .replace("<", "\\u003c")
        .replace(">", "\\u003e")
        .replace("&", "\\u0026")
    )


def build_html(safe_json: str, web_dir: Path = WEB_DIR) -> str:
    template = (web_dir / "template.html").read_text(encoding="utf-8")
    styles = (web_dir / "styles.css").read_text(encoding="utf-8")
    app_js = "\n".join((web_dir / name).read_text(encoding="utf-8") for name in JS_FILES)
    return (
        template
        .replace("/*__INLINE_STYLES__*/", styles)
        .replace("/*__INLINE_APP_JS__*/", app_js)
        .replace("/*__REPORT_DATA__*/{}", safe_json)
    )


def render_report(payload: dict, out_path: Path, web_dir: Path = WEB_DIR) -> None:
    html = build_html(encode_report_json(payload), web_dir=web_dir)
    atomic_write_text(out_path, html)


def refresh_html_template(out_path: Path, web_dir: Path = WEB_DIR, force: bool = False) -> None:
    """Re-apply web/ sources to an existing report.html when any source is newer."""
    if not out_path.exists():
        return
    newest_mtime = max((web_dir / name).stat().st_mtime for name in TEMPLATE_FILES)
    if not force and newest_mtime <= out_path.stat().st_mtime:
        return
    old_html = out_path.read_text(encoding="utf-8", errors="ignore")
    m = re.search(r"window\.__REPORT_DATA__\s*=\s*(\{.*\});", old_html)
    if not m:
        return
    atomic_write_text(out_path, build_html(m.group(1), web_dir=web_dir))
