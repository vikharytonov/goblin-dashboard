import gzip
import json
import os
import re
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from ah_scanner import api, config, lua_parser, renderer, server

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

    def test_fetch_json_decompresses_gzip_and_uses_45s_timeout(self) -> None:
        raw_gz = gzip.compress(b'{"ok": true}')

        class FakeResp:
            headers = {"Content-Encoding": "gzip"}

            def read(self) -> bytes:
                return raw_gz

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

        captured = {}

        def fake_urlopen(req, timeout=None):
            captured["accept_encoding"] = req.get_header("Accept-encoding")
            captured["timeout"] = timeout
            return FakeResp()

        with mock.patch.object(api.urllib.request, "urlopen", side_effect=fake_urlopen):
            data = api.fetch_json("https://example.test/v1/test")
        self.assertEqual(data, {"ok": True})
        self.assertEqual(captured["accept_encoding"], "gzip")
        self.assertEqual(captured["timeout"], 45.0)

    def test_fetch_raid_consumes_skips_single_timed_out_item(self) -> None:
        good_resp = {
            "rows": [
                {
                    "item": {"item_id": 13452, "name": "Elixir of the Mongoose"},
                    "current": {"min_unit": 8800},
                    "stats": {"market_value": 10000, "trend_pct": 0.0, "sold_per_day": 500},
                }
            ]
        }

        def fake_fetch(url: str):
            if "Broken" in url:
                raise TimeoutError("timed out")
            return good_resp

        with mock.patch.object(api, "fetch_json", side_effect=fake_fetch):
            rows = api.fetch_raid_consumes(22, ["Broken Potion", "Elixir of the Mongoose"])
        self.assertEqual([r["name"] for r in rows], ["Elixir of the Mongoose"])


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

    def test_parse_syndicator_tracks_hidden_gold_flag(self) -> None:
        lua = """
SYNDICATOR_DATA = {
    ["Characters"] = {
        ["Visible-PvE"] = {
            ["money"] = 100000,
            ["details"] = { ["show"] = { ["gold"] = true } },
        },
        ["Hidden-PvE"] = {
            ["money"] = 500000,
            ["details"] = { ["show"] = { ["gold"] = false } },
        },
        ["Default-PvE"] = {
            ["money"] = 25000,
        },
    },
}
"""
        with tempfile.TemporaryDirectory() as tmp:
            sv = Path(tmp)
            (sv / "Syndicator.lua").write_text(lua, encoding="utf-8")
            chars = {c["name"]: c for c in lua_parser.parse_syndicator(sv)}
        self.assertTrue(chars["Visible"]["show_gold"])
        self.assertFalse(chars["Hidden"]["show_gold"])
        self.assertTrue(chars["Default"]["show_gold"])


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

    def test_run_scan_does_not_mutate_history_when_api_fails(self) -> None:
        lua = """
SYNDICATOR_DATA = {
    ["Characters"] = {
        ["Thrall-PvE"] = { ["money"] = 600000 },
    },
}
"""
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            sv = base / "acc" / "SavedVariables"
            sv.mkdir(parents=True)
            (sv / "Syndicator.lua").write_text(lua, encoding="utf-8")
            history_path = base / "history.json"
            original = json.dumps([{"date": "2026-12-15", "liquid_gold": 900000, "characters": {}}])
            history_path.write_text(original, encoding="utf-8")
            cfg = {"wow_dir": str(base / "acc"), "house_key": 22}
            with (
                mock.patch.object(server, "BASE_DIR", base),
                mock.patch.object(server, "fetch_all_crafting", side_effect=TimeoutError("timed out")),
            ):
                with self.assertRaises(TimeoutError):
                    server.run_scan(cfg, base / "report.html", needs_setup=False)
            self.assertEqual(history_path.read_text(encoding="utf-8"), original)

    def test_run_scan_excludes_hidden_gold_characters_from_liquid_gold(self) -> None:
        lua = """
SYNDICATOR_DATA = {
    ["Characters"] = {
        ["Main-PvE"] = {
            ["money"] = 100000,
            ["details"] = { ["show"] = { ["gold"] = true } },
        },
        ["BankAlt-PvE"] = {
            ["money"] = 500000,
            ["details"] = { ["show"] = { ["gold"] = false } },
        },
    },
}
"""
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            sv = base / "acc" / "SavedVariables"
            sv.mkdir(parents=True)
            (sv / "Syndicator.lua").write_text(lua, encoding="utf-8")
            cfg = {"wow_dir": str(base / "acc"), "house_key": 22}
            with (
                mock.patch.object(server, "BASE_DIR", base),
                mock.patch.object(server, "fetch_all_crafting", return_value=([], {"house_id": 114, "name": "PvE", "region": "eu"})),
                mock.patch.object(server, "fetch_raid_consumes", return_value=[]),
            ):
                payload = server.run_scan(cfg, base / "report.html", needs_setup=False)
            self.assertEqual(payload["summary"]["liquid_gold"], 100000)
            self.assertEqual(len(payload["characters"]), 2)

    def test_run_scan_reuses_ah_cache_when_snapshot_unchanged(self) -> None:
        lua = """
SYNDICATOR_DATA = {
    ["Characters"] = {
        ["Main-PvE"] = { ["money"] = 250000 },
    },
}
"""
        consumes_cfg = ["Elixir of the Mongoose"]
        cache_data = {
            "house_key": 22,
            "last_snapshot": "2026-12-15T18:00:00Z",
            "consumes_key": consumes_cfg,
            "house_meta": {"house_id": 114, "name": "PvE", "region": "eu", "last_snapshot": "2026-12-15T18:00:00Z"},
            "recipes": [],
            "consumes": [{"name": "Elixir of the Mongoose", "min": 8800, "mv": 10000, "signal": "BUY DIP"}],
        }
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            sv = base / "acc" / "SavedVariables"
            sv.mkdir(parents=True)
            (sv / "Syndicator.lua").write_text(lua, encoding="utf-8")
            (base / "ah_cache.json").write_text(json.dumps(cache_data), encoding="utf-8")
            cfg = {"wow_dir": str(base / "acc"), "house_key": 22, "consumes": consumes_cfg}
            with (
                mock.patch.object(server, "BASE_DIR", base),
                mock.patch.object(server, "fetch_houses", return_value=[{"house_key": 22, "last_snapshot": "2026-12-15T18:00:00Z"}]),
                mock.patch.object(server, "fetch_all_crafting", side_effect=AssertionError("should use cache")),
                mock.patch.object(server, "fetch_raid_consumes", side_effect=AssertionError("should use cache")),
            ):
                payload = server.run_scan(cfg, base / "report.html", needs_setup=False)
            self.assertEqual(payload["summary"]["liquid_gold"], 250000)
            self.assertEqual(len(payload["consumes"]), 1)
            self.assertFalse(payload["meta"]["ah_stale"])

    def test_run_scan_falls_back_to_ah_cache_on_api_outage(self) -> None:
        lua = """
SYNDICATOR_DATA = {
    ["Characters"] = {
        ["Main-PvE"] = { ["money"] = 300000 },
    },
}
"""
        consumes_cfg = ["Elixir of the Mongoose"]
        cache_data = {
            "house_key": 22,
            "last_snapshot": "2026-12-15T18:00:00Z",
            "consumes_key": consumes_cfg,
            "house_meta": {"house_id": 114, "name": "PvE", "region": "eu", "last_snapshot": "2026-12-15T18:00:00Z"},
            "recipes": [],
            "consumes": [{"name": "Elixir of the Mongoose", "min": 8800, "mv": 10000, "signal": "BUY DIP"}],
        }
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            sv = base / "acc" / "SavedVariables"
            sv.mkdir(parents=True)
            (sv / "Syndicator.lua").write_text(lua, encoding="utf-8")
            (base / "ah_cache.json").write_text(json.dumps(cache_data), encoding="utf-8")
            cfg = {"wow_dir": str(base / "acc"), "house_key": 22, "consumes": consumes_cfg}
            with (
                mock.patch.object(server, "BASE_DIR", base),
                mock.patch.object(server, "fetch_houses", side_effect=TimeoutError("503")),
                mock.patch.object(server, "fetch_all_crafting", side_effect=TimeoutError("timed out")),
            ):
                payload = server.run_scan(cfg, base / "report.html", needs_setup=False)
            self.assertEqual(payload["summary"]["liquid_gold"], 300000)
            self.assertTrue(payload["meta"]["ah_stale"])

    def test_run_scan_ignores_malformed_ah_cache_and_filters_fallback_consumes(self) -> None:
        lua = """
SYNDICATOR_DATA = {
    ["Characters"] = {
        ["Main-PvE"] = { ["money"] = 300000 },
    },
}
"""
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            sv = base / "acc" / "SavedVariables"
            sv.mkdir(parents=True)
            (sv / "Syndicator.lua").write_text(lua, encoding="utf-8")
            # Malformed cache (recipes: null) must be ignored cleanly
            (base / "ah_cache.json").write_text(json.dumps({
                "house_key": 22,
                "last_snapshot": "2026-12-15T18:00:00Z",
                "consumes_key": ["Elixir of the Mongoose"],
                "house_meta": None,
                "recipes": None,
                "consumes": [],
            }), encoding="utf-8")
            cfg = {"wow_dir": str(base / "acc"), "house_key": 22, "consumes": ["Elixir of the Mongoose"]}
            with (
                mock.patch.object(server, "BASE_DIR", base),
                mock.patch.object(server, "fetch_all_crafting", return_value=([], {"house_id": 114, "name": "PvE", "region": "eu", "last_snapshot": "2026-12-15T19:00:00Z"})),
                mock.patch.object(server, "fetch_raid_consumes", return_value=[]),
            ):
                payload = server.run_scan(cfg, base / "report.html", needs_setup=False)
            self.assertFalse(payload["meta"]["ah_stale"])

            # Valid cache with extra consumes: outage fallback filters to requested consumes_cfg
            (base / "ah_cache.json").write_text(json.dumps({
                "house_key": 22,
                "last_snapshot": "2026-12-15T19:00:00Z",
                "consumes_key": ["Elixir of the Mongoose", "Major Mana Potion"],
                "house_meta": {"house_id": 114, "name": "PvE", "region": "eu", "last_snapshot": "2026-12-15T19:00:00Z"},
                "recipes": [],
                "consumes": [
                    {"name": "Elixir of the Mongoose", "min": 8800, "mv": 10000, "signal": "BUY DIP"},
                    {"name": "Major Mana Potion", "min": 5000, "mv": 6000, "signal": "BUY DIP"},
                ],
            }), encoding="utf-8")
            with (
                mock.patch.object(server, "BASE_DIR", base),
                mock.patch.object(server, "fetch_houses", side_effect=TimeoutError("503")),
                mock.patch.object(server, "fetch_all_crafting", side_effect=TimeoutError("503")),
            ):
                payload2 = server.run_scan(cfg, base / "report.html", needs_setup=False)
            self.assertTrue(payload2["meta"]["ah_stale"])
            self.assertEqual([c["name"] for c in payload2["consumes"]], ["Elixir of the Mongoose"])

    def test_template_escapes_house_key_in_dropdown(self) -> None:
        html = renderer.build_html("{}")
        self.assertNotIn('value="${h.house_key}"', html)
        self.assertIn('value="${escAttr(h.house_key)}"', html)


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
