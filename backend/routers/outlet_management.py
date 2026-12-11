from __future__ import annotations

import csv
import io
import json
from typing import Any, Dict, List, Optional
from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session
import openpyxl

from backend.database import get_db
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
from backend.services.outlet_mgmt_service import (
    convert_to_base,
    ensure_default_csv_imported,
    ensure_seeded_catalog,
    format_base_qty,
    import_location_wise_sales_csv,
    import_purchase_excel_or_csv,
    import_sales_excel_or_csv,
    normalize_unit,
)

router = APIRouter(prefix="/api/outlet-mgmt", tags=["Outlet Management"])


class CategoryCreate(BaseModel):
    name: str
    description: Optional[str] = None


class FoodItemCreate(BaseModel):
    category_id: int
    name: str
    variant_name: str = "Standard"
    sale_price: Optional[float] = None


class RecipeIngredientIn(BaseModel):
    raw_material_name: str
    quantity_required: float
    unit: str


class RecipeUpdateIn(BaseModel):
    notes: Optional[str] = None
    ingredients: List[RecipeIngredientIn]


class PurchaseCreateIn(BaseModel):
    outlet_id: int
    raw_material_name: str
    purchase_date: str
    quantity: float
    unit: str
    rate: Optional[float] = None
    total_amount: Optional[float] = None
    supplier_name: Optional[str] = None
    notes: Optional[str] = None


class WastageCreateIn(BaseModel):
    outlet_id: int
    raw_material_name: str
    wastage_date: str
    quantity: float
    unit: str
    reason: Optional[str] = None


@router.get("/bootstrap")
def get_bootstrap(db: Session = Depends(get_db)):
    ensure_default_csv_imported(db)

    # Outlets that have sales or purchases or active outlets
    outlets = db.query(Outlet).filter(Outlet.is_active == True).order_by(Outlet.official_name).all()
    categories = db.query(RmCategory).order_by(RmCategory.name).all()
    food_items = db.query(RmFoodItem).order_by(RmFoodItem.name).all()
    variants = db.query(RmItemVariant).order_by(RmItemVariant.id).all()
    raw_materials = db.query(RmRawMaterial).order_by(RmRawMaterial.name).all()
    suppliers = db.query(RmSupplier).order_by(RmSupplier.name).all()

    date_pairs = (
        db.query(RmSale.sale_date, RmSale.end_date, RmSale.source_file)
        .distinct()
        .all()
    )

    return {
        "outlets": [{"id": o.id, "name": o.official_name, "code": o.code} for o in outlets],
        "categories": [{"id": c.id, "name": c.name, "description": c.description} for c in categories],
        "food_items": [{"id": f.id, "category_id": f.category_id, "name": f.name} for f in food_items],
        "variants": [
            {
                "id": v.id,
                "food_item_id": v.food_item_id,
                "variant_name": v.variant_name,
                "sale_price": v.sale_price,
            }
            for v in variants
        ],
        "raw_materials": [
            {"id": rm.id, "name": rm.name, "default_unit": rm.default_unit} for rm in raw_materials
        ],
        "suppliers": [{"id": s.id, "name": s.name} for s in suppliers],
        "date_ranges": [
            {"start_date": d[0], "end_date": d[1], "source_file": d[2]} for d in date_pairs
        ],
    }


@router.post("/import-sales-csv")
async def upload_sales_csv(
    file: UploadFile = File(...),
    start_date: Optional[str] = Query(None),
    end_date: Optional[str] = Query(None),
    db: Session = Depends(get_db),
):
    content = await file.read()
    try:
        return import_sales_excel_or_csv(
            db, content, file.filename or "sales_report.xlsx", start_date, end_date
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("/import-purchase-excel")
async def upload_purchase_excel(
    file: UploadFile = File(...),
    purchase_date: Optional[str] = Query(None),
    db: Session = Depends(get_db),
):
    content = await file.read()
    try:
        return import_purchase_excel_or_csv(
            db, content, file.filename or "purchase_report.xlsx", purchase_date
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("/categories")
def create_category(payload: CategoryCreate, db: Session = Depends(get_db)):
    ensure_seeded_catalog(db)
    name = payload.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="Category name is required")
    existing = db.query(RmCategory).filter(RmCategory.name == name).first()
    if existing:
        raise HTTPException(status_code=400, detail="Category already exists")
    c = RmCategory(name=name, description=payload.description)
    db.add(c)
    db.commit()
    db.refresh(c)
    return {"id": c.id, "name": c.name, "description": c.description}


@router.delete("/categories/{category_id}")
def delete_category(category_id: int, db: Session = Depends(get_db)):
    c = db.query(RmCategory).filter(RmCategory.id == category_id).first()
    if not c:
        raise HTTPException(status_code=404, detail="Category not found")
    db.delete(c)
    db.commit()
    return {"status": "deleted"}


@router.post("/items")
def create_food_item(payload: FoodItemCreate, db: Session = Depends(get_db)):
    ensure_seeded_catalog(db)
    name = payload.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="Item name is required")
    item = (
        db.query(RmFoodItem)
        .filter(RmFoodItem.category_id == payload.category_id, RmFoodItem.name == name)
        .first()
    )
    if not item:
        item = RmFoodItem(category_id=payload.category_id, name=name)
        db.add(item)
        db.flush()

    variant = RmItemVariant(
        food_item_id=item.id,
        variant_name=payload.variant_name.strip() or "Standard",
        csv_aliases_json=json.dumps([name.lower()]),
        sale_price=payload.sale_price,
    )
    db.add(variant)
    db.commit()
    db.refresh(item)
    db.refresh(variant)
    return {
        "food_item": {"id": item.id, "category_id": item.category_id, "name": item.name},
        "variant": {
            "id": variant.id,
            "food_item_id": variant.food_item_id,
            "variant_name": variant.variant_name,
            "sale_price": variant.sale_price,
        },
    }


@router.delete("/items/{item_id}")
def delete_food_item(item_id: int, db: Session = Depends(get_db)):
    item = db.query(RmFoodItem).filter(RmFoodItem.id == item_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Food item not found")
    db.delete(item)
    db.commit()
    return {"status": "deleted"}


@router.get("/recipes/{variant_id}")
def get_variant_recipe(variant_id: int, db: Session = Depends(get_db)):
    recipe = (
        db.query(RmRecipe)
        .filter(RmRecipe.variant_id == variant_id, RmRecipe.is_active == True)
        .order_by(RmRecipe.version.desc())
        .first()
    )
    if not recipe:
        return {"variant_id": variant_id, "version": 0, "notes": None, "ingredients": []}
    return {
        "id": recipe.id,
        "variant_id": variant_id,
        "version": recipe.version,
        "notes": recipe.notes,
        "ingredients": [
            {
                "raw_material_id": ing.raw_material_id,
                "raw_material_name": ing.raw_material.name,
                "quantity_required": ing.quantity_required,
                "unit": ing.unit,
            }
            for ing in recipe.ingredients
        ],
    }


@router.put("/recipes/{variant_id}")
def save_variant_recipe(variant_id: int, payload: RecipeUpdateIn, db: Session = Depends(get_db)):
    variant = db.query(RmItemVariant).filter(RmItemVariant.id == variant_id).first()
    if not variant:
        raise HTTPException(status_code=404, detail="Variant not found")

    prev = (
        db.query(RmRecipe)
        .filter(RmRecipe.variant_id == variant_id, RmRecipe.is_active == True)
        .order_by(RmRecipe.version.desc())
        .first()
    )
    next_version = (prev.version + 1) if prev else 1
    if prev:
        db.query(RmRecipe).filter(RmRecipe.variant_id == variant_id).update({"is_active": False})

    recipe = RmRecipe(
        variant_id=variant_id,
        version=next_version,
        is_active=True,
        notes=payload.notes or "Updated manually",
    )
    db.add(recipe)
    db.flush()

    for ing in payload.ingredients:
        rm_name = ing.raw_material_name.strip().upper()
        if not rm_name or ing.quantity_required <= 0:
            continue
        unit = normalize_unit(ing.unit)
        rm = db.query(RmRawMaterial).filter(RmRawMaterial.name == rm_name).first()
        if not rm:
            rm = RmRawMaterial(name=rm_name, default_unit=unit)
            db.add(rm)
            db.flush()
        db.add(
            RmRecipeIngredient(
                recipe_id=recipe.id,
                raw_material_id=rm.id,
                quantity_required=float(ing.quantity_required),
                unit=unit,
            )
        )

    db.commit()
    return get_variant_recipe(variant_id, db)


@router.get("/purchases")
def list_purchases(outlet_id: Optional[int] = None, db: Session = Depends(get_db)):
    q = db.query(RmPurchase)
    if outlet_id:
        q = q.filter(RmPurchase.outlet_id == outlet_id)
    rows = q.order_by(RmPurchase.purchase_date.desc(), RmPurchase.id.desc()).all()
    return [
        {
            "id": p.id,
            "outlet_id": p.outlet_id,
            "outlet_name": p.outlet.official_name if p.outlet else "",
            "raw_material_id": p.raw_material_id,
            "raw_material_name": p.raw_material.name if p.raw_material else "",
            "purchase_date": p.purchase_date,
            "quantity": p.quantity,
            "unit": p.unit,
            "rate": p.rate,
            "total_amount": p.total_amount,
            "supplier_name": p.supplier.name if p.supplier else None,
            "notes": p.notes,
        }
        for p in rows
    ]


@router.post("/purchases")
def create_purchase(payload: PurchaseCreateIn, db: Session = Depends(get_db)):
    rm_name = payload.raw_material_name.strip().upper()
    if not rm_name or payload.quantity <= 0:
        raise HTTPException(status_code=400, detail="Raw material and positive quantity are required")
    unit = normalize_unit(payload.unit)

    rm = db.query(RmRawMaterial).filter(RmRawMaterial.name == rm_name).first()
    if not rm:
        rm = RmRawMaterial(name=rm_name, default_unit=unit)
        db.add(rm)
        db.flush()

    supplier_id = None
    if payload.supplier_name and payload.supplier_name.strip():
        s_name = payload.supplier_name.strip()
        sup = db.query(RmSupplier).filter(RmSupplier.name == s_name).first()
        if not sup:
            sup = RmSupplier(name=s_name)
            db.add(sup)
            db.flush()
        supplier_id = sup.id

    total_amt = payload.total_amount
    if total_amt is None and payload.rate is not None:
        total_amt = round(payload.quantity * payload.rate, 2)

    p = RmPurchase(
        outlet_id=payload.outlet_id,
        raw_material_id=rm.id,
        supplier_id=supplier_id,
        purchase_date=payload.purchase_date,
        quantity=float(payload.quantity),
        unit=unit,
        rate=payload.rate,
        total_amount=total_amt,
        notes=payload.notes,
    )
    db.add(p)

    base_qty, base_unit = convert_to_base(payload.quantity, unit)
    db.add(
        RmStockTransaction(
            outlet_id=payload.outlet_id,
            raw_material_id=rm.id,
            tx_type="purchase",
            quantity_base=base_qty,
            base_unit=base_unit,
            tx_date=payload.purchase_date,
            ref_note=payload.notes,
        )
    )
    db.commit()
    db.refresh(p)
    return {"id": p.id, "status": "saved"}


@router.delete("/purchases/{purchase_id}")
def delete_purchase(purchase_id: int, db: Session = Depends(get_db)):
    p = db.query(RmPurchase).filter(RmPurchase.id == purchase_id).first()
    if not p:
        raise HTTPException(status_code=404, detail="Purchase not found")
    db.delete(p)
    db.commit()
    return {"status": "deleted"}


@router.get("/wastage")
def list_wastage(outlet_id: Optional[int] = None, db: Session = Depends(get_db)):
    q = db.query(RmWastage)
    if outlet_id:
        q = q.filter(RmWastage.outlet_id == outlet_id)
    rows = q.order_by(RmWastage.wastage_date.desc(), RmWastage.id.desc()).all()
    return [
        {
            "id": w.id,
            "outlet_id": w.outlet_id,
            "outlet_name": w.outlet.official_name if w.outlet else "",
            "raw_material_name": w.raw_material.name if w.raw_material else "",
            "wastage_date": w.wastage_date,
            "quantity": w.quantity,
            "unit": w.unit,
            "reason": w.reason,
        }
        for w in rows
    ]


@router.post("/wastage")
def create_wastage(payload: WastageCreateIn, db: Session = Depends(get_db)):
    rm_name = payload.raw_material_name.strip().upper()
    if not rm_name or payload.quantity <= 0:
        raise HTTPException(status_code=400, detail="Raw material and positive quantity are required")
    unit = normalize_unit(payload.unit)
    rm = db.query(RmRawMaterial).filter(RmRawMaterial.name == rm_name).first()
    if not rm:
        rm = RmRawMaterial(name=rm_name, default_unit=unit)
        db.add(rm)
        db.flush()

    w = RmWastage(
        outlet_id=payload.outlet_id,
        raw_material_id=rm.id,
        wastage_date=payload.wastage_date,
        quantity=float(payload.quantity),
        unit=unit,
        reason=payload.reason,
    )
    db.add(w)
    base_qty, base_unit = convert_to_base(payload.quantity, unit)
    db.add(
        RmStockTransaction(
            outlet_id=payload.outlet_id,
            raw_material_id=rm.id,
            tx_type="wastage",
            quantity_base=-base_qty,
            base_unit=base_unit,
            tx_date=payload.wastage_date,
            ref_note=payload.reason,
        )
    )
    db.commit()
    return {"id": w.id, "status": "saved"}


def _build_dashboard_data(
    db: Session,
    outlet_id: Optional[int],
    category_id: Optional[int],
    food_item_id: Optional[int],
    variant_id: Optional[int],
    start_date: Optional[str],
    end_date: Optional[str],
) -> Dict[str, Any]:
    ensure_default_csv_imported(db)

    # Filter variants
    vq = db.query(RmItemVariant).join(RmFoodItem)
    if variant_id:
        vq = vq.filter(RmItemVariant.id == variant_id)
    elif food_item_id:
        vq = vq.filter(RmItemVariant.food_item_id == food_item_id)
    elif category_id:
        vq = vq.filter(RmFoodItem.category_id == category_id)
    target_variants = vq.all()
    target_variant_ids = {v.id for v in target_variants}

    # Filter sales
    sq = db.query(RmSale)
    if outlet_id:
        sq = sq.filter(RmSale.outlet_id == outlet_id)
    if start_date:
        sq = sq.filter(RmSale.sale_date >= start_date)
    if end_date:
        sq = sq.filter(RmSale.sale_date <= end_date)
    if target_variant_ids:
        sq = sq.filter(RmSale.variant_id.in_(target_variant_ids))
    sales_rows = sq.all()

    # Variant-wise aggregation (NEVER combining Small, Big, Bigger!)
    variant_agg: Dict[int, Dict[str, Any]] = {}
    for v in target_variants:
        variant_agg[v.id] = {
            "variant_id": v.id,
            "food_item_id": v.food_item_id,
            "food_item_name": v.food_item.name if v.food_item else "",
            "category_name": v.food_item.category.name if (v.food_item and v.food_item.category) else "",
            "variant_name": v.variant_name,
            "qty_sold": 0.0,
            "sales_amount": 0.0,
        }
    for s in sales_rows:
        if s.variant_id in variant_agg:
            variant_agg[s.variant_id]["qty_sold"] += float(s.quantity or 0.0)
            variant_agg[s.variant_id]["sales_amount"] += float(s.amount or 0.0)

    variant_sales = [
        row for row in variant_agg.values() if row["qty_sold"] > 0 or variant_id or food_item_id
    ]
    total_qty_sold = sum(r["qty_sold"] for r in variant_sales)
    total_sales_amount = sum(r["sales_amount"] for r in variant_sales)

    # Active recipes & consumption per raw material
    req_by_rm: Dict[int, Dict[str, Any]] = {}
    variant_recipes: List[Dict[str, Any]] = []
    for v in target_variants:
        sold_for_v = variant_agg[v.id]["qty_sold"]
        recipe = (
            db.query(RmRecipe)
            .filter(RmRecipe.variant_id == v.id, RmRecipe.is_active == True)
            .order_by(RmRecipe.version.desc())
            .first()
        )
        ing_list = []
        if recipe:
            for ing in recipe.ingredients:
                rm = ing.raw_material
                base_per_unit, base_unit = convert_to_base(ing.quantity_required, ing.unit)
                total_base = base_per_unit * sold_for_v
                fmt_total = format_base_qty(total_base, base_unit)
                ing_list.append({
                    "raw_material_id": rm.id,
                    "raw_material_name": rm.name,
                    "qty_per_unit": ing.quantity_required,
                    "unit": ing.unit,
                    "total_consumed_display": fmt_total["display"] if sold_for_v > 0 else "0",
                })
                if rm.id not in req_by_rm:
                    req_by_rm[rm.id] = {
                        "raw_material_id": rm.id,
                        "raw_material_name": rm.name,
                        "base_unit": base_unit,
                        "required_base": 0.0,
                    }
                req_by_rm[rm.id]["required_base"] += total_base
        if v.id == variant_id or sold_for_v > 0 or food_item_id:
            variant_recipes.append({
                "variant_id": v.id,
                "label": f"{v.food_item.name} ({v.variant_name})" if v.food_item else v.variant_name,
                "has_recipe": len(ing_list) > 0,
                "ingredients": ing_list,
            })

    # Purchases & Wastage for the selected outlet & date range
    pq = db.query(RmPurchase)
    wq = db.query(RmWastage)
    if outlet_id:
        pq = pq.filter(RmPurchase.outlet_id == outlet_id)
        wq = wq.filter(RmWastage.outlet_id == outlet_id)
    if start_date:
        pq = pq.filter(RmPurchase.purchase_date >= start_date)
        wq = wq.filter(RmWastage.wastage_date >= start_date)
    if end_date:
        pq = pq.filter(RmPurchase.purchase_date <= end_date)
        wq = wq.filter(RmWastage.wastage_date <= end_date)

    purch_by_rm: Dict[int, Dict[str, Any]] = {}
    for p in pq.all():
        b_qty, b_unit = convert_to_base(p.quantity, p.unit)
        if p.raw_material_id not in purch_by_rm:
            purch_by_rm[p.raw_material_id] = {
                "base_qty": 0.0,
                "base_unit": b_unit,
                "amount": 0.0,
                "has_amount": False,
            }
        purch_by_rm[p.raw_material_id]["base_qty"] += b_qty
        if p.total_amount is not None:
            purch_by_rm[p.raw_material_id]["amount"] += float(p.total_amount)
            purch_by_rm[p.raw_material_id]["has_amount"] = True

    wastage_by_rm: Dict[int, float] = {}
    for w in wq.all():
        b_qty, _ = convert_to_base(w.quantity, w.unit)
        wastage_by_rm[w.raw_material_id] = wastage_by_rm.get(w.raw_material_id, 0.0) + b_qty

    ingredient_comparison: List[Dict[str, Any]] = []
    total_making_cost: Optional[float] = 0.0
    any_missing_cost = False
    total_purchase_amount: float = 0.0
    has_any_purchase = False

    for rm_id, req in sorted(req_by_rm.items(), key=lambda kv: kv[1]["raw_material_name"]):
        b_unit = req["base_unit"]
        req_base = req["required_base"]
        waste_base = wastage_by_rm.get(rm_id, 0.0)
        p_info = purch_by_rm.get(rm_id)

        if p_info:
            has_any_purchase = True
            p_base = p_info["base_qty"]
            rem_base = p_base - req_base - waste_base
            p_disp = format_base_qty(p_base, b_unit)["display"]
            rem_disp = format_base_qty(rem_base, b_unit)["display"]
            if p_info["has_amount"] and p_base > 0:
                unit_cost_base = p_info["amount"] / p_base
                making_cost = round(unit_cost_base * req_base, 2)
                total_making_cost = (total_making_cost or 0.0) + making_cost
                total_purchase_amount += p_info["amount"]
            else:
                making_cost = None
                any_missing_cost = True
        else:
            p_disp = "Missing Data"
            rem_disp = "Missing Data"
            making_cost = None
            any_missing_cost = True

        ingredient_comparison.append({
            "raw_material_id": rm_id,
            "raw_material_name": req["raw_material_name"],
            "required_display": format_base_qty(req_base, b_unit)["display"],
            "purchased_display": p_disp,
            "consumed_display": format_base_qty(req_base, b_unit)["display"],
            "wastage_display": format_base_qty(waste_base, b_unit)["display"] if waste_base > 0 else "0",
            "remaining_display": rem_disp,
            "making_cost": making_cost,
        })

    # Outlet-wise comparison across all outlets for the filtered item/variant
    outlet_comp_q = db.query(RmSale)
    if start_date:
        outlet_comp_q = outlet_comp_q.filter(RmSale.sale_date >= start_date)
    if end_date:
        outlet_comp_q = outlet_comp_q.filter(RmSale.sale_date <= end_date)
    if target_variant_ids:
        outlet_comp_q = outlet_comp_q.filter(RmSale.variant_id.in_(target_variant_ids))
    comp_map: Dict[int, Dict[str, Any]] = {}
    for s in outlet_comp_q.all():
        if s.outlet_id not in comp_map:
            comp_map[s.outlet_id] = {
                "outlet_id": s.outlet_id,
                "outlet_name": s.outlet.official_name if s.outlet else "",
                "qty_sold": 0.0,
                "sales_amount": 0.0,
            }
        comp_map[s.outlet_id]["qty_sold"] += float(s.quantity or 0.0)
        comp_map[s.outlet_id]["sales_amount"] += float(s.amount or 0.0)

    outlet_comparison = sorted(comp_map.values(), key=lambda x: x["sales_amount"], reverse=True)

    est_profit = (
        round(total_sales_amount - total_making_cost, 2)
        if (not any_missing_cost and total_making_cost is not None and has_any_purchase)
        else None
    )

    return {
        "summary": {
            "total_qty_sold": round(total_qty_sold, 2),
            "total_sales_amount": round(total_sales_amount, 2),
            "total_purchase_amount": round(total_purchase_amount, 2) if has_any_purchase else None,
            "total_making_cost": round(total_making_cost, 2) if (not any_missing_cost and has_any_purchase) else None,
            "estimated_gross_profit": est_profit,
        },
        "variant_sales": variant_sales,
        "variant_recipes": variant_recipes,
        "ingredient_comparison": ingredient_comparison,
        "outlet_comparison": outlet_comparison,
    }


@router.get("/dashboard")
def get_dashboard(
    outlet_id: Optional[int] = None,
    category_id: Optional[int] = None,
    food_item_id: Optional[int] = None,
    variant_id: Optional[int] = None,
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    db: Session = Depends(get_db),
):
    return _build_dashboard_data(
        db, outlet_id, category_id, food_item_id, variant_id, start_date, end_date
    )


@router.get("/export")
def export_report(
    report_type: str = Query("variant_sales"),
    fmt: str = Query("xlsx"),
    outlet_id: Optional[int] = None,
    category_id: Optional[int] = None,
    food_item_id: Optional[int] = None,
    variant_id: Optional[int] = None,
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    db: Session = Depends(get_db),
):
    dash = _build_dashboard_data(db, outlet_id, category_id, food_item_id, variant_id, start_date, end_date)
    headers: List[str] = []
    rows: List[List[Any]] = []

    if report_type in ("location_sales", "outlet_profit"):
        headers = ["Outlet", "Qty Sold", "Sales Amount (INR)"]
        rows = [[r["outlet_name"], r["qty_sold"], r["sales_amount"]] for r in dash["outlet_comparison"]]
    elif report_type in ("item_sales", "variant_sales"):
        headers = ["Category", "Food Item", "Variant / Size", "Qty Sold", "Sales Amount (INR)"]
        rows = [
            [r["category_name"], r["food_item_name"], r["variant_name"], r["qty_sold"], r["sales_amount"]]
            for r in dash["variant_sales"]
        ]
    elif report_type == "purchases":
        headers = ["Outlet", "Raw Material", "Date", "Qty", "Unit", "Rate", "Total Amount", "Supplier"]
        for p in list_purchases(outlet_id, db):
            rows.append([p["outlet_name"], p["raw_material_name"], p["purchase_date"], p["quantity"], p["unit"], p["rate"], p["total_amount"], p["supplier_name"]])
    elif report_type == "recipes":
        headers = ["Item & Variant", "Ingredient", "Qty Required", "Unit"]
        for vr in dash["variant_recipes"]:
            for ing in vr["ingredients"]:
                rows.append([vr["label"], ing["raw_material_name"], ing["qty_per_unit"], ing["unit"]])
    elif report_type == "wastage":
        headers = ["Outlet", "Raw Material", "Date", "Qty", "Unit", "Reason"]
        for w in list_wastage(outlet_id, db):
            rows.append([w["outlet_name"], w["raw_material_name"], w["wastage_date"], w["quantity"], w["unit"], w["reason"]])
    else:
        # consumption, sales_vs_purchase, making_cost, remaining_stock
        headers = ["Raw Material", "Required (Making)", "Purchased", "Consumed", "Wastage", "Remaining Stock", "Making Cost (INR)"]
        rows = [
            [
                r["raw_material_name"],
                r["required_display"],
                r["purchased_display"],
                r["consumed_display"],
                r["wastage_display"],
                r["remaining_display"],
                r["making_cost"] if r["making_cost"] is not None else "Missing Data",
            ]
            for r in dash["ingredient_comparison"]
        ]

    if fmt.lower() == "csv":
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(headers)
        writer.writerows(rows)
        return StreamingResponse(
            io.BytesIO(buf.getvalue().encode("utf-8-sig")),
            media_type="text/csv",
            headers={"Content-Disposition": f"attachment; filename={report_type}.csv"},
        )

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = report_type[:31]
    ws.append(headers)
    for r in rows:
        ws.append(r)
    out = io.BytesIO()
    wb.save(out)
    out.seek(0)
    return StreamingResponse(
        out,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f"attachment; filename={report_type}.xlsx"},
    )
