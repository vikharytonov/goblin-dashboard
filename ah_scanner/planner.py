"""Crafting batch planner, progression milestones, and gold history tracking."""

import json
import math
from datetime import datetime, timezone
from pathlib import Path

from ah_scanner.config import atomic_write_text

AH_CUT = 0.05

VENDOR_PRICES = {
    "Empty Vial": 4,
    "Leaded Vial": 40,
    "Crystal Vial": 500,
    "Mild Spices": 10,
    "Hot Spices": 40,
    "Soothing Spices": 160,
    "Refreshing Spring Water": 5,
    "Coarse Thread": 10,
    "Fine Thread": 100,
    "Silken Thread": 500,
    "Heavy Silken Thread": 2000,
    "Weak Flux": 100,
    "Strong Flux": 2000,
    "Coal": 500,
    "Wooden Stock": 200,
    "Heavy Stock": 2000,
}


def _resolve_reagent(
    name: str,
    rg_id,
    qty: float,
    raw_price,
    craftable_by_item: dict[str, list[tuple[dict, str]]],
    visited: frozenset[str],
    depth: int = 0,
) -> tuple[float, list[dict], float, list[dict], float] | None:
    """Resolve cheapest source (Vendor, AH, or learned sub-craft) for a reagent."""
    if qty <= 0 or (raw_price is None and name not in VENDOR_PRICES):
        ah_price = 0
    else:
        ah_price = int(raw_price) if raw_price is not None else 0

    buy_cost: float | None = None
    buy_reagents: list[dict] = []
    buy_vendor_savings = 0.0
    if name in VENDOR_PRICES and (ah_price <= 0 or VENDOR_PRICES[name] < ah_price):
        vprice = VENDOR_PRICES[name]
        buy_cost = vprice * qty
        buy_reagents = [{"item_id": rg_id, "name": name, "qty": qty, "price": vprice, "source": "Vendor", "ah_price": ah_price}]
        if ah_price > vprice:
            buy_vendor_savings = (ah_price - vprice) * qty
    elif ah_price > 0:
        buy_cost = ah_price * qty
        buy_reagents = [{"item_id": rg_id, "name": name, "qty": qty, "price": ah_price, "source": "AH"}]

    best_craft = None
    best_alt_craft: tuple[float, bool] | None = None
    key = name.lower()
    if depth < 2 and key in craftable_by_item and key not in visited:
        next_visited = visited | {key}
        for sub_recipe, sub_owner in craftable_by_item[key]:
            sub_reagents_in = sub_recipe.get("reagents") or []
            if not sub_reagents_in:
                continue
            crafted_qty = max(1.0, float(sub_recipe.get("crafted_quantity") or 1.0))
            scale = qty / crafted_qty
            sub_cost = 0.0
            sub_leaves: list[dict] = []
            sub_vsav = 0.0
            sub_steps: list[dict] = []
            sub_csav = 0.0
            ok = True
            for srg in sub_reagents_in:
                sname = srg.get("name", "")
                sqty = float(srg.get("quantity") or 0) * scale
                if sname.lower() in next_visited or sqty <= 0:
                    ok = False
                    break
                resolved = _resolve_reagent(
                    sname,
                    srg.get("item_id"),
                    sqty,
                    srg.get("unit_price"),
                    craftable_by_item,
                    next_visited,
                    depth + 1,
                )
                if resolved is None:
                    ok = False
                    break
                c_part, leaves_part, vs_part, steps_part, cs_part = resolved
                sub_cost += c_part
                sub_leaves.extend(leaves_part)
                sub_vsav += vs_part
                sub_steps.extend(steps_part)
                sub_csav += cs_part
            if not ok or sub_cost <= 0:
                continue
            is_smelt = sub_recipe.get("profession") == "Mining"
            if best_alt_craft is None or sub_cost < best_alt_craft[0]:
                best_alt_craft = (sub_cost, is_smelt)
            if buy_cost is not None and sub_cost >= buy_cost:
                continue
            direct_savings = (buy_cost - sub_cost) if buy_cost is not None else 0.0
            if buy_cost is not None and direct_savings > 0:
                craft_cmp = {
                    "action": "craft",
                    "is_smelt": is_smelt,
                    "target_name": name,
                    "alt_unit_cost": int(round(buy_cost / qty)) if qty else 0,
                    "diff_per_unit": int(round(direct_savings / qty)) if qty else 0,
                }
                for leaf in sub_leaves:
                    leaf.setdefault("buy_vs_craft", craft_cmp)
            step = {
                "name": name,
                "char": sub_owner,
                "profession": sub_recipe.get("profession", ""),
                "qty_per_craft": qty,
                "savings_per_craft": direct_savings,
            }
            candidate = (sub_cost, sub_leaves, sub_vsav, sub_steps + [step], sub_csav + direct_savings)
            if best_craft is None or candidate[0] < best_craft[0]:
                best_craft = candidate

    if best_craft is not None:
        return best_craft
    if buy_cost is not None:
        if best_alt_craft is not None and buy_reagents:
            alt_cost, alt_is_smelt = best_alt_craft
            buy_reagents[0]["buy_vs_craft"] = {
                "action": "buy",
                "is_smelt": alt_is_smelt,
                "target_name": name,
                "alt_unit_cost": int(round(alt_cost / qty)) if qty else 0,
                "diff_per_unit": int(round((alt_cost - buy_cost) / qty)) if qty else 0,
            }
        return (buy_cost, buy_reagents, buy_vendor_savings, [], 0.0)
    return None


def build_plan(
    characters: list[dict],
    recipes: list[dict],
    budget_cap: int,
    min_sold: float,
    max_crafts: int,
) -> tuple[list[dict], list[dict], dict]:
    learned_owner = {}
    for ch in characters:
        short = ch["name"].split()[-1]
        for prof, rset in ch["learned"].items():
            for rname in rset:
                learned_owner[(prof, rname)] = short

    has_learned_data = bool(learned_owner)
    craftable_by_item: dict[str, list[tuple[dict, str]]] = {}
    for r in recipes:
        if not r.get("reagents"):
            continue
        prof = r.get("profession", "")
        rname = r.get("recipe_name", "")
        owner = learned_owner.get((prof, rname.lower()))
        is_smelt = prof == "Mining" and rname.startswith("Smelt ")
        if has_learned_data and not owner and not is_smelt:
            continue
        item_name = ((r.get("item") or {}).get("name") or rname).strip()
        if not item_name:
            continue
        craftable_by_item.setdefault(item_name.lower(), []).append((r, owner or prof))

    candidates = []
    learned_total = 0
    skipped_low_sales = 0
    skipped_low_roi = 0
    skipped_incomplete_pricing = 0
    for r in recipes:
        if not r.get("complete"):
            continue
        prof = r.get("profession")
        rname = r.get("recipe_name", "")
        owner = learned_owner.get((prof, rname.lower()))
        if has_learned_data and not owner:
            continue
        if not has_learned_data:
            owner = prof
        learned_total += 1

        sold = float(r.get("sold_per_day") or 0)
        if sold < min_sold:
            skipped_low_sales += 1
            continue

        crafted_qty = max(1.0, float(r.get("crafted_quantity") or 1.0))
        unit_val = int(r.get("unit_value") or 0)
        revenue_net = int(round(unit_val * crafted_qty * (1.0 - AH_CUT)))

        eff_reagents = []
        subcrafts = []
        true_cost_f = 0.0
        vendor_savings_f = 0.0
        subcraft_savings_f = 0.0
        incomplete_pricing = False
        root_item = ((r.get("item") or {}).get("name") or rname).lower()
        root_visited = frozenset({root_item, rname.lower()})
        for rg in r.get("reagents", []):
            name = rg.get("name", "")
            rg_id = rg.get("item_id")
            qty = float(rg.get("quantity") or 0)
            resolved = _resolve_reagent(
                name,
                rg_id,
                qty,
                rg.get("unit_price"),
                craftable_by_item,
                root_visited,
                depth=0,
            )
            if resolved is None:
                incomplete_pricing = True
                break
            c_part, leaves_part, vs_part, steps_part, cs_part = resolved
            true_cost_f += c_part
            vendor_savings_f += vs_part
            subcraft_savings_f += cs_part
            eff_reagents.extend(leaves_part)
            subcrafts.extend(steps_part)

        true_cost = int(round(true_cost_f))
        vendor_savings_per_craft = int(round(vendor_savings_f))
        subcraft_savings_per_craft = int(round(subcraft_savings_f))

        if incomplete_pricing:
            skipped_incomplete_pricing += 1
            continue

        profit = revenue_net - true_cost
        if profit <= 100 or true_cost <= 0:
            skipped_low_roi += 1
            continue
        roi = profit / true_cost
        if roi < 0.15:
            skipped_low_roi += 1
            continue

        raw_vol_units = int(sold * 0.04)
        if raw_vol_units >= 60:
            max_units, batch_reason = 60, "Capped at 60 units/day so crafting & posting stays fast"
        elif raw_vol_units <= 10:
            max_units, batch_reason = 10, "Minimum safe batch (10 units)"
        else:
            max_units, batch_reason = raw_vol_units, f"Capped at ~4% of daily realm sales ({int(round(sold)):,}/d) to avoid undercut wars"

        raw_crafts = max_units / crafted_qty
        crafts_count = max(5, int(round(raw_crafts / 5.0) * 5)) if raw_crafts >= 5 else max(1, int(round(raw_crafts)))
        if crafts_count * true_cost > budget_cap * 0.45:
            crafts_count = max(1, int((budget_cap * 0.45) // true_cost))
            batch_reason = "Capped at 45% of daily budget to keep risk diversified"

        item_meta = r.get("item") or {}
        candidates.append({
            "item_id": item_meta.get("item_id"),
            "quality": item_meta.get("quality", "COMMON"),
            "item_class": item_meta.get("item_class", ""),
            "item_subclass": item_meta.get("item_subclass", ""),
            "item_level": item_meta.get("item_level", 0),
            "sell_price": item_meta.get("sell_price", 0),
            "char": owner,
            "profession": prof,
            "name": rname,
            "crafted_qty": crafted_qty,
            "crafts_count": crafts_count,
            "batch_reason": batch_reason,
            "unit_val": unit_val,
            "true_cost": true_cost,
            "profit_per_craft": profit,
            "vendor_savings_per_craft": vendor_savings_per_craft,
            "subcraft_savings_per_craft": subcraft_savings_per_craft,
            "subcrafts": subcrafts,
            "roi": roi,
            "sold": sold,
            "reagents": eff_reagents,
            "score": profit * min(sold, 2000) * min(roi, 2.0),
        })

    candidates.sort(key=lambda x: x["score"], reverse=True)

    selected = []
    spent = 0
    total_profit = 0
    total_vendor_savings = 0
    total_subcraft_savings = 0
    hit_budget_cap = False
    for c in candidates:
        if len(selected) >= max_crafts:
            break
        batch_cost = c["crafts_count"] * c["true_cost"]
        if spent + batch_cost > budget_cap:
            hit_budget_cap = True
            remaining = budget_cap - spent
            fit = int(remaining // c["true_cost"])
            if fit < 1:
                continue
            c["crafts_count"] = (fit // 5) * 5 if fit >= 5 else fit
            c["batch_reason"] = "Trimmed to fit remaining daily budget cap"
            batch_cost = c["crafts_count"] * c["true_cost"]

        spent += batch_cost
        batch_profit = c["crafts_count"] * c["profit_per_craft"]
        total_profit += batch_profit
        total_vendor_savings += c["crafts_count"] * c["vendor_savings_per_craft"]
        total_subcraft_savings += c["crafts_count"] * c["subcraft_savings_per_craft"]

        make_units = int(round(c["crafts_count"] * c["crafted_qty"]))
        stack_size = 20 if make_units >= 60 else (10 if make_units % 10 == 0 and c["profession"] == "Cooking" else 5)
        n_stacks = max(1, make_units // stack_size)
        break_even = int(math.ceil((c["true_cost"] / c["crafted_qty"]) / (1.0 - AH_CUT)))
        label = f"{c['name']} ({c['crafts_count']} crafts)" if c["crafted_qty"] > 1 else c["name"]
        stable_craft_id = f"craft:{c['item_id'] or c['name'].lower()}"

        selected.append({
            "id": stable_craft_id,
            "item_id": c["item_id"],
            "quality": c["quality"],
            "item_class": c["item_class"],
            "item_subclass": c["item_subclass"],
            "item_level": c["item_level"],
            "sell_price": c["sell_price"],
            "char": c["char"],
            "profession": c["profession"],
            "name": label,
            "raw_name": c["name"],
            "make_units": make_units,
            "batch_reason": c["batch_reason"],
            "stacks": f"{n_stacks} × {stack_size}",
            "target_sell": max(1, c["unit_val"] - 1),
            "break_even": break_even,
            "net_profit": batch_profit,
            "demand": f"{int(round(c['sold'])):,}/d",
            "reagents": c["reagents"],
            "subcrafts": [
                {
                    "name": sc["name"],
                    "char": sc["char"],
                    "profession": sc["profession"],
                    "qty": int(math.ceil(sc["qty_per_craft"] * c["crafts_count"])),
                    "savings": int(round(sc["savings_per_craft"] * c["crafts_count"])),
                }
                for sc in c["subcrafts"]
            ],
            "batch_reagents": [
                {"name": rg["name"], "qty": int(math.ceil(rg["qty"] * c["crafts_count"])), "price": rg["price"]}
                for rg in c["reagents"]
            ],
            "crafts_count": c["crafts_count"],
            "profit_per_craft": c["profit_per_craft"],
        })

    shop_map = {}
    for item in selected:
        for rg in item["reagents"]:
            key = rg["name"]
            qty = int(math.ceil(rg["qty"] * item["crafts_count"]))
            headroom = int((item["profit_per_craft"] * 0.5) / max(1, int(math.ceil(rg["qty"]))))
            recipe_max_buy = rg["price"] if rg["source"] == "Vendor" else max(
                rg["price"],
                min(int(rg["price"] * 1.35), rg["price"] + headroom),
            )
            if key not in shop_map:
                shop_map[key] = {
                    "item_id": rg.get("item_id"),
                    "name": key,
                    "qty": 0,
                    "source": rg["source"],
                    "current": rg["price"],
                    "max_buy": recipe_max_buy,
                    "spend": 0,
                    "used_for": set(),
                    "buy_vs_craft": rg.get("buy_vs_craft"),
                }
            else:
                shop_map[key]["max_buy"] = min(shop_map[key]["max_buy"], recipe_max_buy)
                if not shop_map[key].get("buy_vs_craft") and rg.get("buy_vs_craft"):
                    shop_map[key]["buy_vs_craft"] = rg["buy_vs_craft"]
            entry = shop_map[key]
            entry["qty"] += qty
            entry["spend"] += qty * rg["price"]
            entry["used_for"].add(item["raw_name"])

    shopping = []
    for entry in sorted(shop_map.values(), key=lambda x: (x["source"] == "Vendor", -x["spend"])):
        shopping.append({
            "id": f"shop:{entry.get('item_id') or entry['name'].lower()}",
            "item_id": entry.get("item_id"),
            "name": entry["name"],
            "qty": entry["qty"],
            "source": entry["source"],
            "current": entry["current"],
            "max_buy": entry["max_buy"],
            "spend": entry["spend"],
            "used_for": ", ".join(sorted(entry["used_for"])),
            "buy_vs_craft": entry.get("buy_vs_craft"),
        })

    crafts_out = [
        {k: v for k, v in item.items() if k not in ("reagents", "crafts_count", "profit_per_craft", "raw_name")}
        for item in selected
    ]
    unused_budget = max(0, budget_cap - spent)
    capped_by_max_crafts = not hit_budget_cap and len(selected) >= max_crafts and len(candidates) > max_crafts
    if hit_budget_cap:
        spend_reason = "Reached your daily budget cap — extra crafts were trimmed or skipped."
        spend_advice = "Raise Budget Cap (%) in Setup if you want to deploy more gold per day."
    elif capped_by_max_crafts:
        extra = len(candidates) - len(selected)
        spend_reason = (
            f"Stopped at Max Crafts ({max_crafts}) while capping each item at <=4% of daily sales "
            f"(max 60 units)."
        )
        spend_advice = f"{extra} more qualifying recipe(s) are ready — raise Max Crafts in Setup to deploy more gold."
    else:
        if len(selected) == 0:
            spend_reason = (
                f"No learned crafts currently meet your filters (>=15% ROI, >={int(min_sold)}/d sales) "
                f"with complete AH reagent pricing."
            )
        else:
            spend_reason = (
                f"All {len(selected)} qualifying learned crafts (>=15% ROI, >={int(min_sold)}/d sales) are "
                f"already at their safe daily cap (<=4% realm volume, max 60 units). "
                f"Budget cap is a ceiling, not a spend target."
            )
        parts = []
        if skipped_low_sales > 0:
            parts.append(f"{skipped_low_sales} below {int(min_sold)}/d sales")
        if skipped_low_roi > 0:
            parts.append(f"{skipped_low_roi} below 15% ROI")
        if skipped_incomplete_pricing > 0:
            parts.append(f"{skipped_incomplete_pricing} missing AH reagent prices")
        if parts:
            action = (
                "Lower Min Daily Sales in Setup or unlock higher-tier recipes to deploy more gold."
                if skipped_low_sales > 0
                else "Unlock higher-tier recipes or check back after the next AH snapshot to deploy more gold."
            )
            spend_advice = f"Skipped learned recipes: {', '.join(parts)}. {action}"
        else:
            spend_advice = "Unlock higher-tier recipes to deploy more gold."
    return shopping, crafts_out, {
        "total_spend": spent,
        "total_profit": total_profit,
        "vendor_savings": total_vendor_savings,
        "subcraft_savings": total_subcraft_savings,
        "roi_pct": int(round((total_profit / spent * 100) if spent else 0)),
        "spend_reason": spend_reason,
        "spend_advice": spend_advice,
        "filter_stats": {
            "learned_total": learned_total,
            "skipped_low_sales": skipped_low_sales,
            "skipped_low_roi": skipped_low_roi,
            "skipped_incomplete_pricing": skipped_incomplete_pricing,
            "qualifying_count": len(candidates),
            "selected_count": len(selected),
            "unused_budget": unused_budget,
            "hit_budget_cap": hit_budget_cap,
            "capped_by_max_crafts": capped_by_max_crafts,
        },
    }


def build_milestones(characters: list[dict]) -> list[dict]:
    """Dynamically build top gold-unlock milestones for whichever characters/professions exist."""
    milestones = []
    for ch in characters:
        profs = {p["name"]: p["skill"] for p in ch["professions"]}
        if "Alchemy" in profs and profs["Alchemy"] < 275:
            milestones.append({
                "priority": "Priority 1",
                "char": ch["name"],
                "title": "Alchemy 275 (Transmute: Arcanite)",
                "current": profs["Alchemy"],
                "target": 275,
                "reward": "Unlocks Transmute: Arcanite (48h CD) + Elixir of the Mongoose & Major Mana.",
            })
        if ch["level"] < 35 and "Alchemy" in profs:
            milestones.append({
                "priority": "Priority 2",
                "char": ch["name"],
                "title": "Character Level 35 (Artisan Cap)",
                "current": ch["level"],
                "target": 35,
                "reward": "Required to train Artisan Alchemy (225 → 300) for raid-tier flasks & elixirs.",
            })
        if "Cooking" in profs and profs["Cooking"] < 175:
            milestones.append({
                "priority": "Quick Win",
                "char": ch["name"],
                "title": "Cooking 175 (Goldthorn Tea)",
                "current": profs["Cooking"],
                "target": 175,
                "reward": "Unlocks Goldthorn Tea (+6s ea, 2,500+/day velocity).",
            })
        if "Engineering" in profs and profs["Engineering"] < 300:
            milestones.append({
                "priority": "Priority 3",
                "char": ch["name"],
                "title": "Engineering 300",
                "current": profs["Engineering"],
                "target": 300,
                "reward": "Unlocks high-volume ammo (Swiftfeather Arrow / Swiftstrike Shot) & Repair Bots.",
            })
    return milestones[:3]


def load_history_series(history_path: Path, limit: int = 30) -> list[dict]:
    if limit <= 0 or not history_path.exists():
        return []
    try:
        loaded = json.loads(history_path.read_text(encoding="utf-8"))
        if not isinstance(loaded, list):
            return []
    except Exception:
        return []
    points = []
    for entry in loaded:
        if not isinstance(entry, dict) or not entry.get("date"):
            continue
        raw_gold = entry.get("liquid_gold")
        try:
            gold_val = 0 if raw_gold is None else int(raw_gold)
        except (TypeError, ValueError):
            continue
        points.append({
            "date": str(entry["date"]),
            "ts": str(entry.get("ts") or ""),
            "liquid_gold": gold_val,
        })
    return points[-limit:]


def update_history(history_path: Path, characters: list[dict], liquid_gold: int) -> tuple[int | None, dict[str, int | None], int]:
    history = []
    if history_path.exists():
        try:
            loaded = json.loads(history_path.read_text(encoding="utf-8"))
            if isinstance(loaded, list):
                history = [e for e in loaded if isinstance(e, dict)]
            else:
                print(f"[warn] Ignoring non-list {history_path.name}", flush=True)
        except Exception as exc:
            print(f"[warn] Ignoring unreadable {history_path.name}: {exc}", flush=True)

    if not characters:
        return None, {}, len(history)

    now = datetime.now(timezone.utc)
    today = now.strftime("%Y-%m-%d")
    prev = history[-1] if history else None
    prev_gold = prev.get("liquid_gold") if prev else None
    gold_delta = (liquid_gold - int(prev_gold)) if isinstance(prev_gold, (int, float)) else None
    char_deltas = {}
    prev_chars = prev.get("characters", {}) if prev else {}
    for ch in characters:
        pc = prev_chars.get(ch["name"])
        char_deltas[ch["name"]] = (ch["money"] - pc["money"]) if pc else None

    snapshot = {
        "date": today,
        "ts": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "liquid_gold": liquid_gold,
        "characters": {
            ch["name"]: {
                "level": ch["level"],
                "money": ch["money"],
                "professions": {p["name"]: p["skill"] for p in ch["professions"]},
            }
            for ch in characters
        },
    }

    if prev and prev.get("date") == today and prev.get("liquid_gold") == liquid_gold:
        history[-1] = snapshot
    else:
        history.append(snapshot)
    atomic_write_text(history_path, json.dumps(history, indent=2))
    return gold_delta, char_deltas, len(history)
