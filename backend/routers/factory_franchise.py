"""
Factory & Franchise Unified API Router:
- 1-Click Sync from DATA.xlsx + any uploaded Excel datasets into persisted SQLite store.
- Separate Factory (Raw Material Sales to Franchise) and Franchise (Making Food & Sales) endpoints.
- Direct Add / Edit / Delete operations persisted in SQLite so changes in the website are saved immediately.
- Excel Export for Factory & Franchise reports.
"""
from __future__ import annotations

import io
import json
import uuid
from datetime import datetime
from typing import Any, Dict, List, Optional

import openpyxl
from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from openpyxl.styles import Alignment, Font, PatternFill
from pydantic import BaseModel
from sqlalchemy.orm import Session

from backend.analysis.data_xlsx_service import load_data_xlsx
from backend.database import get_db
from backend.models import PersistedDatasetStore

router = APIRouter(prefix="/api/factory-franchise", tags=["Factory & Franchise"])

STORE_KEY = "factory_franchise_data"

# Master Franchise (MF) -> Outlet keyword mapping from the user's Franchise Master sheet
FRANCHISE_OUTLET_PATTERNS: List[tuple[str, List[str]]] = [
    (
        "PARAM (MF-003)",
        [
            "palanpur", "nanpura", "nanapura", "lp savani", "l p savani",
            "city light", "adajan", "vaibhav laxmi", "pal", "begumpura",
            "begampura", "bhimrad", "motavaraccha", "mota varachha",
            "bardoli city", "bardoli", "godadara", "udhna", "sitanagar",
            "sita nagar", "dindoli", "pandesara", "baben",
        ],
    ),
    (
        "SHIV SHAKTI ENTERPRISE (MF-002)",
        [
            "tarsali", "baroda dairy", "dairy circle", "pariwar", "uma char",
            "chokhandi", "maneja", "bodeli", "dabhoi", "parul", "gotri",
            "sangam", "atladara", "manjalpur", "ajwa", "padra", "subhanpura",
            "chhani", "fatehganj", "rajpipla", "rajpipala", "por", "panchvati",
            "karjan",
        ],
    ),
    (
        "BHARUCH (MF-001)",
        [
            "kosamba", "dwarkesh", "piraman", "piramal", "gadkhol", "gadhakhol",
            "ashapura", "sravan", "pranshi", "city centre", "city center",
            "gidc", "ankleshwar", "ankhleshwar",
        ],
    ),
    (
        "Ahmedabad (MF-005)",
        [
            "sardar mall", "sardar patel mall", "bapunagar", "nikol",
        ],
    ),
]


def resolve_franchise_for_outlet(outlet_name: str, explicit_franchise: Optional[str] = None) -> str:
    if explicit_franchise and explicit_franchise.strip():
        return explicit_franchise.strip()
    low = (outlet_name or "").strip().lower()
    if not low:
        return "Other / Direct"
    for mf_name, keywords in FRANCHISE_OUTLET_PATTERNS:
        for kw in keywords:
            if kw == "pal":
                if low == "pal" or low.startswith("pal ") or " pal " in low or "(pal" in low:
                    return mf_name
            elif kw == "por":
                if low == "por" or low.startswith("por ") or " por " in low:
                    return mf_name
            elif kw in low:
                return mf_name
    return "Other / Direct"


class FactorySaleIn(BaseModel):
    period: str = "Manual Entry"
    franchise: Optional[str] = None
    outlet: str
    raw_material: str
    category: str = "Raw Material"
    qty: float = 0.0
    packs: Optional[float] = None
    unit: str = "Units"
    amount: float = 0.0


class FranchiseSaleIn(BaseModel):
    period: str = "Manual Entry"
    franchise: Optional[str] = None
    outlet: str
    food_item: str
    category: str = "Food Item"
    individual_qty: float = 0.0
    combo_qty: float = 0.0
    total_qty: Optional[float] = None
    unit: str = "Units"
    sales_amount: float = 0.0
    making_cost_per_unit: Optional[float] = None


class CustomRecipeIngredientIn(BaseModel):
    name: str
    qty_per_unit: float = 1.0
    unit: str = "piece"  # g | kg | ml | L | pack | piece
    cost: float = 0.0


class CustomRecipeIn(BaseModel):
    id: Optional[str] = None
    name: str
    category: str = "Burger"
    size: str = "Standard"
    cheese: str = "No Cheese"
    sale_price: float = 0.0
    ingredients: List[CustomRecipeIngredientIn] = []


def _load_store(db: Session) -> Optional[Dict[str, Any]]:
    row = (
        db.query(PersistedDatasetStore)
        .filter(PersistedDatasetStore.store_key == STORE_KEY)
        .first()
    )
    if not row or not row.payload_json:
        return None
    try:
        data = json.loads(row.payload_json)
        if isinstance(data, dict):
            return data
    except Exception:
        pass
    return None


def _save_store(db: Session, payload: Dict[str, Any]) -> None:
    serialized = json.dumps(payload, ensure_ascii=False)
    row = (
        db.query(PersistedDatasetStore)
        .filter(PersistedDatasetStore.store_key == STORE_KEY)
        .first()
    )
    if row:
        row.payload_json = serialized
    else:
        row = PersistedDatasetStore(store_key=STORE_KEY, payload_json=serialized)
        db.add(row)
    db.commit()


def _meta_lists(data: Dict[str, Any]) -> Dict[str, Any]:
    factory_sales = data.get("factory_sales", [])
    franchise_sales = data.get("franchise_sales", [])

    for r in factory_sales:
        if not r.get("franchise"):
            r["franchise"] = resolve_franchise_for_outlet(r.get("outlet", ""))
    for r in franchise_sales:
        if not r.get("franchise"):
            r["franchise"] = resolve_franchise_for_outlet(r.get("outlet", ""))

    mf_order = [mf for mf, _ in FRANCHISE_OUTLET_PATTERNS]
    custom_outlets = data.get("custom_outlets", [])
    found_mfs = (
        {r.get("franchise", "").strip() for r in factory_sales + franchise_sales if r.get("franchise", "").strip()}
        | {co.get("franchise", "").strip() for co in custom_outlets if co.get("franchise", "").strip()}
    )
    franchises = [mf for mf in mf_order if mf in found_mfs] + sorted(found_mfs - set(mf_order))

    outlets = sorted(
        {r.get("outlet", "").strip() for r in factory_sales + franchise_sales if r.get("outlet", "").strip()}
        | {co.get("outlet", "").strip() for co in custom_outlets if co.get("outlet", "").strip()}
    )
    periods = sorted(
        {r.get("period", "").strip() for r in factory_sales + franchise_sales if r.get("period", "").strip()}
    )
    categories = sorted(
        {r.get("category", "").strip() for r in factory_sales + franchise_sales if r.get("category", "").strip()}
    )
    raw_materials = sorted(
        {r.get("raw_material", "").strip() for r in factory_sales if r.get("raw_material", "").strip()}
    )
    food_items = sorted(
        {r.get("food_item", "").strip() for r in franchise_sales if r.get("food_item", "").strip()}
    )
    return {
        "synced": bool(data.get("last_synced_at")),
        "last_synced_at": data.get("last_synced_at"),
        "factory_sales": factory_sales,
        "franchise_sales": franchise_sales,
        "custom_recipes": data.get("custom_recipes", []),
        "custom_outlets": custom_outlets,
        "franchises": franchises,
        "outlets": outlets,
        "periods": periods,
        "categories": categories,
        "raw_materials": raw_materials,
        "food_items": food_items,
    }


def _build_from_sources(db: Session, force_refresh: bool = False) -> Dict[str, Any]:
    factory_sales: List[Dict[str, Any]] = []
    franchise_sales: List[Dict[str, Any]] = []

    # 1. Load from DATA.xlsx / data_xlsx_cache.json
    xlsx_data = load_data_xlsx(force_refresh=force_refresh)
    for rec in xlsx_data.get("records", []):
        outlet = (rec.get("outlet") or "").strip()
        if not outlet:
            continue
        item = (rec.get("item") or "Unknown").strip()
        category = (rec.get("category") or "General").strip()
        period = (rec.get("period") or rec.get("sheet") or "DATA.xlsx").strip()

        p_qty = rec.get("purchase_qty")
        p_packs = rec.get("purchase_packs")
        p_amt = rec.get("purchase_amount")
        p_unit = (rec.get("purchase_unit") or "Units").strip()

        if (p_qty is not None and p_qty > 0) or (p_amt is not None and p_amt > 0):
            factory_sales.append({
                "id": f"fac_{uuid.uuid4().hex[:10]}",
                "period": period,
                "outlet": outlet,
                "raw_material": item,
                "category": category,
                "qty": round(float(p_qty or 0.0), 2),
                "packs": round(float(p_packs), 2) if p_packs is not None else None,
                "unit": p_unit,
                "amount": round(float(p_amt or 0.0), 2),
                "source": "DATA.xlsx",
            })

        s_qty = rec.get("sales_qty")
        s_amt = rec.get("sales_amount")
        s_unit = (rec.get("sales_unit") or "Units").strip()
        if (s_qty is not None and s_qty > 0) or (s_amt is not None and s_amt > 0):
            qty_val = round(float(s_qty or 0.0), 2)
            franchise_sales.append({
                "id": f"fra_{uuid.uuid4().hex[:10]}",
                "period": period,
                "outlet": outlet,
                "food_item": item,
                "category": category,
                "individual_qty": qty_val,
                "combo_qty": 0.0,
                "total_qty": qty_val,
                "unit": s_unit,
                "sales_amount": round(float(s_amt or 0.0), 2),
                "making_cost_per_unit": None,
                "source": "DATA.xlsx",
            })

    # Fries rows from DATA.xlsx
    for fr in xlsx_data.get("fries_rows", []):
        outlet = (fr.get("outlet") or "").strip()
        if not outlet:
            continue
        period = (fr.get("period") or "Fries Report").strip()
        packs = fr.get("packs_purchased")
        total_kg = fr.get("total_kg")
        if packs is not None and packs > 0:
            factory_sales.append({
                "id": f"fac_{uuid.uuid4().hex[:10]}",
                "period": period,
                "outlet": outlet,
                "raw_material": f"French Fries ({fr.get('pack_size_kg', 2.5)} KG Pack)",
                "category": "French Fries",
                "qty": round(float(total_kg if total_kg is not None else packs), 2),
                "packs": round(float(packs), 2),
                "unit": "KG",
                "amount": 0.0,
                "source": "DATA.xlsx",
            })
        s_plates = fr.get("sales_plates")
        s_amt = fr.get("sales_amount")
        if (s_plates is not None and s_plates > 0) or (s_amt is not None and s_amt > 0):
            qty_val = round(float(s_plates or 0.0), 2)
            franchise_sales.append({
                "id": f"fra_{uuid.uuid4().hex[:10]}",
                "period": period,
                "outlet": outlet,
                "food_item": "French Fries (Plates)",
                "category": "French Fries",
                "individual_qty": qty_val,
                "combo_qty": 0.0,
                "total_qty": qty_val,
                "unit": "Plates",
                "sales_amount": round(float(s_amt or 0.0), 2),
                "making_cost_per_unit": None,
                "source": "DATA.xlsx",
            })

    # 2. Also include any uploaded Excel datasets saved in PersistedDatasetStore
    up_row = (
        db.query(PersistedDatasetStore)
        .filter(PersistedDatasetStore.store_key == "uploaded_datasets")
        .first()
    )
    if up_row and up_row.payload_json:
        try:
            datasets = json.loads(up_row.payload_json)
            if isinstance(datasets, list):
                for ds in datasets:
                    period = (ds.get("period_label") or ds.get("filename") or "Uploaded Excel").strip()
                    cat = (ds.get("category") or "Uploaded").strip()
                    for o in ds.get("outlets", []):
                        outlet = (o.get("outlet") or "").strip()
                        if not outlet:
                            continue
                        for it in o.get("items", []):
                            name = (it.get("name") or "").strip()
                            if not name:
                                continue
                            p_units = float(it.get("purchase_units") or 0.0)
                            p_packs = float(it.get("purchase_packs") or 0.0)
                            p_amt = float(it.get("purchase_amount") or 0.0)
                            if p_units > 0 or p_packs > 0 or p_amt > 0:
                                factory_sales.append({
                                    "id": f"fac_{uuid.uuid4().hex[:10]}",
                                    "period": period,
                                    "outlet": outlet,
                                    "raw_material": name,
                                    "category": cat,
                                    "qty": round(p_units if p_units > 0 else p_packs, 2),
                                    "packs": round(p_packs, 2) if p_packs > 0 else None,
                                    "unit": "Units" if p_units > 0 else "Packs",
                                    "amount": round(p_amt, 2),
                                    "source": ds.get("filename", "Uploaded"),
                                })
                            indiv = float(it.get("individual_sales") or 0.0)
                            combo = float(it.get("combo_sales") or 0.0)
                            s_qty = float(it.get("sales_qty") or (indiv + combo))
                            s_amt = float(it.get("sales_amount") or 0.0)
                            if s_qty > 0 or s_amt > 0:
                                franchise_sales.append({
                                    "id": f"fra_{uuid.uuid4().hex[:10]}",
                                    "period": period,
                                    "outlet": outlet,
                                    "food_item": name,
                                    "category": cat,
                                    "individual_qty": round(indiv, 2),
                                    "combo_qty": round(combo, 2),
                                    "total_qty": round(s_qty, 2),
                                    "unit": "Units",
                                    "sales_amount": round(s_amt, 2),
                                    "making_cost_per_unit": None,
                                    "source": ds.get("filename", "Uploaded"),
                                })
        except Exception:
            pass

    return {
        "last_synced_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "factory_sales": factory_sales,
        "franchise_sales": franchise_sales,
        "custom_recipes": [],
    }


@router.get("/data")
def get_factory_franchise_data(db: Session = Depends(get_db)):
    data = _load_store(db)
    if not data:
        return {
            "synced": False,
            "last_synced_at": None,
            "factory_sales": [],
            "franchise_sales": [],
            "custom_recipes": [],
            "custom_outlets": [],
            "franchises": [],
            "outlets": [],
            "periods": [],
            "categories": [],
            "raw_materials": [],
            "food_items": [],
        }
    return _meta_lists(data)


class FranchiseOutletIn(BaseModel):
    franchise: str
    outlet: str


@router.post("/outlet")
def add_franchise_outlet(payload: FranchiseOutletIn, db: Session = Depends(get_db)):
    """Register a newly opened Franchise outlet directly from the website."""
    outlet_name = payload.outlet.strip()
    franchise_name = payload.franchise.strip() or "Other / Direct"
    if not outlet_name:
        raise HTTPException(status_code=400, detail="Outlet name is required")

    data = _load_store(db) or {
        "last_synced_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "factory_sales": [],
        "franchise_sales": [],
        "custom_recipes": [],
        "custom_outlets": [],
    }
    custom_outlets = data.setdefault("custom_outlets", [])
    if not any(co.get("outlet", "").lower() == outlet_name.lower() for co in custom_outlets):
        custom_outlets.append({"franchise": franchise_name, "outlet": outlet_name})
    _save_store(db, data)

    # Also ensure it exists in the SQLite outlets master table
    from backend.models import Outlet
    from backend.matching import normalize_text
    if not db.query(Outlet).filter(Outlet.official_name == outlet_name).first():
        db.add(Outlet(official_name=outlet_name, normalized_name=normalize_text(outlet_name), is_active=True))
        db.commit()

    return {"outlet": {"franchise": franchise_name, "outlet": outlet_name}, "data": _meta_lists(data)}


@router.post("/sync")
def sync_factory_franchise_data(
    force_refresh: bool = Query(False),
    keep_manual: bool = Query(True),
    db: Session = Depends(get_db),
):
    """1-Click Sync: Loads all Factory & Franchise Sales/Purchase data into SQLite."""
    existing = _load_store(db) if keep_manual else None
    manual_fac = [r for r in (existing or {}).get("factory_sales", []) if r.get("source") == "manual"]
    manual_fra = [r for r in (existing or {}).get("franchise_sales", []) if r.get("source") == "manual"]
    saved_recipes = (existing or {}).get("custom_recipes", [])

    fresh = _build_from_sources(db, force_refresh=force_refresh)
    fresh["factory_sales"] = manual_fac + fresh["factory_sales"]
    fresh["franchise_sales"] = manual_fra + fresh["franchise_sales"]
    fresh["custom_recipes"] = saved_recipes
    _save_store(db, fresh)
    return _meta_lists(fresh)


@router.post("/recipe")
def save_custom_recipe(payload: CustomRecipeIn, db: Session = Depends(get_db)):
    """Add or update a custom food recipe (with g/kg/ml/L/pack/piece ingredients) directly from the website."""
    data = _load_store(db) or {
        "last_synced_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "factory_sales": [],
        "franchise_sales": [],
        "custom_recipes": [],
    }
    recipes = data.setdefault("custom_recipes", [])

    ings = [
        {
            "name": i.name.strip(),
            "qty_per_unit": round(float(i.qty_per_unit), 4),
            "unit": i.unit.strip() or "piece",
            "cost": round(float(i.cost), 2),
        }
        for i in payload.ingredients
        if i.name.strip()
    ]
    making_cost = round(sum(i["cost"] for i in ings), 2)
    sale_price = round(float(payload.sale_price), 2)
    profit = round(sale_price - making_cost, 2)
    rm_pct = round((making_cost * 100.0 / sale_price), 2) if sale_price > 0 else 0.0
    margin_pct = round((profit * 100.0 / sale_price), 2) if sale_price > 0 else 0.0

    rec_id = payload.id or f"rec_{uuid.uuid4().hex[:10]}"
    new_rec = {
        "id": rec_id,
        "name": payload.name.strip(),
        "category": payload.category.strip() or "Burger",
        "size": payload.size.strip() or "Standard",
        "cheese": payload.cheese.strip() or "No Cheese",
        "ingredients": ings,
        "making_cost": making_cost,
        "sale_price": sale_price,
        "profit": profit,
        "rm_pct": rm_pct,
        "margin_pct": margin_pct,
        "classification": "High Margin" if margin_pct >= 50 else ("Medium Margin" if margin_pct >= 35 else "Low Margin"),
        "is_custom": True,
    }

    idx = next((k for k, r in enumerate(recipes) if r.get("id") == rec_id or r.get("name", "").lower() == new_rec["name"].lower()), None)
    if idx is not None:
        recipes[idx] = new_rec
    else:
        recipes.insert(0, new_rec)

    _save_store(db, data)
    return {"recipe": new_rec, "data": _meta_lists(data)}


@router.delete("/recipe/{recipe_id}")
def delete_custom_recipe(recipe_id: str, db: Session = Depends(get_db)):
    data = _load_store(db)
    if not data:
        raise HTTPException(status_code=404, detail="No data loaded")
    recipes = data.get("custom_recipes", [])
    before = len(recipes)
    data["custom_recipes"] = [r for r in recipes if r.get("id") != recipe_id]
    if len(data["custom_recipes"]) == before:
        raise HTTPException(status_code=404, detail="Custom recipe not found")
    _save_store(db, data)
    return {"deleted": recipe_id, "data": _meta_lists(data)}


@router.post("/factory-sale")
def add_factory_sale(payload: FactorySaleIn, db: Session = Depends(get_db)):
    data = _load_store(db) or {"last_synced_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"), "factory_sales": [], "franchise_sales": []}
    row = {
        "id": f"fac_{uuid.uuid4().hex[:10]}",
        "period": payload.period.strip() or "Manual Entry",
        "franchise": resolve_franchise_for_outlet(payload.outlet, payload.franchise),
        "outlet": payload.outlet.strip(),
        "raw_material": payload.raw_material.strip(),
        "category": payload.category.strip() or "Raw Material",
        "qty": round(float(payload.qty), 2),
        "packs": round(float(payload.packs), 2) if payload.packs is not None else None,
        "unit": payload.unit.strip() or "Units",
        "amount": round(float(payload.amount), 2),
        "source": "manual",
    }
    data["factory_sales"].insert(0, row)
    data["last_synced_at"] = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    _save_store(db, data)
    return {"record": row, "data": _meta_lists(data)}


@router.put("/factory-sale/{record_id}")
def update_factory_sale(record_id: str, payload: FactorySaleIn, db: Session = Depends(get_db)):
    data = _load_store(db)
    if not data:
        raise HTTPException(status_code=404, detail="No data loaded")
    found = None
    for r in data["factory_sales"]:
        if r.get("id") == record_id:
            r["period"] = payload.period.strip() or r["period"]
            r["outlet"] = payload.outlet.strip() or r["outlet"]
            r["franchise"] = resolve_franchise_for_outlet(r["outlet"], payload.franchise)
            r["raw_material"] = payload.raw_material.strip() or r["raw_material"]
            r["category"] = payload.category.strip() or r["category"]
            r["qty"] = round(float(payload.qty), 2)
            r["packs"] = round(float(payload.packs), 2) if payload.packs is not None else None
            r["unit"] = payload.unit.strip() or r["unit"]
            r["amount"] = round(float(payload.amount), 2)
            found = r
            break
    if not found:
        raise HTTPException(status_code=404, detail="Factory sale record not found")
    _save_store(db, data)
    return {"record": found, "data": _meta_lists(data)}


@router.delete("/factory-sale/{record_id}")
def delete_factory_sale(record_id: str, db: Session = Depends(get_db)):
    data = _load_store(db)
    if not data:
        raise HTTPException(status_code=404, detail="No data loaded")
    before = len(data["factory_sales"])
    data["factory_sales"] = [r for r in data["factory_sales"] if r.get("id") != record_id]
    if len(data["factory_sales"]) == before:
        raise HTTPException(status_code=404, detail="Factory sale record not found")
    _save_store(db, data)
    return {"deleted": record_id, "data": _meta_lists(data)}


@router.post("/franchise-sale")
def add_franchise_sale(payload: FranchiseSaleIn, db: Session = Depends(get_db)):
    data = _load_store(db) or {"last_synced_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"), "factory_sales": [], "franchise_sales": []}
    total = payload.total_qty if payload.total_qty is not None else (payload.individual_qty + payload.combo_qty)
    row = {
        "id": f"fra_{uuid.uuid4().hex[:10]}",
        "period": payload.period.strip() or "Manual Entry",
        "franchise": resolve_franchise_for_outlet(payload.outlet, payload.franchise),
        "outlet": payload.outlet.strip(),
        "food_item": payload.food_item.strip(),
        "category": payload.category.strip() or "Food Item",
        "individual_qty": round(float(payload.individual_qty), 2),
        "combo_qty": round(float(payload.combo_qty), 2),
        "total_qty": round(float(total), 2),
        "unit": payload.unit.strip() or "Units",
        "sales_amount": round(float(payload.sales_amount), 2),
        "making_cost_per_unit": round(float(payload.making_cost_per_unit), 2) if payload.making_cost_per_unit is not None else None,
        "source": "manual",
    }
    data["franchise_sales"].insert(0, row)
    data["last_synced_at"] = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    _save_store(db, data)
    return {"record": row, "data": _meta_lists(data)}


@router.put("/franchise-sale/{record_id}")
def update_franchise_sale(record_id: str, payload: FranchiseSaleIn, db: Session = Depends(get_db)):
    data = _load_store(db)
    if not data:
        raise HTTPException(status_code=404, detail="No data loaded")
    found = None
    total = payload.total_qty if payload.total_qty is not None else (payload.individual_qty + payload.combo_qty)
    for r in data["franchise_sales"]:
        if r.get("id") == record_id:
            r["period"] = payload.period.strip() or r["period"]
            r["outlet"] = payload.outlet.strip() or r["outlet"]
            r["franchise"] = resolve_franchise_for_outlet(r["outlet"], payload.franchise)
            r["food_item"] = payload.food_item.strip() or r["food_item"]
            r["category"] = payload.category.strip() or r["category"]
            r["individual_qty"] = round(float(payload.individual_qty), 2)
            r["combo_qty"] = round(float(payload.combo_qty), 2)
            r["total_qty"] = round(float(total), 2)
            r["unit"] = payload.unit.strip() or r["unit"]
            r["sales_amount"] = round(float(payload.sales_amount), 2)
            r["making_cost_per_unit"] = (
                round(float(payload.making_cost_per_unit), 2)
                if payload.making_cost_per_unit is not None
                else None
            )
            found = r
            break
    if not found:
        raise HTTPException(status_code=404, detail="Franchise sale record not found")
    _save_store(db, data)
    return {"record": found, "data": _meta_lists(data)}


@router.delete("/franchise-sale/{record_id}")
def delete_franchise_sale(record_id: str, db: Session = Depends(get_db)):
    data = _load_store(db)
    if not data:
        raise HTTPException(status_code=404, detail="No data loaded")
    before = len(data["franchise_sales"])
    data["franchise_sales"] = [r for r in data["franchise_sales"] if r.get("id") != record_id]
    if len(data["franchise_sales"]) == before:
        raise HTTPException(status_code=404, detail="Franchise sale record not found")
    _save_store(db, data)
    return {"deleted": record_id, "data": _meta_lists(data)}


@router.get("/export")
def export_factory_franchise_excel(
    scope: str = Query("all", description="'factory', 'franchise', or 'all'"),
    db: Session = Depends(get_db),
):
    data = _load_store(db)
    if not data:
        raise HTTPException(status_code=404, detail="No Factory & Franchise data loaded yet.")

    wb = openpyxl.Workbook()
    header_fill = PatternFill(start_color="1E293B", end_color="1E293B", fill_type="solid")
    header_font = Font(color="FFFFFF", bold=True, size=11)

    def _style_headers(ws, headers: List[str]):
        ws.append(headers)
        for col_idx in range(1, len(headers) + 1):
            cell = ws.cell(row=1, column=col_idx)
            cell.fill = header_fill
            cell.font = header_font
            cell.alignment = Alignment(horizontal="center", vertical="center")

    first_sheet = True
    if scope in ("all", "factory"):
        ws = wb.active
        ws.title = "Factory Raw Material Sales"
        first_sheet = False
        _style_headers(ws, ["Period", "Franchise (Outlet)", "Raw Material", "Category", "Qty", "Packs", "Unit", "Amount (₹)", "Source"])
        for r in data.get("factory_sales", []):
            ws.append([
                r.get("period", ""),
                r.get("outlet", ""),
                r.get("raw_material", ""),
                r.get("category", ""),
                r.get("qty", 0),
                r.get("packs") if r.get("packs") is not None else "",
                r.get("unit", ""),
                r.get("amount", 0),
                r.get("source", ""),
            ])

    if scope in ("all", "franchise"):
        ws2 = wb.active if first_sheet else wb.create_sheet("Franchise Food Sales")
        ws2.title = "Franchise Food Sales"
        _style_headers(ws2, ["Period", "Franchise (Outlet)", "Food Item", "Category", "Individual Qty", "Combo Qty", "Total Qty", "Unit", "Sales Amount (₹)", "Source"])
        for r in data.get("franchise_sales", []):
            ws2.append([
                r.get("period", ""),
                r.get("outlet", ""),
                r.get("food_item", ""),
                r.get("category", ""),
                r.get("individual_qty", 0),
                r.get("combo_qty", 0),
                r.get("total_qty", 0),
                r.get("unit", ""),
                r.get("sales_amount", 0),
                r.get("source", ""),
            ])

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    filename = f"Factory_Franchise_{scope}_{datetime.now().strftime('%Y%m%d_%H%M')}.xlsx"
    return StreamingResponse(
        buf,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
