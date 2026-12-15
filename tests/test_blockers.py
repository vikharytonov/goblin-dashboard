import json
import os
import re
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from ah_scanner import api, config, lua_parser, renderer

ROOT = Path(__file__).resolve().parent.parent
WEB_DIR = ROOT / "web"


class TestRaidConsumesLogic(unittest.TestCase):
    def test_small_trend_pct_is_not_multiplied_by_100(self) -> None:
        fake_response = {
            "rows": [
                {
                    "item": {"item_id": 13452, "name": "Elixir of the Mongoose"},
                    "current": {"min_unit": 8800},
                    "stats": {"market_value": 10000, "trend_pct": 0.5, "sold_per_day": 500},
                }
            ]
        }
        with mock.patch.object(api, "fetch_json", return_value=fake_response):
            rows = api.fetch_raid_consumes(22, ["Elixir of the Mongoose"])
        self.assertEqual(len(rows), 1)
        self.assertAlmostEqual(rows[0]["trend"], 0.5, places=1)
        self.assertEqual(rows[0]["signal"], "BUY DIP")

    def test_zero_min_unit_returns_no_supply_instead_of_buy_signal(self) -> None:
        fake_response = {
            "rows": [
                {
                    "item": {"item_id": 13452, "name": "Elixir of the Mongoose"},
                    "current": {"min_unit": 0},
                    "stats": {"market_value": 10000, "trend_pct": 12.0, "sold_per_day": 500},
                }
            ]
        }
        with mock.patch.object(api, "fetch_json", return_value=fake_response):
            rows = api.fetch_raid_consumes(22, ["Elixir of the Mongoose"])
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["signal"], "NO SUPPLY")


class TestLuaParsing(unittest.TestCase):
    def test_extract_lua_block_ignores_braces_in_strings_and_comments(self) -> None:
        lua = '{\n  ["note"] = "hello } { world", -- comment with }\n  ["ok"] = 1,\n}'
        self.assertEqual(lua_parser.extract_lua_block(lua, 0), lua)

    def test_parse_syndicator_handles_guilds_before_characters_and_indentation(self) -> None:
        lua = """
SYNDICATOR_DATA = {
    ["Guilds"] = {
        ["TestGuild"] = {},
    },
    ["Characters"] = {
        ["Thrall-Everlook"] = {
            ["money"] = 123456,
            ["className"] = "SHAMAN",
            ["race"] = "Orc",
            ["faction"] = "Horde",
            ["bag"] = "|Hitem:1234::::::::60:",
        },
    },
}
"""
        with tempfile.TemporaryDirectory() as tmp:
            sv = Path(tmp)
            (sv / "Syndicator.lua").write_text(lua, encoding="utf-8")
            chars = lua_parser.parse_syndicator(sv)
        self.assertEqual(len(chars), 1)
        self.assertEqual(chars[0]["name"], "Thrall")
        self.assertEqual(chars[0]["money"], 123456)
        self.assertEqual(chars[0]["level"], 60)

    def test_attach_professions_matches_without_fishing_and_ignores_recipe_r(self) -> None:
        alch_lua = """
ForeverArtisan_AlchemyDB = {
    ["Thrall-Everlook"] = {
        ["recipes"] = {
            ["Elixir of the Mongoose"] = {
                ["r"] = 999,
                ["learned"] = true,
            },
        },
        ["skill"] = 275,
        ["skillMax"] = 300,
    },
}
"""
        with tempfile.TemporaryDirectory() as tmp:
            sv = Path(tmp)
            (sv / "ForeverArtisan_Alchemy.lua").write_text(alch_lua, encoding="utf-8")
            chars = [{
                "key": "Thrall-Everlook",
                "name": "Thrall",
                "equipped_ids": set(),
                "guid": None,
                "professions": [],
                "learned": {},
            }]
            lua_parser.attach_professions(sv, chars)
        self.assertEqual(chars[0]["professions"], [{"name": "Alchemy", "skill": 275, "max": 300}])
        self.assertIn("elixir of the mongoose", chars[0]["learned"].get("Alchemy", set()))


class TestServerSecurityAndAtomicWrites(unittest.TestCase):
    def test_host_validation_blocks_dns_rebinding(self) -> None:
        self.assertTrue(config.is_allowed_host("127.0.0.1:8787", 8787))
        self.assertTrue(config.is_allowed_host("localhost:8787", 8787))
        self.assertFalse(config.is_allowed_host("evil.attacker.com:8787", 8787))
        self.assertFalse(config.is_allowed_host("", 8787))

    def test_post_same_origin_requires_origin_or_sec_fetch_site(self) -> None:
        self.assertFalse(config.is_same_origin_post(None, None, 8787))
        self.assertFalse(config.is_same_origin_post("http://evil.com", None, 8787))
        self.assertTrue(config.is_same_origin_post("http://127.0.0.1:8787", None, 8787))
        self.assertTrue(config.is_same_origin_post(None, "same-origin", 8787))

    def test_validate_wow_dir_rejects_unc_and_null(self) -> None:
        ok, _ = config.validate_wow_dir(r"\\evil-smb\share")
        self.assertFalse(ok)
        ok_null, _ = config.validate_wow_dir("/tmp/foo\x00bar")
        self.assertFalse(ok_null)

    def test_atomic_write_text_replaces_file_cleanly(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / "out.json"
            config.atomic_write_text(target, '{"ok": true}')
            self.assertEqual(target.read_text(encoding="utf-8"), '{"ok": true}')
            self.assertEqual(os.listdir(tmp), ["out.json"])


class TestTemplateSecurity(unittest.TestCase):
    def test_esc_attr_escapes_single_quotes_and_no_inline_onchange(self) -> None:
        html = renderer.build_html("{}")
        self.assertNotIn('onchange="toggleCheck(', html)
        script = (WEB_DIR / "app.js").read_text(encoding="utf-8")
        m = re.search(r"function escAttr\(str\)\s*\{.*?\}", script, re.S)
        self.assertIsNotNone(m)
        probe = f"{m.group(0)}\nconsole.log(escAttr(\"a'b\\\"<>&\"));"
        res = subprocess.run(["node", "-e", probe], capture_output=True, text=True, check=True)
        self.assertEqual(res.stdout.strip(), "a&#39;b&quot;&lt;&gt;&amp;")

    def test_template_escapes_dynamic_html_interpolations(self) -> None:
        html = renderer.build_html("{}")
        self.assertNotIn("${m.snapshot_ts}", html)
        self.assertNotIn("${p.name}", html)
        self.assertNotIn("${m.char}", html)
        self.assertNotIn("${m.title}", html)
        self.assertNotIn(">${m.reward}</p>", html)
        self.assertNotIn("${err.message}</span>", html)


if __name__ == "__main__":
    unittest.main()
