"""Client for forever-ah.com market and crafting endpoints."""

import gzip
import json
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

API_BASE = "https://forever-ah.com/v1"


def fetch_json(url: str, retries: int = 3, timeout: float = 45.0):
    for attempt in range(retries):
        try:
            req = urllib.request.Request(
                url,
                headers={"User-Agent": "goblin-dashboard/1.1", "Accept-Encoding": "gzip"},
            )
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                raw = resp.read()
                if str(resp.headers.get("Content-Encoding", "")).lower() == "gzip":
                    raw = gzip.decompress(raw)
                return json.loads(raw.decode("utf-8"))
        except Exception as exc:
            if attempt == retries - 1:
                print(f"[warn] API request failed: {url} ({exc})", flush=True)
                raise
            time.sleep(2.0 * (attempt + 1))
    return {}


def fetch_houses() -> list[dict]:
    houses = fetch_json(f"{API_BASE}/houses")
    return [
        {
            "house_key": int(h["house_key"]),
            "house_id": int(h["house_id"]),
            "region": h["region"],
            "name": h["name"],
            "house_type": h["house_type"],
            "last_snapshot": h.get("last_snapshot"),
            "label": f"{h['region'].upper()} — {h['name']} (id:{h['house_id']}, key:{h['house_key']})",
        }
        for h in houses
    ]


def fetch_all_crafting(house_key: int) -> tuple[list[dict], dict]:
    first = fetch_json(f"{API_BASE}/houses/{house_key}/crafting?limit=200&offset=0")
    total = first.get("total", 0)
    rows = list(first.get("rows", []))
    offsets = list(range(200, total, 200))
    if offsets:
        with ThreadPoolExecutor(max_workers=2) as pool:
            futs = [
                pool.submit(fetch_json, f"{API_BASE}/houses/{house_key}/crafting?limit=200&offset={off}")
                for off in offsets
            ]
            for f in futs:
                rows.extend(f.result().get("rows", []))
    return rows, first.get("house", {})


def fetch_raid_consumes(house_key: int, consume_names: list[str], errors: list[str] | None = None) -> list[dict]:
    def query_one(name: str):
        try:
            d = fetch_json(f"{API_BASE}/houses/{house_key}/market?q={urllib.parse.quote(name)}&limit=25")
        except Exception as exc:
            print(f"[warn] Skipping raid consume '{name}' after API error: {exc}", flush=True)
            return None, name
        for row in d.get("rows", []):
            if row["item"]["name"].lower() == name.lower():
                cur = row.get("current") or {}
                st = row.get("stats") or {}
                mn = cur.get("min_unit") or 0
                mv = st.get("market_value") or mn
                trend = float(st.get("trend_pct") or 0.0)
                if mn <= 0:
                    signal, tone, note = "NO SUPPLY", "zinc", "No active AH listings"
                else:
                    diff_pct = ((mn - mv) / mv * 100.0) if mv else 0.0
                    if diff_pct <= -10.0 and trend > 5.0:
                        signal, tone, note = "BUY NOW", "amber", f"{abs(diff_pct):.0f}% below MV while trending up"
                    elif diff_pct <= -5.0:
                        signal, tone, note = "BUY DIP", "emerald", f"{abs(diff_pct):.0f}% below MV"
                    elif diff_pct >= 12.0:
                        signal, tone, note = "WAIT", "zinc", f"{diff_pct:.0f}% above MV"
                    else:
                        signal, tone, note = "FAIR", "zinc", "Buy as needed"
                return {
                    "item_id": row["item"].get("item_id"),
                    "quality": row["item"].get("quality", "COMMON"),
                    "item_class": row["item"].get("item_class", ""),
                    "item_subclass": row["item"].get("item_subclass", ""),
                    "item_level": row["item"].get("item_level", 0),
                    "sell_price": row["item"].get("sell_price", 0),
                    "name": row["item"]["name"],
                    "min": mn,
                    "mv": mv,
                    "trend": round(trend, 1),
                    "sold": f"{int(round(st.get('sold_per_day') or 0)):,}",
                    "signal": signal,
                    "tone": tone,
                    "note": note,
                }, None
        return None, None

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(query_one, consume_names))
    if errors is not None:
        errors.extend(err for _, err in results if err)
    return [row for row, _ in results if row]
