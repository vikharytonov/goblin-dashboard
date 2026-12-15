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


if __name__ == "__main__":
    unittest.main()
