from dataclasses import dataclass, asdict
from typing import Any, Dict, List, Optional
from backend.analysis.item_combo_service import COMBO_DEFINITIONS


@dataclass
class FriesConfig:
    """Flexible configuration for Fries purchase and sales reconciliation (in grams)."""
    pack_weight_grams: float = 2500.0        # 1 pack = 2.5 kg = 2,500g
    individual_loaded_grams: float = 120.0   # Standard loaded quantity per individual plate
    individual_actual_grams: float = 100.0   # Actual accounted quantity per individual plate
    combo_grams: float = 120.0               # Fries quantity per combo portion


def _norm_combo_key(name: str) -> str:
    return " ".join(str(name or "").replace("<br>\n", " ").replace("\n", " ").lower().split())


_COMBO_FRIES_MAP: Dict[str, int] = {
    _norm_combo_key(k): int(v.get("items", {}).get("french fries", 0))
    for k, v in COMBO_DEFINITIONS.items()
}


def is_combo_item(item_name: str) -> bool:
    low = str(item_name or "").strip().lower()
    return low.startswith("(co)") or "combo" in low


def get_combo_fries_multiplier(item_name: str) -> int:
    """Return how many fries portions a combo item uses from COMBO_DEFINITIONS or name fallback."""
    if not is_combo_item(item_name):
        return 0
    key = _norm_combo_key(item_name)
    if key in _COMBO_FRIES_MAP:
        return _COMBO_FRIES_MAP[key]
    for def_key, mult in _COMBO_FRIES_MAP.items():
        if def_key in key or key in def_key:
            return mult
    if "fries" in key:
        return 1
    return 0


def is_individual_fries_item(item_name: str) -> bool:
    """Return True for individual fries menu items (not combos, not raw material purchase items)."""
    if is_combo_item(item_name):
        return False
    low = str(item_name or "").strip().lower()
    if "fries bag" in low:
        return False
    return "fries" in low


def is_fries_purchase_item(item_name: str) -> bool:
    """Return True for bulk french fries purchase items."""
    low = str(item_name or "").strip().lower()
    if "fries bag" in low:
        return False
    return "french fries" in low or low == "fries"


def calculate_outlet_fries(
    outlets: List[Dict[str, Any]],
    config: Optional[FriesConfig] = None,
) -> Dict[str, Any]:
    """
    Calculate per-outlet and grand-total Fries purchase, individual sales,
    combo consumption, remaining stock, and expected-vs-actual difference.
    """
    cfg = config or FriesConfig()
    rows: List[Dict[str, Any]] = []

    for o in outlets:
        outlet_name = str(o.get("outlet") or "").strip()
        if not outlet_name:
            continue

        purchased_packs = 0.0
        indiv_plates = 0.0
        combo_portions = 0.0

        for it in o.get("items") or []:
            name = str(it.get("name") or "").strip()
            if not name:
                continue

            p_packs = float(it.get("purchase_packs") or 0.0)
            if p_packs > 0 and is_fries_purchase_item(name):
                purchased_packs += p_packs

            if is_combo_item(name):
                mult = get_combo_fries_multiplier(name)
                if mult > 0:
                    c_qty = float(it.get("combo_sales") or it.get("sales_qty") or 0.0)
                    combo_portions += c_qty * mult
            elif is_individual_fries_item(name):
                s_qty = float(it.get("individual_sales") or it.get("sales_qty") or 0.0)
                indiv_plates += s_qty

        purchased_grams = round(purchased_packs * cfg.pack_weight_grams, 2)
        indiv_loaded_grams = round(indiv_plates * cfg.individual_loaded_grams, 2)
        indiv_actual_grams = round(indiv_plates * cfg.individual_actual_grams, 2)
        combo_grams = round(combo_portions * cfg.combo_grams, 2)

        total_actual_consumption_grams = round(indiv_actual_grams + combo_grams, 2)
        total_loaded_consumption_grams = round(indiv_loaded_grams + combo_grams, 2)

        remaining_stock_grams = round(purchased_grams - total_actual_consumption_grams, 2)
        remaining_stock_packs = round(
            remaining_stock_grams / cfg.pack_weight_grams, 2
        ) if cfg.pack_weight_grams > 0 else 0.0

        # Difference between expected (loaded) and actual consumption
        expected_vs_actual_diff_grams = round(
            total_loaded_consumption_grams - total_actual_consumption_grams, 2
        )

        rows.append({
            "outlet": outlet_name,
            "purchased_packs": round(purchased_packs, 2),
            "purchased_grams": purchased_grams,
            "individual_plates": round(indiv_plates, 2),
            "individual_loaded_grams": indiv_loaded_grams,
            "individual_actual_grams": indiv_actual_grams,
            "combo_portions": round(combo_portions, 2),
            "combo_grams": combo_grams,
            "total_consumption_grams": total_actual_consumption_grams,
            "total_loaded_grams": total_loaded_consumption_grams,
            "remaining_stock_grams": remaining_stock_grams,
            "remaining_stock_packs": remaining_stock_packs,
            "expected_vs_actual_diff_grams": expected_vs_actual_diff_grams,
        })

    totals = {
        "purchased_packs": round(sum(r["purchased_packs"] for r in rows), 2),
        "purchased_grams": round(sum(r["purchased_grams"] for r in rows), 2),
        "individual_plates": round(sum(r["individual_plates"] for r in rows), 2),
        "individual_loaded_grams": round(sum(r["individual_loaded_grams"] for r in rows), 2),
        "individual_actual_grams": round(sum(r["individual_actual_grams"] for r in rows), 2),
        "combo_portions": round(sum(r["combo_portions"] for r in rows), 2),
        "combo_grams": round(sum(r["combo_grams"] for r in rows), 2),
        "total_consumption_grams": round(sum(r["total_consumption_grams"] for r in rows), 2),
        "total_loaded_grams": round(sum(r["total_loaded_grams"] for r in rows), 2),
        "remaining_stock_grams": round(sum(r["remaining_stock_grams"] for r in rows), 2),
        "remaining_stock_packs": round(sum(r["remaining_stock_packs"] for r in rows), 2),
        "expected_vs_actual_diff_grams": round(sum(r["expected_vs_actual_diff_grams"] for r in rows), 2),
    }

    return {
        "config": asdict(cfg),
        "outlets": rows,
        "totals": totals,
    }
