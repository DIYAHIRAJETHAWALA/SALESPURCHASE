"""
Combo Management, Component Mapping, Individual Food Items (including Loaded Fries),
and Combo-to-Individual Sales/Consumption Reporting Router.
"""
from __future__ import annotations

import json
from datetime import datetime
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy.orm import Session

from backend.database import get_db
from backend.models import ComboComponent, ComboOffer, ComboSaleEntry, FoodItemCatalog

router = APIRouter(prefix="/api/combos", tags=["Combos & Menu Catalog"])

SEED_FOOD_ITEMS: List[Dict[str, Any]] = [
    # Burgers
    {"name": "Cheezy Burger", "category": "Burgers", "selling_price": 45.0, "description": "Classic Cheezy Burger", "flavours": ["Peri Peri", "Tandoori", "Schezwan", "Green Twister"]},
    {"name": "Tangy Burger", "category": "Burgers", "selling_price": 30.0, "description": "Tangy Veg Burger", "flavours": []},
    {"name": "Flavoured Cheezy Burger", "category": "Burgers", "selling_price": 50.0, "description": "Cheezy Burger with choice of flavour", "flavours": ["Peri Peri", "Tandoori", "Schezwan", "Green Twister"]},
    {"name": "Cheese Patty Burger", "category": "Burgers", "selling_price": 60.0, "description": "Any Cheezy Burger with Cheese Patty", "flavours": ["Peri Peri", "Tandoori", "Schezwan", "Green Twister"]},
    {"name": "Flavoured Burger", "category": "Burgers", "selling_price": 40.0, "description": "Flavoured Burger (Peri Peri / Tandoori / Schezwan / Green Twister)", "flavours": ["Peri Peri", "Tandoori", "Schezwan", "Green Twister"]},
    # Pizza
    {"name": "Margherita Pizza", "category": "Pizza", "selling_price": 50.0, "description": "Classic Margherita Pizza", "flavours": []},
    {"name": "Schezwan Pizza", "category": "Pizza", "selling_price": 80.0, "description": "Spicy Schezwan Pizza", "flavours": []},
    # Sandwiches
    {"name": "Mayo Sandwich", "category": "Sandwiches", "selling_price": 45.0, "description": "Creamy Mayo Sandwich", "flavours": []},
    {"name": "Cheese Mayo Sandwich", "category": "Sandwiches", "selling_price": 65.0, "description": "Cheese Mayo Sandwich", "flavours": []},
    # French Fries (Loaded Fries is a separate individual product, NOT a combo)
    {"name": "Salted French Fries", "category": "French Fries", "selling_price": 45.0, "description": "Classic Salted French Fries", "flavours": []},
    {"name": "French Fries (120g)", "category": "French Fries", "selling_price": 55.0, "description": "120g serving of French Fries", "flavours": []},
    {"name": "Loaded Fries", "category": "French Fries", "selling_price": 70.0, "description": "French Fries + Any 2 Dips of Your Choice", "flavours": []},
    # Beverages
    {"name": "Big Cold Coffee", "category": "Beverages", "selling_price": 30.0, "description": "Big Cold Coffee (300ml)", "flavours": []},
    {"name": "Bigger Cold Coffee", "category": "Beverages", "selling_price": 35.0, "description": "Bigger Cold Coffee (350ml)", "flavours": []},
    {"name": "Big Cold Chocolate", "category": "Beverages", "selling_price": 35.0, "description": "Big Cold Chocolate (300ml)", "flavours": []},
    {"name": "Bigger Cold Chocolate", "category": "Beverages", "selling_price": 45.0, "description": "Bigger Cold Chocolate (350ml)", "flavours": []},
]

SEED_COMBOS: List[Dict[str, Any]] = [
    {
        "combo_number": 1,
        "name": "Combo 1: Flavoured Burger + Margherita Pizza + Mayo Sandwich + Salted French Fries + Big Cold Coffee",
        "selling_price": 199.0,
        "description": "Flavoured Burger (Peri Peri / Tandoori) + Margherita Pizza + Mayo Sandwich + Salted French Fries + Big Cold Coffee",
        "choice_config": {"burger_flavours": ["Peri Peri", "Tandoori"], "price_by_flavour": {"Peri Peri": 199, "Tandoori": 199}},
        "components": [
            {"food_item_name": "Flavoured Burger", "quantity": 1, "unit": "pcs", "variant_choice": "Peri Peri / Tandoori"},
            {"food_item_name": "Margherita Pizza", "quantity": 1, "unit": "pcs", "variant_choice": None},
            {"food_item_name": "Mayo Sandwich", "quantity": 1, "unit": "pcs", "variant_choice": None},
            {"food_item_name": "Salted French Fries", "quantity": 1, "unit": "serving", "variant_choice": None},
            {"food_item_name": "Big Cold Coffee", "quantity": 1, "unit": "pcs", "variant_choice": None},
        ],
    },
    {
        "combo_number": 2,
        "name": "Combo 2: Cheese Patty Burger + Cheese Mayo Sandwich + Bigger Cold Coffee / Cold Chocolate",
        "selling_price": 159.0,
        "description": "Any Cheezy Burger with Cheese Patty + Cheese Mayo Sandwich + Bigger Cold Coffee / Cold Chocolate",
        "choice_config": {"burger_flavours": ["Peri Peri", "Tandoori", "Schezwan", "Green Twister"], "beverages": ["Bigger Cold Coffee", "Bigger Cold Chocolate"]},
        "components": [
            {"food_item_name": "Cheese Patty Burger", "quantity": 1, "unit": "pcs", "variant_choice": "Any Flavour"},
            {"food_item_name": "Cheese Mayo Sandwich", "quantity": 1, "unit": "pcs", "variant_choice": None},
            {"food_item_name": "Bigger Cold Coffee", "quantity": 1, "unit": "pcs", "variant_choice": "Bigger Cold Coffee / Bigger Cold Chocolate"},
        ],
    },
    {
        "combo_number": 3,
        "name": "Combo 3: Margherita Pizza + French Fries + Bigger Cold Chocolate",
        "selling_price": 125.0,
        "description": "Margherita Pizza + French Fries + Bigger Cold Chocolate",
        "choice_config": {},
        "components": [
            {"food_item_name": "Margherita Pizza", "quantity": 1, "unit": "pcs", "variant_choice": None},
            {"food_item_name": "Salted French Fries", "quantity": 1, "unit": "serving", "variant_choice": None},
            {"food_item_name": "Bigger Cold Chocolate", "quantity": 1, "unit": "pcs", "variant_choice": None},
        ],
    },
    {
        "combo_number": 4,
        "name": "Combo 4: Any 2 Cheezy Burgers + French Fries (120g) + Bigger Cold Coffee",
        "selling_price": 169.0,
        "description": "Any 2 Cheezy Burgers + French Fries (120g) + Bigger Cold Coffee",
        "choice_config": {"burger_flavours": ["Peri Peri", "Tandoori", "Schezwan", "Green Twister"]},
        "components": [
            {"food_item_name": "Cheezy Burger", "quantity": 2, "unit": "pcs", "variant_choice": "Any Flavour"},
            {"food_item_name": "French Fries (120g)", "quantity": 120, "unit": "g", "variant_choice": None},
            {"food_item_name": "Bigger Cold Coffee", "quantity": 1, "unit": "pcs", "variant_choice": None},
        ],
    },
    {
        "combo_number": 5,
        "name": "Combo 5: Tangy Burger + French Fries (120g) + Big Cold Coffee",
        "selling_price": 99.0,
        "description": "Tangy Burger + French Fries (120g) + Big Cold Coffee",
        "choice_config": {},
        "components": [
            {"food_item_name": "Tangy Burger", "quantity": 1, "unit": "pcs", "variant_choice": None},
            {"food_item_name": "French Fries (120g)", "quantity": 120, "unit": "g", "variant_choice": None},
            {"food_item_name": "Big Cold Coffee", "quantity": 1, "unit": "pcs", "variant_choice": None},
        ],
    },
    {
        "combo_number": 6,
        "name": "Combo 6: Cheezy Burger + Mayo Sandwich + Big Cold Coffee",
        "selling_price": 109.0,
        "description": "Cheezy Burger + Mayo Sandwich + Big Cold Coffee",
        "choice_config": {},
        "components": [
            {"food_item_name": "Cheezy Burger", "quantity": 1, "unit": "pcs", "variant_choice": None},
            {"food_item_name": "Mayo Sandwich", "quantity": 1, "unit": "pcs", "variant_choice": None},
            {"food_item_name": "Big Cold Coffee", "quantity": 1, "unit": "pcs", "variant_choice": None},
        ],
    },
    {
        "combo_number": 7,
        "name": "Combo 7: Schezwan Pizza + Mayo Sandwich + 2 Big Cold Coffees",
        "selling_price": 169.0,
        "description": "Schezwan Pizza + Mayo Sandwich + 2 Big Cold Coffees",
        "choice_config": {},
        "components": [
            {"food_item_name": "Schezwan Pizza", "quantity": 1, "unit": "pcs", "variant_choice": None},
            {"food_item_name": "Mayo Sandwich", "quantity": 1, "unit": "pcs", "variant_choice": None},
            {"food_item_name": "Big Cold Coffee", "quantity": 2, "unit": "pcs", "variant_choice": None},
        ],
    },
    {
        "combo_number": 8,
        "name": "Combo 8: Flavoured Cheezy Burger + Mayo Sandwich + Big Cold Coffee",
        "selling_price": 119.0,
        "description": "Flavoured Cheezy Burger + Mayo Sandwich + Big Cold Coffee",
        "choice_config": {"burger_flavours": ["Peri Peri", "Tandoori", "Schezwan", "Green Twister"]},
        "components": [
            {"food_item_name": "Flavoured Cheezy Burger", "quantity": 1, "unit": "pcs", "variant_choice": "Any Flavour"},
            {"food_item_name": "Mayo Sandwich", "quantity": 1, "unit": "pcs", "variant_choice": None},
            {"food_item_name": "Big Cold Coffee", "quantity": 1, "unit": "pcs", "variant_choice": None},
        ],
    },
    {
        "combo_number": 9,
        "name": "Combo 9: 1 + 1 Cheezy Burgers",
        "selling_price": 90.0,
        "description": "Tandoori / Peri Peri — ₹90 | Schezwan / Green Twister — ₹99",
        "choice_config": {
            "burger_flavours": ["Tandoori", "Peri Peri", "Schezwan", "Green Twister"],
            "price_by_flavour": {"Tandoori": 90, "Peri Peri": 90, "Schezwan": 99, "Green Twister": 99},
        },
        "components": [
            {"food_item_name": "Cheezy Burger", "quantity": 2, "unit": "pcs", "variant_choice": "Tandoori / Peri Peri (₹90) or Schezwan / Green Twister (₹99)"},
        ],
    },
    {
        "combo_number": 10,
        "name": "Combo 10: Cheezy Burger + Big Cold Coffee",
        "selling_price": 75.0,
        "description": "Tandoori / Peri Peri — ₹75 | Schezwan / Green Twister — ₹85",
        "choice_config": {
            "burger_flavours": ["Tandoori", "Peri Peri", "Schezwan", "Green Twister"],
            "price_by_flavour": {"Tandoori": 75, "Peri Peri": 75, "Schezwan": 85, "Green Twister": 85},
        },
        "components": [
            {"food_item_name": "Cheezy Burger", "quantity": 1, "unit": "pcs", "variant_choice": "Tandoori / Peri Peri (₹75) or Schezwan / Green Twister (₹85)"},
            {"food_item_name": "Big Cold Coffee", "quantity": 1, "unit": "pcs", "variant_choice": None},
        ],
    },
    {
        "combo_number": 11,
        "name": "Combo 11: Cheezy Burger + French Fries",
        "selling_price": 80.0,
        "description": "Tandoori / Peri Peri — ₹80 | Schezwan / Green Twister — ₹90",
        "choice_config": {
            "burger_flavours": ["Tandoori", "Peri Peri", "Schezwan", "Green Twister"],
            "price_by_flavour": {"Tandoori": 80, "Peri Peri": 80, "Schezwan": 90, "Green Twister": 90},
        },
        "components": [
            {"food_item_name": "Cheezy Burger", "quantity": 1, "unit": "pcs", "variant_choice": "Tandoori / Peri Peri (₹80) or Schezwan / Green Twister (₹90)"},
            {"food_item_name": "Salted French Fries", "quantity": 1, "unit": "serving", "variant_choice": None},
        ],
    },
    {
        "combo_number": 12,
        "name": "Combo 12: Cheezy Burger + Mayo Sandwich + Big Cold Coffee (Flavoured)",
        "selling_price": 120.0,
        "description": "Tandoori / Peri Peri — ₹120 | Schezwan / Green Twister — ₹130",
        "choice_config": {
            "burger_flavours": ["Tandoori", "Peri Peri", "Schezwan", "Green Twister"],
            "price_by_flavour": {"Tandoori": 120, "Peri Peri": 120, "Schezwan": 130, "Green Twister": 130},
        },
        "components": [
            {"food_item_name": "Cheezy Burger", "quantity": 1, "unit": "pcs", "variant_choice": "Tandoori / Peri Peri (₹120) or Schezwan / Green Twister (₹130)"},
            {"food_item_name": "Mayo Sandwich", "quantity": 1, "unit": "pcs", "variant_choice": None},
            {"food_item_name": "Big Cold Coffee", "quantity": 1, "unit": "pcs", "variant_choice": None},
        ],
    },
]


def ensure_catalog_seeded(db: Session) -> None:
    item_map: Dict[str, FoodItemCatalog] = {
        fi.name.lower(): fi for fi in db.query(FoodItemCatalog).all()
    }
    changed = False
    for item in SEED_FOOD_ITEMS:
        if item["name"].lower() not in item_map:
            row = FoodItemCatalog(
                name=item["name"],
                category=item["category"],
                selling_price=item["selling_price"],
                description=item["description"],
                flavours_json=json.dumps(item.get("flavours", [])),
                is_active=True,
            )
            db.add(row)
            db.flush()
            item_map[item["name"].lower()] = row
            changed = True

    existing_combos = {c.combo_number: c for c in db.query(ComboOffer).all()}
    for combo in SEED_COMBOS:
        if combo["combo_number"] not in existing_combos:
            c_row = ComboOffer(
                combo_number=combo["combo_number"],
                name=combo["name"],
                selling_price=combo["selling_price"],
                description=combo["description"],
                choice_config_json=json.dumps(combo.get("choice_config", {})),
                is_active=True,
            )
            db.add(c_row)
            db.flush()
            for comp in combo["components"]:
                fi = item_map.get(comp["food_item_name"].lower())
                db.add(
                    ComboComponent(
                        combo_id=c_row.id,
                        food_item_id=fi.id if fi else None,
                        food_item_name=comp["food_item_name"],
                        quantity=comp["quantity"],
                        unit=comp["unit"],
                        variant_choice=comp.get("variant_choice"),
                    )
                )
            changed = True
    if changed:
        db.commit()


class ComponentIn(BaseModel):
    food_item_name: str
    quantity: float = 1.0
    unit: str = "pcs"
    variant_choice: Optional[str] = None


class ComboOfferIn(BaseModel):
    combo_number: int
    name: str
    selling_price: float
    description: Optional[str] = None
    components: List[ComponentIn] = []


class ComboSaleIn(BaseModel):
    outlet_name: str
    sale_date: str
    combo_id: int
    quantity: float = 1.0
    unit_price: Optional[float] = None
    selected_flavour: Optional[str] = None
    selected_beverage: Optional[str] = None


@router.get("/catalog")
def get_combo_and_food_catalog(db: Session = Depends(get_db)):
    ensure_catalog_seeded(db)
    items = db.query(FoodItemCatalog).order_by(FoodItemCatalog.category, FoodItemCatalog.name).all()
    combos = db.query(ComboOffer).order_by(ComboOffer.combo_number).all()
    return {
        "food_items": [
            {
                "id": it.id,
                "name": it.name,
                "category": it.category,
                "selling_price": it.selling_price,
                "description": it.description,
                "flavours": json.loads(it.flavours_json or "[]"),
                "is_active": it.is_active,
            }
            for it in items
        ],
        "combos": [
            {
                "id": c.id,
                "combo_number": c.combo_number,
                "name": c.name,
                "selling_price": c.selling_price,
                "description": c.description,
                "choice_config": json.loads(c.choice_config_json or "{}"),
                "components": [
                    {
                        "id": cp.id,
                        "food_item_id": cp.food_item_id,
                        "food_item_name": cp.food_item_name,
                        "quantity": cp.quantity,
                        "unit": cp.unit,
                        "variant_choice": cp.variant_choice,
                    }
                    for cp in c.components
                ],
            }
            for c in combos
        ],
    }


@router.put("/offer/{combo_id}/components")
def update_combo_components(combo_id: int, components: List[ComponentIn], db: Session = Depends(get_db)):
    combo = db.query(ComboOffer).filter(ComboOffer.id == combo_id).first()
    if not combo:
        raise HTTPException(status_code=404, detail="Combo offer not found")
    item_map = {fi.name.lower(): fi for fi in db.query(FoodItemCatalog).all()}
    db.query(ComboComponent).filter(ComboComponent.combo_id == combo_id).delete()
    for comp in components:
        fi = item_map.get(comp.food_item_name.strip().lower())
        db.add(
            ComboComponent(
                combo_id=combo_id,
                food_item_id=fi.id if fi else None,
                food_item_name=comp.food_item_name.strip(),
                quantity=float(comp.quantity),
                unit=comp.unit.strip() or "pcs",
                variant_choice=comp.variant_choice,
            )
        )
    db.commit()
    return {"status": "updated", "combo_id": combo_id}


@router.get("/sales")
def list_combo_sales(
    outlet: Optional[str] = Query(default=None),
    start_date: Optional[str] = Query(default=None),
    end_date: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
    x_client_id: Optional[str] = Header(default=None, alias="X-Client-Id"),
):
    ensure_catalog_seeded(db)
    q = db.query(ComboSaleEntry)
    if x_client_id and x_client_id.strip():
        q = q.filter(ComboSaleEntry.client_id == x_client_id.strip())
    if outlet and outlet != "__ALL__":
        q = q.filter(ComboSaleEntry.outlet_name == outlet)
    if start_date:
        q = q.filter(ComboSaleEntry.sale_date >= start_date)
    if end_date:
        q = q.filter(ComboSaleEntry.sale_date <= end_date)
    rows = q.order_by(ComboSaleEntry.sale_date.desc(), ComboSaleEntry.id.desc()).all()
    return {
        "entries": [
            {
                "id": r.id,
                "outlet_name": r.outlet_name,
                "sale_date": r.sale_date,
                "combo_id": r.combo_id,
                "combo_name": r.combo_name,
                "quantity": r.quantity,
                "unit_price": r.unit_price,
                "total_amount": r.total_amount,
                "selected_variants": json.loads(r.selected_variants_json or "{}"),
            }
            for r in rows
        ]
    }


@router.post("/sales")
def record_combo_sale(
    payload: ComboSaleIn,
    db: Session = Depends(get_db),
    x_client_id: Optional[str] = Header(default=None, alias="X-Client-Id"),
):
    ensure_catalog_seeded(db)
    combo = db.query(ComboOffer).filter(ComboOffer.id == payload.combo_id).first()
    if not combo:
        raise HTTPException(status_code=404, detail="Combo offer not found")
    if payload.quantity <= 0:
        raise HTTPException(status_code=400, detail="Quantity must be greater than 0")

    cfg = json.loads(combo.choice_config_json or "{}")
    price_map = cfg.get("price_by_flavour", {})
    unit_price = float(payload.unit_price) if payload.unit_price is not None else float(
        price_map.get(payload.selected_flavour or "", combo.selling_price)
    )
    entry = ComboSaleEntry(
        client_id=(x_client_id or "").strip() or None,
        outlet_name=payload.outlet_name.strip(),
        sale_date=payload.sale_date.strip() or datetime.now().strftime("%Y-%m-%d"),
        combo_id=combo.id,
        combo_name=combo.name,
        quantity=float(payload.quantity),
        unit_price=unit_price,
        total_amount=round(unit_price * float(payload.quantity), 2),
        selected_variants_json=json.dumps({
            "flavour": payload.selected_flavour or "",
            "beverage": payload.selected_beverage or "",
        }),
    )
    db.add(entry)
    db.commit()
    db.refresh(entry)
    return {
        "entry": {
            "id": entry.id,
            "outlet_name": entry.outlet_name,
            "sale_date": entry.sale_date,
            "combo_id": entry.combo_id,
            "combo_name": entry.combo_name,
            "quantity": entry.quantity,
            "unit_price": entry.unit_price,
            "total_amount": entry.total_amount,
            "selected_variants": json.loads(entry.selected_variants_json or "{}"),
        }
    }


@router.delete("/sales/{entry_id}")
def delete_combo_sale(entry_id: int, db: Session = Depends(get_db)):
    row = db.query(ComboSaleEntry).filter(ComboSaleEntry.id == entry_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Combo sale entry not found")
    db.delete(row)
    db.commit()
    return {"deleted": entry_id}
