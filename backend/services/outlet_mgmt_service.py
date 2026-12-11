"""
Relational Restaurant / Outlet Management Service:
- Seeds Categories, Food Items, Variants, Raw Materials, and exact Recipes
  from the user's uploaded French Fries, Burger, Beverages, and Garlic Bread sheets.
- Parses and imports 'Location Wise Item Sales Report' CSV files without modifying
  original values or merging variants (Small, Big, Bigger stay strictly separate).
- Performs unit conversions (KG <-> Gram, Litre <-> ML, Piece) and calculates
  automatic ingredient consumption, making cost, remaining stock, and gross profit.
"""
from __future__ import annotations

import csv
import io
import json
import os
import re
from datetime import datetime
from typing import Any, Dict, List, Optional, Tuple
from sqlalchemy.orm import Session

from backend.matching import OutletMatcher, normalize_text
from backend.models import (
    Outlet,
    RmCategory,
    RmFoodItem,
    RmItemVariant,
    RmPurchase,
    RmRawMaterial,
    RmRecipe,
    RmRecipeIngredient,
    RmSale,
    RmStockTransaction,
    RmSupplier,
    RmWastage,
)

BASE_DIR = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DEFAULT_SALES_CSV = os.path.join(
    BASE_DIR, "sample_data", "Location Wise Item Sales Report 20-11-2026 16_42.csv"
)

# ---------------------------------------------------------------------------
# Unit Conversions
# ---------------------------------------------------------------------------

def normalize_unit(unit: str) -> str:
    u = (unit or "").strip().lower()
    if u in ("g", "gm", "gms", "gram", "grams"):
        return "Gram"
    if u in ("kg", "kgs", "kilogram", "kilograms"):
        return "KG"
    if u in ("ml", "millilitre", "milliliters"):
        return "ML"
    if u in ("l", "ltr", "litre", "litres", "liter", "liters"):
        return "Litre"
    return "Piece"


def convert_to_base(qty: float, unit: str) -> Tuple[float, str]:
    u = normalize_unit(unit)
    if u == "KG":
        return qty * 1000.0, "Gram"
    if u == "Gram":
        return qty, "Gram"
    if u == "Litre":
        return qty * 1000.0, "ML"
    if u == "ML":
        return qty, "ML"
    return qty, "Piece"


def format_base_qty(base_qty: float, base_unit: str) -> Dict[str, Any]:
    if base_unit == "Gram" and abs(base_qty) >= 1000.0:
        return {"qty": round(base_qty / 1000.0, 3), "unit": "KG", "display": f"{round(base_qty / 1000.0, 3):g} KG"}
    if base_unit == "ML" and abs(base_qty) >= 1000.0:
        return {"qty": round(base_qty / 1000.0, 3), "unit": "Litre", "display": f"{round(base_qty / 1000.0, 3):g} Litre"}
    return {"qty": round(base_qty, 3), "unit": base_unit, "display": f"{round(base_qty, 3):g} {base_unit}"}


# ---------------------------------------------------------------------------
# Exact Seed Data from User's Uploaded Recipe Excels
# ---------------------------------------------------------------------------

SEED_CATALOG: List[Dict[str, Any]] = [
    # 1. BEVERAGES
    {
        "category": "Beverages",
        "item": "Cold Coffee",
        "variants": [
            {
                "variant": "Small",
                "aliases": ["coffee 25", "cold coffee 25", "coffee 22", "small cold coffee", "small coffee"],
                "sale_price": 25.0,
                "ingredients": [
                    ("COFFEE GLASS", 1, "Piece"),
                    ("PAPER STRAW", 1, "Piece"),
                    ("COFFEE", 130, "ML"),
                ],
            },
            {
                "variant": "Big",
                "aliases": ["coffee 30", "cold coffee 30", "big cold coffee", "big coffee"],
                "sale_price": 30.0,
                "ingredients": [
                    ("COFFEE GLASS", 1, "Piece"),
                    ("PAPER STRAW", 1, "Piece"),
                    ("COFFEE", 130, "ML"),
                ],
            },
            {
                "variant": "Bigger",
                "aliases": ["coffee 35", "cold coffee 35", "bigger cold coffee", "bigger coffee"],
                "sale_price": 35.0,
                "ingredients": [
                    ("COFFEE GLASS", 1, "Piece"),
                    ("PAPER STRAW", 1, "Piece"),
                    ("COFFEE", 200, "ML"),
                ],
            },
        ],
    },
    {
        "category": "Beverages",
        "item": "Hot Coffee",
        "variants": [
            {
                "variant": "Standard",
                "aliases": ["hot coffee"],
                "sale_price": None,
                "ingredients": [
                    ("PAPPER GLASS", 1, "Piece"),
                    ("PAPER STRAW", 1, "Piece"),
                    ("COFFEE", 150, "Gram"),
                ],
            }
        ],
    },
    {
        "category": "Beverages",
        "item": "Cold Chocolate",
        "variants": [
            {
                "variant": "Small",
                "aliases": ["chocolate 29", "cold chocolate 29", "cold chocolate", "cold choclet"],
                "sale_price": 29.0,
                "ingredients": [
                    ("PAPPER GLASS", 1, "Piece"),
                    ("PAPER STRAW", 1, "Piece"),
                    ("CHOCOLATE", 150, "Gram"),
                ],
            },
            {
                "variant": "Bigger",
                "aliases": ["chocolate 45", "cold chocolate 45", "bigger cold chocolate"],
                "sale_price": 45.0,
                "ingredients": [
                    ("PAPPER GLASS", 1, "Piece"),
                    ("PAPER STRAW", 1, "Piece"),
                    ("CHOCOLATE", 150, "Gram"),
                ],
            },
        ],
    },
    {
        "category": "Beverages",
        "item": "Hot Chocolate",
        "variants": [
            {
                "variant": "Standard",
                "aliases": ["hot chocolate"],
                "sale_price": None,
                "ingredients": [
                    ("PAPPER GLASS", 1, "Piece"),
                    ("PAPER STRAW", 1, "Piece"),
                    ("CHOCOLATE", 150, "Gram"),
                ],
            }
        ],
    },
    {
        "category": "Beverages",
        "item": "Mango",
        "variants": [
            {
                "variant": "Standard",
                "aliases": ["mango", "mango shake", "mango flavored milk"],
                "sale_price": None,
                "ingredients": [
                    ("PAPPER GLASS", 1, "Piece"),
                    ("PAPER STRAW", 1, "Piece"),
                    ("MANGO", 150, "Gram"),
                ],
            }
        ],
    },
    {
        "category": "Beverages",
        "item": "Pineapple",
        "variants": [
            {
                "variant": "Standard",
                "aliases": ["pineapple", "pineapple shake", "pineapple milk"],
                "sale_price": None,
                "ingredients": [
                    ("PAPPER GLASS", 1, "Piece"),
                    ("PAPER STRAW", 1, "Piece"),
                    ("PINEAPPLE", 150, "Gram"),
                ],
            }
        ],
    },
    {
        "category": "Beverages",
        "item": "Rose Shake",
        "variants": [
            {
                "variant": "Standard",
                "aliases": ["rose shake", "rose milk"],
                "sale_price": None,
                "ingredients": [
                    ("PAPPER GLASS", 1, "Piece"),
                    ("PAPER STRAW", 1, "Piece"),
                    ("ROSE MILK", 150, "Gram"),
                ],
            }
        ],
    },

    # 2. BURGERS (12 exact recipes from Burger Excel)
    {
        "category": "Burgers",
        "item": "Schezwan Chutney Burger",
        "variants": [
            {
                "variant": "Standard",
                "aliases": ["schezwan chutney burger", "schezwan burger"],
                "sale_price": 50.0,
                "ingredients": [
                    ("BROWN BUN", 1, "Piece"),
                    ("VEG TIKKI", 1, "Piece"),
                    ("SCHEZWAN CHUTNEY", 20, "Gram"),
                    ("WHITE MAYO", 10, "Gram"),
                    ("CHOP ONION", 10, "Gram"),
                    ("OIL", 10, "ML"),
                ],
            }
        ],
    },
    {
        "category": "Burgers",
        "item": "Cheesy Tangy Burger",
        "variants": [
            {
                "variant": "Standard",
                "aliases": ["cheesy tangy burger", "cheezy tangy buger", "veg cheesy burger"],
                "sale_price": 40.0,
                "ingredients": [
                    ("BROWN BUN", 1, "Piece"),
                    ("VEG TIKKI", 1, "Piece"),
                    ("TOM MAYO", 20, "Gram"),
                    ("CHEESY SPREAD", 10, "Gram"),
                    ("CHOP ONION", 10, "Gram"),
                    ("OIL", 10, "ML"),
                ],
            }
        ],
    },
    {
        "category": "Burgers",
        "item": "Simple Veg Burger",
        "variants": [
            {
                "variant": "Standard",
                "aliases": ["veg burger", "simple veg burger", "simply veg burger"],
                "sale_price": 30.0,
                "ingredients": [
                    ("BROWN BUN", 1, "Piece"),
                    ("VEG TIKKI", 1, "Piece"),
                    ("WHITE MAYO", 20, "Gram"),
                    ("CHOP ONION", 10, "Gram"),
                    ("OIL", 10, "ML"),
                ],
            }
        ],
    },
    {
        "category": "Burgers",
        "item": "Flavored Tandoori Burger",
        "variants": [
            {
                "variant": "Standard",
                "aliases": ["flavored tandoori burger", "tandoori veg burger"],
                "sale_price": 40.0,
                "ingredients": [
                    ("BROWN BUN", 1, "Piece"),
                    ("VEG TIKKI", 1, "Piece"),
                    ("TANDOORI MAYO", 10, "Gram"),
                    ("CHOP ONION", 10, "Gram"),
                    ("OIL", 10, "ML"),
                ],
            }
        ],
    },
    {
        "category": "Burgers",
        "item": "Tangy Burger",
        "variants": [
            {
                "variant": "Standard",
                "aliases": ["tangy burger"],
                "sale_price": 30.0,
                "ingredients": [
                    ("BROWN BUN", 1, "Piece"),
                    ("VEG TIKKI", 1, "Piece"),
                    ("TOM MAYO", 20, "Gram"),
                    ("CHOP ONION", 10, "Gram"),
                    ("OIL", 10, "ML"),
                ],
            }
        ],
    },
    {
        "category": "Burgers",
        "item": "Chatpata Burger",
        "variants": [
            {
                "variant": "Standard",
                "aliases": ["chatpata burger"],
                "sale_price": 30.0,
                "ingredients": [
                    ("BROWN BUN", 1, "Piece"),
                    ("VEG TIKKI", 1, "Piece"),
                    ("CHATPATA MAYO", 20, "Gram"),
                    ("CHOP ONION", 10, "Gram"),
                    ("OIL", 10, "ML"),
                ],
            }
        ],
    },
    {
        "category": "Burgers",
        "item": "Flavored Peri Peri Burger",
        "variants": [
            {
                "variant": "Standard",
                "aliases": ["flavored peri peri burger", "peri peri veg burger"],
                "sale_price": 40.0,
                "ingredients": [
                    ("BROWN BUN", 1, "Piece"),
                    ("VEG TIKKI", 1, "Piece"),
                    ("PERI PERI MAYO", 20, "Gram"),
                    ("CHOP ONION", 10, "Gram"),
                    ("OIL", 10, "ML"),
                ],
            }
        ],
    },
    {
        "category": "Burgers",
        "item": "Cheesy Chatpata Burger",
        "variants": [
            {
                "variant": "Standard",
                "aliases": ["cheezy chatpata burger", "cheesy chatpata burger", "chatpata cheese burger"],
                "sale_price": 40.0,
                "ingredients": [
                    ("BROWN BUN", 1, "Piece"),
                    ("VEG TIKKI", 1, "Piece"),
                    ("CHATPATA MAYO", 20, "Gram"),
                    ("CHEESY SPREAD", 10, "Gram"),
                    ("CHOP ONION", 10, "Gram"),
                    ("OIL", 10, "ML"),
                ],
            }
        ],
    },
    {
        "category": "Burgers",
        "item": "Cheesy Peri Peri Burger",
        "variants": [
            {
                "variant": "Standard",
                "aliases": ["cheezy peri peri burger", "cheesy peri peri burger"],
                "sale_price": 50.0,
                "ingredients": [
                    ("BROWN BUN", 1, "Piece"),
                    ("VEG TIKKI", 1, "Piece"),
                    ("PERI PERI MAYO", 20, "Gram"),
                    ("CHEESY SPREAD", 10, "Gram"),
                    ("CHOP ONION", 10, "Gram"),
                    ("OIL", 10, "ML"),
                ],
            }
        ],
    },
    {
        "category": "Burgers",
        "item": "Cheesy Tandoori Burger",
        "variants": [
            {
                "variant": "Standard",
                "aliases": ["cheezy tandoori burger", "cheesy tandoori burger"],
                "sale_price": 50.0,
                "ingredients": [
                    ("BROWN BUN", 1, "Piece"),
                    ("VEG TIKKI", 1, "Piece"),
                    ("TANDOORI MAYO", 20, "Gram"),
                    ("CHEESY SPREAD", 10, "Gram"),
                    ("CHOP ONION", 10, "Gram"),
                    ("OIL", 10, "ML"),
                ],
            }
        ],
    },
    {
        "category": "Burgers",
        "item": "Green Twister Burger",
        "variants": [
            {
                "variant": "Standard",
                "aliases": ["green twister burger", "green inferno burger"],
                "sale_price": 50.0,
                "ingredients": [
                    ("BROWN BUN", 1, "Piece"),
                    ("VEG TIKKI", 1, "Piece"),
                    ("GREEN CHUTNEY", 10, "Gram"),
                    ("WHITE MAYO", 10, "Gram"),
                    ("CHOP ONION", 10, "Gram"),
                    ("OIL", 10, "ML"),
                ],
            }
        ],
    },
    {
        "category": "Burgers",
        "item": "Cheesy Schezwan Chutney Burger",
        "variants": [
            {
                "variant": "Standard",
                "aliases": [
                    "cheezy schewan chutney burger",
                    "cheesy schezwan chutney burger",
                    "cheezy schezwan chutney",
                ],
                "sale_price": 60.0,
                "ingredients": [
                    ("BROWN BUN", 1, "Piece"),
                    ("VEG TIKKI", 1, "Piece"),
                    ("SCHEZWAN CHUTNEY", 20, "Gram"),
                    ("CHEESY SPREAD", 10, "Gram"),
                    ("CHOP ONION", 10, "Gram"),
                    ("OIL", 10, "ML"),
                ],
            }
        ],
    },

    # 3. FRENCH FRIES (exact from French Fries Excel)
    {
        "category": "French Fries",
        "item": "Peri Peri Fries",
        "variants": [
            {
                "variant": "Standard",
                "aliases": ["peri peri fries", "peri peri french fries"],
                "sale_price": None,
                "ingredients": [
                    ("FROZEN FRIES", 20, "Gram"),
                    ("PERI PERI MASALA", 3, "Gram"),
                    ("OIL", 50, "Gram"),
                ],
            }
        ],
    },
    {
        "category": "French Fries",
        "item": "Salted Fries",
        "variants": [
            {
                "variant": "Standard",
                "aliases": ["salted fries", "french fries", "fries"],
                "sale_price": None,
                "ingredients": [
                    ("FROZEN FRIES", 100, "Gram"),
                    ("OIL", 50, "Gram"),
                ],
            }
        ],
    },

    # 4. GARLIC BREAD (exact from Garlic Bread Excel)
    {
        "category": "Garlic Bread",
        "item": "Veg Cheese Garlic Bread",
        "variants": [
            {
                "variant": "Standard",
                "aliases": ["veg cheese garlic bread", "cheese garlic bread"],
                "sale_price": None,
                "ingredients": [
                    ("GARLIC BREAD", 3, "Piece"),
                    ("MOZZARELLA CHEESE", 7, "Gram"),
                    ("CHOP ONION", 7, "Gram"),
                    ("CHOP CAPSICUM", 7, "Gram"),
                ],
            }
        ],
    },
    {
        "category": "Garlic Bread",
        "item": "Plain Garlic Bread",
        "variants": [
            {
                "variant": "Standard",
                "aliases": ["plain garlic bread", "garlic bread"],
                "sale_price": None,
                "ingredients": [
                    ("GARLIC BREAD", 3, "Piece"),
                    ("CHOP ONION", 7, "Gram"),
                    ("CHOP CAPSICUM", 7, "Gram"),
                    ("CORN", 7, "Gram"),
                ],
            }
        ],
    },

    # 5. PIZZA
    {
        "category": "Pizza",
        "item": "Margherita Pizza",
        "variants": [
            {
                "variant": "Standard",
                "aliases": ["pizza margherita", "margherita pizza"],
                "sale_price": 50.0,
                "ingredients": [
                    ("PIZZA BASE", 1, "Piece"),
                    ("PIZZA PUREE", 30, "Gram"),
                    ("MOZZARELLA CHEESE", 40, "Gram"),
                    ("PIZZA MASALA", 2, "Gram"),
                ],
            }
        ],
    },
    {
        "category": "Pizza",
        "item": "Veg Pizza",
        "variants": [
            {
                "variant": "Standard",
                "aliases": ["veg pizza"],
                "sale_price": 50.0,
                "ingredients": [
                    ("PIZZA BASE", 1, "Piece"),
                    ("PIZZA PUREE", 30, "Gram"),
                    ("MOZZARELLA CHEESE", 40, "Gram"),
                    ("CHOP ONION", 15, "Gram"),
                    ("CHOP CAPSICUM", 15, "Gram"),
                    ("PIZZA MASALA", 2, "Gram"),
                ],
            }
        ],
    },
    {
        "category": "Pizza",
        "item": "Cheesy Pizza",
        "variants": [
            {
                "variant": "Standard",
                "aliases": ["cheesy pizza", "double cheese pizza"],
                "sale_price": 80.0,
                "ingredients": [
                    ("PIZZA BASE", 1, "Piece"),
                    ("PIZZA PUREE", 30, "Gram"),
                    ("MOZZARELLA CHEESE", 60, "Gram"),
                    ("PIZZA MASALA", 2, "Gram"),
                ],
            }
        ],
    },
    {
        "category": "Pizza",
        "item": "Tandoori Pizza",
        "variants": [
            {
                "variant": "Standard",
                "aliases": ["tandoori pizza", "tandoori paneer pizza"],
                "sale_price": 100.0,
                "ingredients": [
                    ("PIZZA BASE", 1, "Piece"),
                    ("PIZZA PUREE", 30, "Gram"),
                    ("TANDOORI MAYO", 20, "Gram"),
                    ("MOZZARELLA CHEESE", 40, "Gram"),
                    ("TANDOORI PANEER SEASONING", 3, "Gram"),
                ],
            }
        ],
    },

    # 6. SANDWICHES
    {
        "category": "Sandwiches",
        "item": "Mayo Sandwich",
        "variants": [
            {
                "variant": "Standard",
                "aliases": ["mayo sandwich"],
                "sale_price": 45.0,
                "ingredients": [
                    ("SANDWICH BREAD", 2, "Piece"),
                    ("WHITE MAYO", 20, "Gram"),
                    ("CHOP ONION", 10, "Gram"),
                ],
            }
        ],
    },
    {
        "category": "Sandwiches",
        "item": "Cheese Mayo Sandwich",
        "variants": [
            {
                "variant": "Standard",
                "aliases": ["cheese mayo sandwich"],
                "sale_price": 65.0,
                "ingredients": [
                    ("SANDWICH BREAD", 2, "Piece"),
                    ("CHEESE MAYO", 20, "Gram"),
                    ("MOZZARELLA CHEESE", 20, "Gram"),
                    ("CHOP ONION", 10, "Gram"),
                ],
            }
        ],
    },
    {
        "category": "Sandwiches",
        "item": "Bread Butter Chutney Sandwich",
        "variants": [
            {
                "variant": "Standard",
                "aliases": ["bread butter chutney sandwich"],
                "sale_price": 35.0,
                "ingredients": [
                    ("SANDWICH BREAD", 2, "Piece"),
                    ("GREEN CHUTNEY", 15, "Gram"),
                ],
            }
        ],
    },
    {
        "category": "Sandwiches",
        "item": "Bread Butter Sandwich",
        "variants": [
            {
                "variant": "Standard",
                "aliases": ["bread butter sandwich"],
                "sale_price": 30.0,
                "ingredients": [
                    ("SANDWICH BREAD", 2, "Piece"),
                ],
            }
        ],
    },
    # 7. COMBOS & OTHER
    {"category": "Combos", "item": "Combo Meals", "variants": []},
    {"category": "Other Food Items", "item": "Other Items", "variants": []},
]


def _get_or_create_raw_material(db: Session, name: str, default_unit: str) -> RmRawMaterial:
    clean = name.strip().upper()
    existing = db.query(RmRawMaterial).filter(RmRawMaterial.name == clean).first()
    if existing:
        return existing
    rm = RmRawMaterial(name=clean, default_unit=normalize_unit(default_unit))
    db.add(rm)
    db.flush()
    return rm


def ensure_seeded_catalog(db: Session) -> None:
    if db.query(RmCategory).count() > 0:
        return

    for entry in SEED_CATALOG:
        cat_name = entry["category"]
        cat = db.query(RmCategory).filter(RmCategory.name == cat_name).first()
        if not cat:
            cat = RmCategory(name=cat_name)
            db.add(cat)
            db.flush()

        item_name = entry["item"]
        food_item = RmFoodItem(category_id=cat.id, name=item_name)
        db.add(food_item)
        db.flush()

        for v in entry.get("variants", []):
            variant = RmItemVariant(
                food_item_id=food_item.id,
                variant_name=v["variant"],
                csv_aliases_json=json.dumps(v.get("aliases", [])),
                sale_price=v.get("sale_price"),
            )
            db.add(variant)
            db.flush()

            if v.get("ingredients"):
                recipe = RmRecipe(variant_id=variant.id, version=1, is_active=True, notes="Seeded from Excel")
                db.add(recipe)
                db.flush()
                for ing_name, qty, unit in v["ingredients"]:
                    rm = _get_or_create_raw_material(db, ing_name, unit)
                    db.add(
                        RmRecipeIngredient(
                            recipe_id=recipe.id,
                            raw_material_id=rm.id,
                            quantity_required=float(qty),
                            unit=normalize_unit(unit),
                        )
                    )
    db.commit()


def _parse_dd_mm_yyyy(s: str) -> Optional[str]:
    m = re.search(r"(\d{2})-(\d{2})-(\d{4})", s or "")
    if not m:
        return None
    try:
        dt = datetime.strptime(f"{m.group(1)}-{m.group(2)}-{m.group(3)}", "%d-%m-%Y")
        return dt.strftime("%Y-%m-%d")
    except ValueError:
        return None


def _match_or_create_variant(db: Session, raw_item_name: str) -> RmItemVariant:
    clean = re.sub(r"\s+", " ", raw_item_name.replace("\n", " ").replace("<br>", " ")).strip()
    low = clean.lower()

    variants = db.query(RmItemVariant).all()
    for v in variants:
        if v.csv_aliases_json:
            try:
                aliases = json.loads(v.csv_aliases_json)
                if any(a.lower() == low for a in aliases):
                    return v
            except Exception:
                pass
        if v.food_item and v.food_item.name.lower() == low:
            return v

    # Categorize automatically without merging variants
    if low.startswith("(co)") or "combo" in low:
        cat_name = "Combos"
    elif "coffee" in low or "chocolate" in low or "tea" in low or "mango" in low or "pineapple" in low or "rose" in low:
        cat_name = "Beverages"
    elif "burger" in low or "tikki" in low:
        cat_name = "Burgers"
    elif "pizza" in low or "margherita" in low:
        cat_name = "Pizza"
    elif "garlic bread" in low:
        cat_name = "Garlic Bread"
    elif "sandwich" in low:
        cat_name = "Sandwiches"
    elif "fries" in low:
        cat_name = "French Fries"
    else:
        cat_name = "Other Food Items"

    cat = db.query(RmCategory).filter(RmCategory.name == cat_name).first()
    if not cat:
        cat = RmCategory(name=cat_name)
        db.add(cat)
        db.flush()

    food_item = db.query(RmFoodItem).filter(RmFoodItem.category_id == cat.id, RmFoodItem.name == clean).first()
    if not food_item:
        food_item = RmFoodItem(category_id=cat.id, name=clean)
        db.add(food_item)
        db.flush()

    variant = RmItemVariant(
        food_item_id=food_item.id,
        variant_name="Standard",
        csv_aliases_json=json.dumps([low]),
    )
    db.add(variant)
    db.flush()
    return variant


def import_location_wise_sales_csv(db: Session, content: bytes, filename: str) -> Dict[str, Any]:
    ensure_seeded_catalog(db)
    text = content.decode("utf-8-sig", errors="replace")
    rows = list(csv.reader(io.StringIO(text)))
    if len(rows) < 8:
        raise ValueError("CSV file has too few rows to be a Location Wise Item Sales Report.")

    start_date = None
    end_date = None
    header_idx = -1
    for i, r in enumerate(rows[:15]):
        joined = " ".join(r)
        if "Report Start Date" in joined:
            parts = joined.split("||")
            start_date = _parse_dd_mm_yyyy(parts[0])
            if len(parts) > 1:
                end_date = _parse_dd_mm_yyyy(parts[1])
        if any(c.strip().lower() == "item name" for c in r):
            header_idx = i
            break

    if header_idx == -1 or header_idx + 2 >= len(rows):
        raise ValueError("Could not locate 'Item Name' header row in CSV.")

    if not start_date:
        start_date = datetime.utcnow().strftime("%Y-%m-%d")
    if not end_date:
        end_date = start_date

    outlet_row = rows[header_idx]
    sub_row = rows[header_idx + 1]
    item_col = next(i for i, c in enumerate(outlet_row) if c.strip().lower() == "item name")

    # Map outlet pairs (Count col, Amount col)
    matcher = OutletMatcher(db)
    outlet_cols: List[Tuple[int, int, Outlet]] = []
    c = item_col + 1
    while c < len(outlet_row):
        raw_out = outlet_row[c].strip()
        sub = sub_row[c].strip().lower() if c < len(sub_row) else ""
        if raw_out and raw_out.lower() not in ("product no", "warehouse", "total"):
            amt_col = c + 1 if (c + 1 < len(sub_row) and sub_row[c + 1].strip().lower() == "amount") else -1
            if sub in ("count", "qty", ""):
                res = matcher.match_outlet(raw_out)
                outlet = None
                if res.get("matched_outlet_id"):
                    outlet = db.query(Outlet).filter(Outlet.id == res["matched_outlet_id"]).first()
                if not outlet:
                    outlet = Outlet(
                        official_name=raw_out,
                        normalized_name=normalize_text(raw_out),
                        is_active=True,
                    )
                    db.add(outlet)
                    db.flush()
                    matcher.reload_cache()
                outlet_cols.append((c, amt_col, outlet))
        c += 1

    # Remove previous import from same source_file & date window to prevent duplicates
    db.query(RmSale).filter(
        RmSale.source_file == filename,
        RmSale.sale_date == start_date,
        RmSale.end_date == end_date,
    ).delete()

    inserted = 0
    for r in rows[header_idx + 2:]:
        if len(r) <= item_col:
            continue
        raw_item = r[item_col].strip()
        if not raw_item or raw_item.lower() in ("total", "grand total"):
            continue
        variant = _match_or_create_variant(db, raw_item)
        for cnt_col, amt_col, outlet in outlet_cols:
            cnt_str = r[cnt_col].strip().replace(",", "") if cnt_col < len(r) else ""
            amt_str = r[amt_col].strip().replace(",", "") if (amt_col != -1 and amt_col < len(r)) else ""
            try:
                qty = float(cnt_str) if cnt_str else 0.0
            except ValueError:
                qty = 0.0
            try:
                amt = float(amt_str) if amt_str else 0.0
            except ValueError:
                amt = 0.0
            if qty == 0.0 and amt == 0.0:
                continue
            db.add(
                RmSale(
                    outlet_id=outlet.id,
                    variant_id=variant.id,
                    raw_item_name=raw_item,
                    sale_date=start_date,
                    end_date=end_date,
                    quantity=qty,
                    amount=amt,
                    source_file=filename,
                )
            )
            inserted += 1

    db.commit()
    return {
        "filename": filename,
        "start_date": start_date,
        "end_date": end_date,
        "outlets_mapped": len(outlet_cols),
        "records_imported": inserted,
    }


def ensure_default_csv_imported(db: Session) -> None:
    ensure_seeded_catalog(db)
    if db.query(RmSale).count() == 0 and os.path.exists(DEFAULT_SALES_CSV):
        with open(DEFAULT_SALES_CSV, "rb") as f:
            import_location_wise_sales_csv(db, f.read(), os.path.basename(DEFAULT_SALES_CSV))
