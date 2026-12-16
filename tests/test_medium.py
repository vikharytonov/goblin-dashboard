import json
import re
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

from ah_scanner import planner, renderer

ROOT = Path(__file__).resolve().parent.parent


class TestCraftPlannerEdgeCases(unittest.TestCase):
    def _recipe(self, name, unit_value, reagents, sold=1000, crafted_qty=1, item_id=100):
        return {
            "complete": True,
            "profession": "Alchemy",
            "recipe_name": name,
            "sold_per_day": sold,
            "crafted_quantity": crafted_qty,
            "unit_value": unit_value,
            "item": {"item_id": item_id},
            "reagents": reagents,
        }

    def test_missing_or_zero_reagent_price_is_skipped_without_crashing(self) -> None:
        recipes = [
            self._recipe("Broken Potion", 10000, [{"name": "Ghost Herb", "quantity": 1, "unit_price": None}]),
            self._recipe("Zero Price Potion", 10000, [{"name": "Zero Herb", "quantity": 1, "unit_price": 0}]),
        ]
        shopping, crafts, totals = planner.build_plan([], recipes, budget_cap=500000, min_sold=100, max_crafts=6)
        self.assertEqual(crafts, [])
        self.assertEqual(shopping, [])
        self.assertEqual(totals["total_spend"], 0)

    def test_high_ticket_craft_and_high_yield_ammo_respect_min_1_craft(self) -> None:
        recipes = [
            # Expensive craft: cost=60000, budget_cap=300000 -> 45% = 135000 -> fits 2 crafts (not forced to 5)
            self._recipe("Expensive Flask", 90000, [{"name": "Black Lotus", "quantity": 1, "unit_price": 60000}], sold=200, crafted_qty=1, item_id=13510),
            # High-yield ammo: crafted_qty=200, sold=1000 -> 4% = 40 units -> should be 1 craft (200 units), not 5 crafts (1000 units)
            self._recipe("Thorium Shells", 50, [{"name": "Thorium Bar", "quantity": 2, "unit_price": 1500}], sold=1000, crafted_qty=200, item_id=15997),
        ]
        _, crafts, _ = planner.build_plan([], recipes, budget_cap=300000, min_sold=100, max_crafts=6)
        by_id = {c["item_id"]: c for c in crafts}
        self.assertIn(13510, by_id)
        self.assertEqual(by_id[13510]["make_units"], 2)
        self.assertIn(15997, by_id)
        self.assertEqual(by_id[15997]["make_units"], 200)

    def test_shared_reagent_max_buy_uses_minimum_ceiling_across_recipes(self) -> None:
        # Recipe A: high profit (huge headroom -> capped at 1.35x = 1350)
        # Recipe B: tight profit (20% ROI -> headroom = 100 -> max_buy = 1100)
        recipes = [
            self._recipe("High Margin", 5000, [{"name": "Shared Herb", "quantity": 1, "unit_price": 1000}], sold=1000, item_id=1),
            self._recipe("Tight Margin", 1264, [{"name": "Shared Herb", "quantity": 1, "unit_price": 1000}], sold=1000, item_id=2),
        ]
        shopping, crafts, _ = planner.build_plan([], recipes, budget_cap=500000, min_sold=100, max_crafts=6)
        self.assertEqual(len(crafts), 2)
        shared = next(s for s in shopping if s["name"] == "Shared Herb")
        self.assertLessEqual(shared["max_buy"], 1105)
        # Stable IDs rather than positional s1/c1
        self.assertTrue(shared["id"].startswith("shop:"))
        self.assertTrue(all(c["id"].startswith("craft:") for c in crafts))


class TestHistoryAndDefaultsSafety(unittest.TestCase):
    def test_update_history_skips_writing_when_no_characters(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            hpath = Path(tmp) / "history.json"
            delta, cdeltas, count = planner.update_history(hpath, [], 0)
            self.assertIsNone(delta)
            self.assertEqual(cdeltas, {})
            self.assertEqual(count, 0)
            self.assertFalse(hpath.exists())

    def test_update_history_handles_corrupted_json_gracefully(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            hpath = Path(tmp) / "history.json"
            hpath.write_text('{"not": "a list"}', encoding="utf-8")
            chars = [{"name": "Thrall", "level": 60, "money": 50000, "professions": []}]
            delta, _, count = planner.update_history(hpath, chars, 50000)
            self.assertIsNone(delta)
            self.assertEqual(count, 1)
            saved = json.loads(hpath.read_text(encoding="utf-8"))
            self.assertIsInstance(saved, list)


class TestTemplateMediumFixes(unittest.TestCase):
    def test_template_medium_hardening_and_a11y(self) -> None:
        html = renderer.build_html("{}")
        self.assertNotIn("c.name.endsWith(charName)", html)
        self.assertIn("role_preset:", html)
        self.assertIn("function readStoredJson(", html)
        self.assertIn('role="progressbar"', html)
        self.assertIn('aria-live="polite"', html)
        self.assertNotIn(".row-done { opacity: 0.48;", html)
        self.assertNotIn("setInterval(async", html)
        self.assertIn('id="budget-note"', html)
        self.assertIn('id="overview-bento"', html)
        self.assertIn("function renderOverview(", html)
        self.assertIn("function viewFromHash(", html)
        self.assertIn("hashchange", html)
        self.assertIn('id="overview-shop-left"', html)
        self.assertIn('id="overview-craft-left"', html)
        self.assertIn("requestAnimationFrame", html)
        self.assertIn("function getCraftAdjNet(", html)
        self.assertIn("No history yet", html)

    def test_load_history_series_handles_malformed_entries_and_nonpositive_limit(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            hpath = Path(tmp) / "history.json"
            hpath.write_text(json.dumps([
                {"date": "2026-12-12", "liquid_gold": 400000},
                {"date": "2026-12-13", "liquid_gold": "bad-num"},
                {"date": "2026-12-14", "liquid_gold": None},
                {"date": "2026-12-15", "liquid_gold": 600000},
            ]), encoding="utf-8")
            self.assertEqual(planner.load_history_series(hpath, limit=0), [])
            self.assertEqual(planner.load_history_series(hpath, limit=-5), [])
            series = planner.load_history_series(hpath, limit=14)
            self.assertEqual([p["date"] for p in series], ["2026-12-12", "2026-12-14", "2026-12-15"])
            self.assertEqual([p["liquid_gold"] for p in series], [400000, 0, 600000])

    def test_planner_copy_avoids_zero_count_glitches_and_tracks_incomplete_pricing(self) -> None:
        recipes = [
            {
                "complete": True,
                "profession": "Alchemy",
                "recipe_name": "Broken",
                "sold_per_day": 500,
                "crafted_quantity": 1,
                "unit_value": 2000,
                "item": {"item_id": 1},
                "reagents": [{"name": "Missing", "quantity": 1, "unit_price": None}],
            },
        ]
        _, crafts, totals = planner.build_plan([], recipes, budget_cap=500000, min_sold=100, max_crafts=6)
        self.assertEqual(crafts, [])
        self.assertEqual(totals["filter_stats"]["skipped_incomplete_pricing"], 1)
        self.assertNotIn("All 0 qualifying", totals["spend_reason"])
        self.assertNotIn("0 learned recipe", totals["spend_advice"])

    def test_planner_budget_cap_and_max_crafts_branches(self) -> None:
        recipes = [
            {
                "complete": True,
                "profession": "Alchemy",
                "recipe_name": f"Potion {i}",
                "sold_per_day": 1000,
                "crafted_quantity": 1,
                "unit_value": 5000,
                "item": {"item_id": 100 + i},
                "reagents": [{"name": f"Herb {i}", "quantity": 1, "unit_price": 2000}],
            }
            for i in range(4)
        ]
        # Capped by max_crafts=2 with huge budget
        _, crafts_mc, totals_mc = planner.build_plan([], recipes, budget_cap=5_000_000, min_sold=100, max_crafts=2)
        self.assertEqual(len(crafts_mc), 2)
        self.assertTrue(totals_mc["filter_stats"]["capped_by_max_crafts"])
        self.assertIn("2 more qualifying", totals_mc["spend_advice"])

        # Capped by tight budget_cap
        _, _, totals_bc = planner.build_plan([], recipes, budget_cap=100_000, min_sold=100, max_crafts=6)
        self.assertTrue(totals_bc["filter_stats"]["hit_budget_cap"])
        self.assertIn("Budget Cap", totals_bc["spend_advice"])

    def test_update_history_returns_recent_series(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            hpath = Path(tmp) / "history.json"
            hpath.write_text(json.dumps([
                {"date": "2026-12-13", "liquid_gold": 500000, "characters": {}},
                {"date": "2026-12-14", "liquid_gold": 700000, "characters": {}},
            ]), encoding="utf-8")
            chars = [{"name": "Thrall", "level": 60, "money": 850000, "professions": []}]
            series = planner.load_history_series(hpath, limit=14)
            self.assertEqual(len(series), 2)
            self.assertEqual(series[-1]["liquid_gold"], 700000)
            planner.update_history(hpath, chars, 850000)
            series_after = planner.load_history_series(hpath, limit=14)
            self.assertEqual(len(series_after), 3)
            self.assertEqual(series_after[-1]["liquid_gold"], 850000)

    def test_update_history_appends_every_scan_and_caps_stored_entries(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            hpath = Path(tmp) / "history.json"
            c1 = [{"name": "Thrall", "level": 60, "money": 500000, "professions": []}]
            d1, cd1, n1 = planner.update_history(hpath, c1, 500000)
            self.assertIsNone(d1)
            self.assertIsNone(cd1["Thrall"])
            self.assertEqual(n1, 1)

            d2, cd2, n2 = planner.update_history(hpath, c1, 500000)
            self.assertEqual(d2, 0)
            self.assertEqual(cd2["Thrall"], 0)
            self.assertEqual(n2, 2)

            c3 = [{"name": "Thrall", "level": 60, "money": 620000, "professions": []}]
            d3, cd3, n3 = planner.update_history(hpath, c3, 620000)
            self.assertEqual(d3, 120000)
            self.assertEqual(cd3["Thrall"], 120000)
            self.assertEqual(n3, 3)

            series = planner.load_history_series(hpath)
            self.assertEqual([p["liquid_gold"] for p in series], [500000, 500000, 620000])
            self.assertTrue(all(p.get("ts") for p in series))

            # Seed 505 entries and verify update_history enforces the 500-entry cap
            big = [{"date": "2026-12-15", "ts": f"2026-12-15T00:00:{i%60:02d}Z", "liquid_gold": i, "characters": {}} for i in range(505)]
            hpath.write_text(json.dumps(big), encoding="utf-8")
            _, _, capped_count = planner.update_history(hpath, c3, 620000)
            self.assertEqual(capped_count, 500)
            saved = json.loads(hpath.read_text(encoding="utf-8"))
            self.assertEqual(len(saved), 500)

    def test_history_guards_against_malformed_characters_and_booleans(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            hpath = Path(tmp) / "history.json"
            hpath.write_text(json.dumps([
                {"date": "2026-12-14", "liquid_gold": True, "characters": None},
                {"date": "2026-12-15", "liquid_gold": 500000, "characters": {"Thrall": {"money": True}}},
            ]), encoding="utf-8")
            series = planner.load_history_series(hpath)
            self.assertEqual([p["liquid_gold"] for p in series], [500000])
            chars = [{"name": "Thrall", "level": 60, "money": 600000, "professions": []}]
            gdelta, cdeltas, _ = planner.update_history(hpath, chars, 600000)
            self.assertEqual(gdelta, 100000)
            self.assertIsNone(cdeltas["Thrall"])

    def test_load_history_series_defaults_to_30_points(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            hpath = Path(tmp) / "history.json"
            entries = [
                {"date": "2026-12-15", "ts": f"2026-12-15T10:{i:02d}:00Z", "liquid_gold": 100000 + i * 1000}
                for i in range(35)
            ]
            hpath.write_text(json.dumps(entries), encoding="utf-8")
            series = planner.load_history_series(hpath)
            self.assertEqual(len(series), 30)
            self.assertEqual(series[0]["liquid_gold"], 105000)
            self.assertEqual(series[-1]["ts"], "2026-12-15T10:34:00Z")

    def test_planner_returns_filter_stats_and_unused_budget_advice(self) -> None:
        recipes = [
            # Qualifying recipe (small spend compared to 500k cap)
            {
                "complete": True,
                "profession": "Alchemy",
                "recipe_name": "Good Potion",
                "sold_per_day": 500,
                "crafted_quantity": 1,
                "unit_value": 2000,
                "item": {"item_id": 10},
                "reagents": [{"name": "Herb", "quantity": 1, "unit_price": 1000}],
            },
            # Skipped: low daily sales (< 100)
            {
                "complete": True,
                "profession": "Alchemy",
                "recipe_name": "Slow Potion",
                "sold_per_day": 20,
                "crafted_quantity": 1,
                "unit_value": 2000,
                "item": {"item_id": 11},
                "reagents": [{"name": "Herb", "quantity": 1, "unit_price": 1000}],
            },
            # Skipped: low ROI (< 15%)
            {
                "complete": True,
                "profession": "Alchemy",
                "recipe_name": "Low Margin Potion",
                "sold_per_day": 500,
                "crafted_quantity": 1,
                "unit_value": 1050,
                "item": {"item_id": 12},
                "reagents": [{"name": "Herb", "quantity": 1, "unit_price": 1000}],
            },
        ]
        _, crafts, totals = planner.build_plan([], recipes, budget_cap=500000, min_sold=100, max_crafts=6)
        self.assertEqual(len(crafts), 1)
        stats = totals["filter_stats"]
        self.assertEqual(stats["skipped_low_sales"], 1)
        self.assertEqual(stats["skipped_low_roi"], 1)
        self.assertGreater(stats["unused_budget"], 0)
        self.assertIn("Min Daily Sales", totals["spend_advice"])

    def test_craft_vs_buy_substitutes_cheaper_cross_character_subcraft(self) -> None:
        characters = [
            {
                "name": "Neru Ironhoof",
                "learned": {"Engineering": {"free action widget"}},
                "professions": [],
            },
            {
                "name": "Neru Ironblade",
                "learned": {"Alchemy": {"blackmouth oil"}},
                "professions": [],
            },
        ]
        recipes = [
            {
                "complete": True,
                "profession": "Engineering",
                "recipe_name": "Free Action Widget",
                "sold_per_day": 500,
                "crafted_quantity": 1,
                "unit_value": 2500,
                "item": {"item_id": 5001, "name": "Free Action Widget"},
                "reagents": [{"item_id": 6370, "name": "Blackmouth Oil", "quantity": 1, "unit_price": 2000}],
            },
            {
                "complete": True,
                "profession": "Alchemy",
                "recipe_name": "Blackmouth Oil",
                "sold_per_day": 10,
                "crafted_quantity": 1,
                "unit_value": 2000,
                "item": {"item_id": 6370, "name": "Blackmouth Oil"},
                "reagents": [
                    {"item_id": 6358, "name": "Oily Blackmouth", "quantity": 2, "unit_price": 400},
                    {"item_id": 3371, "name": "Empty Vial", "quantity": 1, "unit_price": 50},
                ],
            },
        ]
        shopping, crafts, totals = planner.build_plan(characters, recipes, budget_cap=500000, min_sold=100, max_crafts=6)
        self.assertEqual(len(crafts), 1)
        shop_names = {s["name"] for s in shopping}
        self.assertIn("Oily Blackmouth", shop_names)
        self.assertIn("Empty Vial", shop_names)
        self.assertNotIn("Blackmouth Oil", shop_names)
        self.assertEqual(len(crafts[0]["subcrafts"]), 1)
        self.assertEqual(crafts[0]["subcrafts"][0]["name"], "Blackmouth Oil")
        self.assertEqual(crafts[0]["subcrafts"][0]["char"], "Ironblade")
        self.assertGreater(crafts[0]["subcrafts"][0]["savings"], 0)
        self.assertGreater(totals["subcraft_savings"], 0)

    def test_craft_vs_buy_keeps_ah_buy_when_subcraft_is_more_expensive(self) -> None:
        characters = [
            {"name": "Neru Ironhoof", "learned": {"Engineering": {"cheap widget"}}, "professions": []},
            {"name": "Neru Ironblade", "learned": {"Alchemy": {"blackmouth oil"}}, "professions": []},
        ]
        recipes = [
            {
                "complete": True,
                "profession": "Engineering",
                "recipe_name": "Cheap Widget",
                "sold_per_day": 500,
                "crafted_quantity": 1,
                "unit_value": 2000,
                "item": {"item_id": 5002, "name": "Cheap Widget"},
                "reagents": [{"item_id": 6370, "name": "Blackmouth Oil", "quantity": 1, "unit_price": 500}],
            },
            {
                "complete": True,
                "profession": "Alchemy",
                "recipe_name": "Blackmouth Oil",
                "sold_per_day": 10,
                "crafted_quantity": 1,
                "unit_value": 500,
                "item": {"item_id": 6370, "name": "Blackmouth Oil"},
                "reagents": [{"item_id": 6358, "name": "Oily Blackmouth", "quantity": 2, "unit_price": 400}],
            },
        ]
        shopping, crafts, totals = planner.build_plan(characters, recipes, budget_cap=500000, min_sold=100, max_crafts=6)
        self.assertEqual([s["name"] for s in shopping], ["Blackmouth Oil"])
        self.assertEqual(crafts[0]["subcrafts"], [])
        self.assertEqual(totals["subcraft_savings"], 0)

    def test_craft_vs_buy_handles_cycles_and_unlearned_subcrafts(self) -> None:
        characters = [
            {"name": "Neru Ironhoof", "learned": {"Alchemy": {"alpha", "beta"}}, "professions": []},
        ]
        recipes = [
            {
                "complete": True,
                "profession": "Alchemy",
                "recipe_name": "Alpha",
                "sold_per_day": 500,
                "crafted_quantity": 1,
                "unit_value": 3000,
                "item": {"item_id": 6001, "name": "Alpha"},
                "reagents": [{"item_id": 6002, "name": "Beta", "quantity": 1, "unit_price": 1000}],
            },
            {
                "complete": True,
                "profession": "Alchemy",
                "recipe_name": "Beta",
                "sold_per_day": 500,
                "crafted_quantity": 1,
                "unit_value": 2500,
                "item": {"item_id": 6002, "name": "Beta"},
                "reagents": [{"item_id": 6001, "name": "Alpha", "quantity": 1, "unit_price": 900}],
            },
        ]
        _, crafts, totals = planner.build_plan(characters, recipes, budget_cap=500000, min_sold=100, max_crafts=6)
        self.assertGreaterEqual(len(crafts), 1)
        self.assertEqual(totals["subcraft_savings"], 0)

    def test_smelt_vs_buy_annotates_cheaper_ah_bar_on_shopping_list(self) -> None:
        characters = [
            {"name": "Neru Ironhoof", "learned": {"Blacksmithing": {"iron buckle"}}, "professions": []},
        ]
        recipes = [
            {
                "complete": True,
                "profession": "Blacksmithing",
                "recipe_name": "Iron Buckle",
                "sold_per_day": 500,
                "crafted_quantity": 1,
                "unit_value": 1200,
                "item": {"item_id": 7001, "name": "Iron Buckle"},
                "reagents": [{"item_id": 3575, "name": "Iron Bar", "quantity": 1, "unit_price": 418}],
            },
            {
                "complete": True,
                "profession": "Mining",
                "recipe_name": "Smelt Iron",
                "sold_per_day": 1000,
                "crafted_quantity": 1,
                "unit_value": 418,
                "item": {"item_id": 3575, "name": "Iron Bar"},
                "reagents": [{"item_id": 2772, "name": "Iron Ore", "quantity": 1, "unit_price": 433}],
            },
        ]
        shopping, crafts, _ = planner.build_plan(characters, recipes, budget_cap=500000, min_sold=100, max_crafts=6)
        self.assertEqual([s["name"] for s in shopping], ["Iron Bar"])
        cmp_info = shopping[0].get("buy_vs_craft")
        self.assertIsNotNone(cmp_info)
        self.assertEqual(cmp_info["action"], "buy")
        self.assertEqual(cmp_info["alt_unit_cost"], 433)
        self.assertEqual(cmp_info["diff_per_unit"], 15)
        self.assertEqual(crafts[0]["subcrafts"], [])

    def test_smelt_vs_buy_substitutes_cheaper_ore_and_annotates_shopping_list(self) -> None:
        characters = [
            {"name": "Neru Ironhoof", "learned": {"Engineering": {"thorium widget"}}, "professions": []},
        ]
        recipes = [
            {
                "complete": True,
                "profession": "Engineering",
                "recipe_name": "Thorium Widget",
                "sold_per_day": 500,
                "crafted_quantity": 1,
                "unit_value": 4000,
                "item": {"item_id": 7002, "name": "Thorium Widget"},
                "reagents": [{"item_id": 12359, "name": "Thorium Bar", "quantity": 1, "unit_price": 2133}],
            },
            {
                "complete": True,
                "profession": "Mining",
                "recipe_name": "Smelt Thorium",
                "sold_per_day": 1000,
                "crafted_quantity": 1,
                "unit_value": 2133,
                "item": {"item_id": 12359, "name": "Thorium Bar"},
                "reagents": [{"item_id": 10620, "name": "Thorium Ore", "quantity": 1, "unit_price": 1955}],
            },
        ]
        shopping, crafts, totals = planner.build_plan(characters, recipes, budget_cap=500000, min_sold=100, max_crafts=6)
        self.assertEqual([s["name"] for s in shopping], ["Thorium Ore"])
        cmp_info = shopping[0].get("buy_vs_craft")
        self.assertIsNotNone(cmp_info)
        self.assertEqual(cmp_info["action"], "craft")
        self.assertEqual(cmp_info["target_name"], "Thorium Bar")
        self.assertEqual(cmp_info["alt_unit_cost"], 2133)
        self.assertEqual(cmp_info["diff_per_unit"], 178)
        self.assertEqual(crafts[0]["subcrafts"][0]["name"], "Thorium Bar")
        self.assertGreater(totals["subcraft_savings"], 0)

    def test_fractional_subcraft_keeps_shopping_spend_equal_to_total_spend(self) -> None:
        characters = [
            {"name": "Neru Ironhoof", "learned": {"Engineering": {"bronze gadget"}}, "professions": []},
        ]
        recipes = [
            {
                "complete": True,
                "profession": "Engineering",
                "recipe_name": "Bronze Gadget",
                "sold_per_day": 150,
                "crafted_quantity": 1,
                "unit_value": 1500,
                "item": {"item_id": 8001, "name": "Bronze Gadget"},
                "reagents": [{"item_id": 2841, "name": "Bronze Bar", "quantity": 1, "unit_price": 400}],
            },
            {
                "complete": True,
                "profession": "Mining",
                "recipe_name": "Smelt Bronze",
                "sold_per_day": 1000,
                "crafted_quantity": 3,
                "unit_value": 400,
                "item": {"item_id": 2841, "name": "Bronze Bar"},
                "reagents": [
                    {"item_id": 2840, "name": "Copper Bar", "quantity": 1, "unit_price": 200},
                    {"item_id": 3576, "name": "Tin Bar", "quantity": 1, "unit_price": 200},
                ],
            },
        ]
        # 10 crafts * (1/3) = 3.33 -> ceils to 4 Copper + 4 Tin (spend=1600, not unrounded 1330)
        shopping, crafts, totals = planner.build_plan(characters, recipes, budget_cap=500000, min_sold=100, max_crafts=6)
        self.assertEqual(len(crafts), 1)
        self.assertEqual(sum(s["spend"] for s in shopping), totals["total_spend"])
        self.assertLessEqual(totals["total_spend"], 500000)

    def test_nested_two_level_subcraft_does_not_double_count_savings(self) -> None:
        characters = [
            {"name": "Neru Ironhoof", "learned": {"Engineering": {"mega bomb", "outer part", "inner part"}}, "professions": []},
        ]
        recipes = [
            {
                "complete": True,
                "profession": "Engineering",
                "recipe_name": "Mega Bomb",
                "sold_per_day": 500,
                "crafted_quantity": 1,
                "unit_value": 3000,
                "item": {"item_id": 8101, "name": "Mega Bomb"},
                "reagents": [{"item_id": 8102, "name": "Outer Part", "quantity": 1, "unit_price": 1000}],
            },
            {
                "complete": True,
                "profession": "Engineering",
                "recipe_name": "Outer Part",
                "sold_per_day": 10,
                "crafted_quantity": 1,
                "unit_value": 1000,
                "item": {"item_id": 8102, "name": "Outer Part"},
                "reagents": [{"item_id": 8103, "name": "Inner Part", "quantity": 1, "unit_price": 800}],
            },
            {
                "complete": True,
                "profession": "Engineering",
                "recipe_name": "Inner Part",
                "sold_per_day": 10,
                "crafted_quantity": 1,
                "unit_value": 800,
                "item": {"item_id": 8103, "name": "Inner Part"},
                "reagents": [{"item_id": 8104, "name": "Raw Ore", "quantity": 1, "unit_price": 500}],
            },
        ]
        _, crafts, totals = planner.build_plan(characters, recipes, budget_cap=500000, min_sold=100, max_crafts=6)
        self.assertEqual(len(crafts), 1)
        # Outer Part AH is 1000, Raw Ore is 500 -> max savings is 500 per craft, NEVER 800
        expected_max = 500 * crafts[0]["make_units"]
        self.assertEqual(totals["subcraft_savings"], expected_max)
        self.assertEqual(sum(sc["savings"] for sc in crafts[0]["subcrafts"]), expected_max)

    def test_multi_craft_shopping_preserves_distinct_buy_vs_craft_hints(self) -> None:
        characters = [
            {"name": "Neru Ironhoof", "learned": {"Engineering": {"item a", "item b"}}, "professions": []},
        ]
        recipes = [
            {
                "complete": True,
                "profession": "Engineering",
                "recipe_name": "Item A",
                "sold_per_day": 500,
                "crafted_quantity": 1,
                "unit_value": 4000,
                "item": {"item_id": 8201, "name": "Item A"},
                "reagents": [{"item_id": 12359, "name": "Thorium Bar", "quantity": 1, "unit_price": 2100}],
            },
            {
                "complete": True,
                "profession": "Engineering",
                "recipe_name": "Item B",
                "sold_per_day": 500,
                "crafted_quantity": 1,
                "unit_value": 4000,
                "item": {"item_id": 8202, "name": "Item B"},
                "reagents": [{"item_id": 12360, "name": "Heavy Thorium Bar", "quantity": 1, "unit_price": 2500}],
            },
            {
                "complete": True,
                "profession": "Mining",
                "recipe_name": "Smelt Thorium",
                "sold_per_day": 1000,
                "crafted_quantity": 1,
                "unit_value": 2100,
                "item": {"item_id": 12359, "name": "Thorium Bar"},
                "reagents": [{"item_id": 10620, "name": "Thorium Ore", "quantity": 1, "unit_price": 1900}],
            },
            {
                "complete": True,
                "profession": "Mining",
                "recipe_name": "Smelt Heavy Thorium",
                "sold_per_day": 1000,
                "crafted_quantity": 1,
                "unit_value": 2500,
                "item": {"item_id": 12360, "name": "Heavy Thorium Bar"},
                "reagents": [{"item_id": 10620, "name": "Thorium Ore", "quantity": 1, "unit_price": 1900}],
            },
        ]
        shopping, _, _ = planner.build_plan(characters, recipes, budget_cap=500000, min_sold=100, max_crafts=6)
        self.assertEqual(len(shopping), 1)
        hints = shopping[0].get("buy_vs_craft_list", [])
        self.assertEqual({h["target_name"] for h in hints}, {"Thorium Bar", "Heavy Thorium Bar"})

    def test_small_batch_skips_craft_when_ceiled_subcraft_turns_unprofitable(self) -> None:
        characters = [
            {"name": "Neru Ironhoof", "learned": {"Engineering": {"tight gadget"}}, "professions": []},
        ]
        recipes = [
            {
                "complete": True,
                "profession": "Engineering",
                "recipe_name": "Tight Gadget",
                "sold_per_day": 500,
                "crafted_quantity": 1,
                "unit_value": 1000,
                "item": {"item_id": 8301, "name": "Tight Gadget"},
                "reagents": [{"item_id": 2841, "name": "Bronze Bar", "quantity": 1, "unit_price": 800}],
            },
            {
                "complete": True,
                "profession": "Mining",
                "recipe_name": "Smelt Bronze",
                "sold_per_day": 1000,
                "crafted_quantity": 2,
                "unit_value": 800,
                "item": {"item_id": 2841, "name": "Bronze Bar"},
                "reagents": [
                    {"item_id": 2840, "name": "Copper Bar", "quantity": 1, "unit_price": 600},
                    {"item_id": 3576, "name": "Tin Bar", "quantity": 1, "unit_price": 600},
                ],
            },
        ]
        # Unrounded subcraft cost = 600 (< 800 AH), revenue_net = 950 (58% ROI),
        # but budget_cap=1500 trims to crafts_count=1 where ceiled batch_cost = 1200 > 950!
        shopping, crafts, totals = planner.build_plan(characters, recipes, budget_cap=1500, min_sold=100, max_crafts=6)
        self.assertEqual(crafts, [])
        self.assertEqual(shopping, [])
        self.assertEqual(totals["total_profit"], 0)

    def test_auctionator_export_ui_and_formatter(self) -> None:
        html = renderer.build_html("{}")
        self.assertIn('id="export-auctionator-btn"', html)
        self.assertIn('id="export-auctionator-label"', html)
        self.assertIn("function buildAuctionatorExport(", html)

        views_js = (ROOT / "web" / "views.js").read_text(encoding="utf-8")
        match = re.search(r"function buildAuctionatorExport\([\s\S]*?\n\}", views_js)
        self.assertIsNotNone(match, "buildAuctionatorExport function not found in web/views.js")

        if not shutil.which("node"):
            return

        node_script = (
            match.group(0)
            + """
const items = [
  { name: 'Dreamfoil', source: 'AH', qty: 20 },
  { name: 'Crystal Vial', source: 'Vendor', qty: 10 },
  { name: 'Mountain Silversage', source: 'AH', qty: 15 },
  { name: 'Thorium Bar', source: 'AH', qty: 40 },
  { name: 'Dreamfoil', source: 'AH', qty: 5 },
  { name: '  Weird^";Name\\n  ', source: 'AH', qty: 3 },
];
const farmed = { 'Mountain Silversage': true };
const out = {
  standard: buildAuctionatorExport(items, farmed),
  noQty: buildAuctionatorExport([{ name: 'Copper Bar', source: 'AH' }], null),
  infiniteQty: buildAuctionatorExport([{ name: 'Copper Bar', source: 'AH', qty: Infinity }], {}),
  customList: buildAuctionatorExport([{ name: 'Copper Bar', source: 'AH', qty: 12 }], {}, '  Raid^"List  '),
  blankList: buildAuctionatorExport([{ name: 'Copper Bar', source: 'AH', qty: 7 }], {}, '   '),
  allExcluded: buildAuctionatorExport(
    [{ name: 'Crystal Vial', source: 'Vendor', qty: 5 }, { name: 'Dreamfoil', source: 'AH', qty: 10 }],
    { Dreamfoil: true }
  ),
  empty: buildAuctionatorExport([], {}),
};
process.stdout.write(JSON.stringify(out));
"""
        )
        proc = subprocess.run(["node", "-e", node_script], capture_output=True, text=True, check=True)
        result = json.loads(proc.stdout)
        self.assertEqual(
            result["standard"],
            'Goblin Shopping^"Dreamfoil";;0;0;0;0;0;0;0;0;;#;;25^"Thorium Bar";;0;0;0;0;0;0;0;0;;#;;40^"WeirdName";;0;0;0;0;0;0;0;0;;#;;3',
        )
        self.assertEqual(result["noQty"], 'Goblin Shopping^"Copper Bar"')
        self.assertEqual(result["infiniteQty"], 'Goblin Shopping^"Copper Bar"')
        self.assertEqual(result["customList"], 'RaidList^"Copper Bar";;0;0;0;0;0;0;0;0;;#;;12')
        self.assertEqual(result["blankList"], 'Goblin Shopping^"Copper Bar";;0;0;0;0;0;0;0;0;;#;;7')
        self.assertEqual(result["allExcluded"], "")
        self.assertEqual(result["empty"], "")

    def test_three_level_subcraft_resolves_to_ore_without_mixing_bars(self) -> None:
        characters = [
            {
                "name": "Neru Ironhoof",
                "learned": {"Engineering": {"advanced target dummy", "bronze framework", "bronze tube"}},
                "professions": [],
            },
        ]
        recipes = [
            {
                "complete": True,
                "profession": "Engineering",
                "recipe_name": "Advanced Target Dummy",
                "sold_per_day": 500,
                "crafted_quantity": 1,
                "unit_value": 4000,
                "item": {"item_id": 4392, "name": "Advanced Target Dummy"},
                "reagents": [{"item_id": 4382, "name": "Bronze Framework", "quantity": 1, "unit_price": 1294}],
            },
            {
                "complete": True,
                "profession": "Engineering",
                "recipe_name": "Bronze Framework",
                "sold_per_day": 500,
                "crafted_quantity": 1,
                "unit_value": 1294,
                "item": {"item_id": 4382, "name": "Bronze Framework"},
                "reagents": [
                    {"item_id": 2841, "name": "Bronze Bar", "quantity": 2, "unit_price": 253},
                    {"item_id": 2592, "name": "Wool Cloth", "quantity": 1, "unit_price": 208},
                ],
            },
            {
                "complete": True,
                "profession": "Engineering",
                "recipe_name": "Bronze Tube",
                "sold_per_day": 500,
                "crafted_quantity": 1,
                "unit_value": 1500,
                "item": {"item_id": 4371, "name": "Bronze Tube"},
                "reagents": [{"item_id": 2841, "name": "Bronze Bar", "quantity": 2, "unit_price": 253}],
            },
            {
                "complete": True,
                "profession": "Mining",
                "recipe_name": "Smelt Bronze",
                "sold_per_day": 1000,
                "crafted_quantity": 2,
                "unit_value": 253,
                "item": {"item_id": 2841, "name": "Bronze Bar"},
                "reagents": [
                    {"item_id": 3576, "name": "Tin Bar", "quantity": 1, "unit_price": 226},
                    {"item_id": 2840, "name": "Copper Bar", "quantity": 1, "unit_price": 218},
                ],
            },
            {
                "complete": True,
                "profession": "Mining",
                "recipe_name": "Smelt Tin",
                "sold_per_day": 1000,
                "crafted_quantity": 1,
                "unit_value": 226,
                "item": {"item_id": 3576, "name": "Tin Bar"},
                "reagents": [{"item_id": 2771, "name": "Tin Ore", "quantity": 1, "unit_price": 216}],
            },
            {
                "complete": True,
                "profession": "Mining",
                "recipe_name": "Smelt Copper",
                "sold_per_day": 1000,
                "crafted_quantity": 1,
                "unit_value": 218,
                "item": {"item_id": 2840, "name": "Copper Bar"},
                "reagents": [{"item_id": 2770, "name": "Copper Ore", "quantity": 1, "unit_price": 212}],
            },
        ]
        shopping, crafts, _ = planner.build_plan(characters, recipes, budget_cap=500000, min_sold=100, max_crafts=6)
        shop_names = {s["name"] for s in shopping}
        self.assertIn("Tin Ore", shop_names)
        self.assertIn("Copper Ore", shop_names)
        self.assertNotIn("Tin Bar", shop_names)
        self.assertNotIn("Copper Bar", shop_names)
        self.assertNotIn("Bronze Bar", shop_names)

        dummy = next(c for c in crafts if c["item_id"] == 4392)
        # Buying Bronze Framework on AH = 1294; crafting via Tin Ore (216) + Copper Ore (212) + Wool Cloth (208) = 636 -> saves 658/craft
        self.assertEqual(sum(sc["savings"] for sc in dummy["subcrafts"]), 658 * dummy["make_units"])


if __name__ == "__main__":
    unittest.main()
