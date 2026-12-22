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

    # 5. PIZZA (exact from Pizza Excel)
    {
        "category": "Pizza",
        "item": "Schezwan Pizza",
        "variants": [
            {
                "variant": "Standard",
                "aliases": ["schezwan pizza", "schezwan chutney pizza"],
                "sale_price": 80.0,
                "ingredients": [
                    ("PIZZA BASE", 1, "Piece"),
                    ("SCHEZWAN CHUTNEY", 20, "Gram"),
                    ("CHOP ONION", 10, "Gram"),
                    ("CHOP CAPSICUM", 10, "Gram"),
                    ("MOZZARELLA CHEESE", 25, "Gram"),
                    ("CHEESY SPREAD", 25, "Gram"),
                ],
            }
        ],
    },
    {
        "category": "Pizza",
        "item": "Green Inferno Pizza",
        "variants": [
            {
                "variant": "Standard",
                "aliases": ["green inferno pizza", "green pizza"],
                "sale_price": 80.0,
                "ingredients": [
                    ("PIZZA BASE", 1, "Piece"),
                    ("GREEN CHUTNEY", 20, "Gram"),
                    ("CHEESY SPREAD", 15, "Gram"),
                    ("CHOP ONION", 10, "Gram"),
                    ("CHOP CAPSICUM", 10, "Gram"),
                    ("MOZZARELLA CHEESE", 25, "Gram"),
                ],
            }
        ],
    },
    {
        "category": "Pizza",
        "item": "Tandoori Paneer Pizza",
        "variants": [
            {
                "variant": "Standard",
                "aliases": ["tandoori paneer pizza", "tandoori pizza"],
                "sale_price": 100.0,
                "ingredients": [
                    ("PIZZA BASE", 1, "Piece"),
                    ("TANDOORI MAYO", 10, "Gram"),
                    ("CHEESY SPREAD", 15, "Gram"),
                    ("MOZZARELLA CHEESE", 25, "Gram"),
                    ("TANDOORI MASALA", 3, "Gram"),
                    ("TANDOORI PANEER", 50, "Gram"),
                    ("PIZZA MASALA", 3, "Gram"),
                ],
            }
        ],
    },
    {
        "category": "Pizza",
        "item": "Veg Cheesy Pizza",
        "variants": [
            {
                "variant": "Standard",
                "aliases": ["veg cheesy pizza", "veg pizza", "cheesy pizza", "pizza margherita", "margherita pizza"],
                "sale_price": 50.0,
                "ingredients": [
                    ("PIZZA BASE", 1, "Piece"),
                    ("PIZZA PUREE", 20, "Gram"),
                    ("MOZZARELLA CHEESE", 25, "Gram"),
                    ("CHEESY SPREAD", 15, "Gram"),
                    ("CHOP ONION", 10, "Gram"),
                    ("SHIMLA", 8, "Gram"),
                    ("PIZZA MASALA", 3, "Gram"),
                ],
            }
        ],
    },
    {
        "category": "Pizza",
        "item": "Corn Capsicum Pizza",
        "variants": [
            {
                "variant": "Standard",
                "aliases": ["corn capsicum pizza", "corn pizza"],
                "sale_price": 100.0,
                "ingredients": [
                    ("PIZZA BASE", 1, "Piece"),
                    ("PIZZA PUREE", 20, "Gram"),
                    ("CHEESY SPREAD", 15, "Gram"),
                    ("MOZZARELLA CHEESE", 25, "Gram"),
                    ("SWEET CORN", 15, "Gram"),
                    ("SHIMLA", 10, "Gram"),
                    ("PIZZA MASALA", 3, "Gram"),
                ],
            }
        ],
    },

    # 6. SANDWICHES (exact from Sandwich Excel)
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
                    ("BUTTER", 20, "Gram"),
                    ("GREEN CHUTNEY", 20, "Gram"),
                    ("STUFFING", 70, "Gram"),
                    ("CHAAT MASALA", 1, "Gram"),
                    ("CABBAGE", 50, "Gram"),
                    ("CARROT", 20, "Gram"),
                    ("WHITE MAYO", 70, "Gram"),
                ],
            }
        ],
    },
    {
        "category": "Sandwiches",
        "item": "Cheesy Mayo Sandwich",
        "variants": [
            {
                "variant": "Standard",
                "aliases": ["cheesy mayo sandwich", "cheese mayo sandwich"],
                "sale_price": 65.0,
                "ingredients": [
                    ("SANDWICH BREAD", 2, "Piece"),
                    ("BUTTER", 20, "Gram"),
                    ("GREEN CHUTNEY", 20, "Gram"),
                    ("STUFFING", 70, "Gram"),
                    ("CHAAT MASALA", 1, "Gram"),
                    ("CABBAGE", 50, "Gram"),
                    ("CARROT", 20, "Gram"),
                    ("WHITE MAYO", 70, "Gram"),
                ],
            }
        ],
    },
    {
        "category": "Sandwiches",
        "item": "Flavoured Mayo Sandwich",
        "variants": [
            {
                "variant": "Standard",
                "aliases": ["flavoured mayo sandwich", "tandoori mayo sandwich", "peri peri mayo sandwich"],
                "sale_price": 75.0,
                "ingredients": [
                    ("SANDWICH BREAD", 2, "Piece"),
                    ("BUTTER", 20, "Gram"),
                    ("GREEN CHUTNEY", 20, "Gram"),
                    ("STUFFING", 70, "Gram"),
                    ("CHAAT MASALA", 1, "Gram"),
                    ("CABBAGE", 50, "Gram"),
                    ("CARROT", 20, "Gram"),
                    ("PERI PERI MAYO", 70, "Gram"),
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
                    ("BUTTER", 20, "Gram"),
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
                    ("BUTTER", 20, "Gram"),
                    ("GREEN CHUTNEY", 20, "Gram"),
                    ("CHAAT MASALA", 1, "Gram"),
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
    for entry in SEED_CATALOG:
        cat_name = entry["category"]
        cat = db.query(RmCategory).filter(RmCategory.name == cat_name).first()
        if not cat:
            cat = RmCategory(name=cat_name)
            db.add(cat)
            db.flush()

        item_name = entry["item"]
        food_item = (
            db.query(RmFoodItem)
            .filter(RmFoodItem.category_id == cat.id, RmFoodItem.name == item_name)
            .first()
        )
        if not food_item:
            food_item = RmFoodItem(category_id=cat.id, name=item_name)
            db.add(food_item)
            db.flush()

        for v in entry.get("variants", []):
            variant = (
                db.query(RmItemVariant)
                .filter(
                    RmItemVariant.food_item_id == food_item.id,
                    RmItemVariant.variant_name == v["variant"],
                )
                .first()
            )
            if not variant:
                variant = RmItemVariant(
                    food_item_id=food_item.id,
                    variant_name=v["variant"],
                    csv_aliases_json=json.dumps(v.get("aliases", [])),
                    sale_price=v.get("sale_price"),
                )
                db.add(variant)
                db.flush()

            has_recipe = db.query(RmRecipe).filter(RmRecipe.variant_id == variant.id).first()
            if not has_recipe and v.get("ingredients"):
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


def import_sales_excel_or_csv(
    db: Session,
    content: bytes,
    filename: str,
    start_date_override: Optional[str] = None,
    end_date_override: Optional[str] = None,
) -> Dict[str, Any]:
    low_fn = (filename or "").lower()
    if low_fn.endswith(".csv"):
        return import_location_wise_sales_csv(db, content, filename)

    ensure_seeded_catalog(db)
    from backend.parsers import parse_excel_file

    parsed = parse_excel_file(content, filename, report_type="sales")
    s_date = start_date_override or datetime.utcnow().strftime("%Y-%m-%d")
    e_date = end_date_override or s_date

    matcher = OutletMatcher(db)
    db.query(RmSale).filter(RmSale.source_file == filename, RmSale.sale_date == s_date).delete()

    inserted = 0
    mapped_outlets = set()
    for rec in parsed.records:
        raw_out = (rec.raw_outlet_name or "").strip()
        raw_item = (rec.raw_item_name or "").strip()
        if not raw_out or not raw_item:
            continue
        res = matcher.match_outlet(raw_out)
        outlet = db.query(Outlet).filter(Outlet.id == res["matched_outlet_id"]).first() if res.get("matched_outlet_id") else None
        if not outlet:
            outlet = Outlet(official_name=raw_out, normalized_name=normalize_text(raw_out), is_active=True)
            db.add(outlet)
            db.flush()
            matcher.reload_cache()
        mapped_outlets.add(outlet.id)
        variant = _match_or_create_variant(db, raw_item)
        qty = float(rec.quantity or 0.0)
        amt = float(rec.amount or 0.0) or (float(rec.unit_price or 0.0) * qty)
        if qty == 0.0 and amt == 0.0:
            continue
        db.add(
            RmSale(
                outlet_id=outlet.id,
                variant_id=variant.id,
                raw_item_name=raw_item,
                sale_date=s_date,
                end_date=e_date,
                quantity=qty,
                amount=amt,
                source_file=filename,
            )
        )
        inserted += 1
    db.commit()
    return {
        "filename": filename,
        "start_date": s_date,
        "end_date": e_date,
        "outlets_mapped": len(mapped_outlets),
        "records_imported": inserted,
    }


def import_purchase_excel_or_csv(
    db: Session,
    content: bytes,
    filename: str,
    purchase_date_override: Optional[str] = None,
) -> Dict[str, Any]:
    ensure_seeded_catalog(db)
    from backend.parsers import parse_excel_file
    from backend.analysis.item_combo_service import PACK_CONVERSIONS

    parsed = parse_excel_file(content, filename, report_type="purchase")
    p_date = purchase_date_override or datetime.utcnow().strftime("%Y-%m-%d")

    matcher = OutletMatcher(db)
    inserted = 0
    mapped_outlets = set()
    for rec in parsed.records:
        raw_out = (rec.raw_outlet_name or "").strip()
        raw_item = (rec.raw_item_name or "").strip()
        if not raw_out or not raw_item:
            continue
        qty = float(rec.quantity or 0.0)
        if qty <= 0:
            continue

        res = matcher.match_outlet(raw_out)
        outlet = db.query(Outlet).filter(Outlet.id == res["matched_outlet_id"]).first() if res.get("matched_outlet_id") else None
        if not outlet:
            outlet = Outlet(official_name=raw_out, normalized_name=normalize_text(raw_out), is_active=True)
            db.add(outlet)
            db.flush()
            matcher.reload_cache()
        mapped_outlets.add(outlet.id)

        norm_item = raw_item.upper()
        mult = 1.0
        unit_name = "Piece"
        for k, v in PACK_CONVERSIONS.items():
            if k.upper() == norm_item:
                mult = float(v.get("unit_multiplier", 1.0) or 1.0)
                u_raw = str(v.get("unit_name", "Piece")).lower()
                if "kg" in u_raw:
                    unit_name = "KG"
                elif "litre" in u_raw or "ml" in u_raw:
                    unit_name = "Litre"
                else:
                    unit_name = "Piece"
                break

        converted_qty = qty * mult
        amt = float(rec.amount or 0.0) or (float(rec.unit_price or 0.0) * qty)
        rm = _get_or_create_raw_material(db, norm_item, unit_name)
        db.add(
            RmPurchase(
                outlet_id=outlet.id,
                raw_material_id=rm.id,
                purchase_date=p_date,
                quantity=converted_qty,
                unit=unit_name,
                total_amount=amt if amt > 0 else None,
                notes=f"Imported from {filename}",
            )
        )
        b_qty, b_unit = convert_to_base(converted_qty, unit_name)
        db.add(
            RmStockTransaction(
                outlet_id=outlet.id,
                raw_material_id=rm.id,
                tx_type="purchase",
                quantity_base=b_qty,
                base_unit=b_unit,
                tx_date=p_date,
                ref_note=f"Imported from {filename}",
            )
        )
        inserted += 1

    db.commit()
    return {
        "filename": filename,
        "purchase_date": p_date,
        "outlets_mapped": len(mapped_outlets),
        "records_imported": inserted,
    }
