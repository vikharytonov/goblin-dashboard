import json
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


if __name__ == "__main__":
    unittest.main()
