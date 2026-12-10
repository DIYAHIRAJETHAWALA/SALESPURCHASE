"""
Dynamic parser and analytics service for DATA.xlsx.
Supports multi-block sheets, date/period detection, outlet normalization & alias master,
RM% calculation, Fries Report, Coffee & Chocolate Report, and Excel export.
"""
from __future__ import annotations

import json
import os
import re
from typing import Any, Dict, List, Optional, Tuple
import openpyxl

DATA_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "data")
DATA_XLSX_PATH = os.path.join(DATA_DIR, "DATA.xlsx")
DATA_XLSX_CACHE_PATH = os.path.join(DATA_DIR, "data_xlsx_cache.json")
ALIASES_JSON_PATH = os.path.join(DATA_DIR, "outlet_aliases.json")

_CACHE: Dict[str, Any] = {"mtime": None, "parsed": None}


def _to_float(val: Any) -> Optional[float]:
    if val is None or isinstance(val, bool):
        return None
    if isinstance(val, (int, float)):
        f = float(val)
        if f != f:  # NaN
            return None
        return f
    s = str(val).strip()
    if not s or s in ("-", "NaN", "nan", "#DIV/0!", "#VALUE!", "#REF!", "#N/A", "N/A"):
        return None
    s = s.replace(",", "").replace("₹", "").strip()
    try:
        return float(s)
    except ValueError:
        return None


def _clean_str(val: Any) -> str:
    if val is None:
        return ""
    return " ".join(str(val).replace("\n", " ").replace("<br>", " ").split()).strip()


def load_outlet_aliases() -> Dict[str, str]:
    if os.path.exists(ALIASES_JSON_PATH):
        try:
            with open(ALIASES_JSON_PATH, "r", encoding="utf-8") as f:
                data = json.load(f)
                if isinstance(data, dict):
                    return {str(k).strip().lower(): str(v).strip() for k, v in data.items() if str(v).strip()}
        except Exception:
            pass
    return {}


def save_outlet_aliases(aliases: Dict[str, str]) -> Dict[str, str]:
    os.makedirs(DATA_DIR, exist_ok=True)
    cleaned = {str(k).strip().lower(): str(v).strip() for k, v in aliases.items() if str(k).strip() and str(v).strip()}
    with open(ALIASES_JSON_PATH, "w", encoding="utf-8") as f:
        json.dump(cleaned, f, indent=2, ensure_ascii=False)
    _CACHE["mtime"] = None
    return cleaned


_CANONICAL_PATTERNS: List[Tuple[str, str]] = [
    ("adajan", "Adajan"),
    ("bhimrad", "Bhimrad"),
    ("nanpura", "Nanpura"),
    ("nanapura", "Nanpura"),
    ("motavaraccha", "Motavaraccha"),
    ("mota varachha", "Motavaraccha"),
    ("lp savani", "L P Savani"),
    ("l p savani", "L P Savani"),
    ("city light", "City Light"),
    ("baben", "Baben Bardoli"),
    ("narayan food", "Narayan Food"),
    ("kosamba", "Kosamba"),
    ("sravan chokdi", "Sravan Chokdi"),
    ("gadkhol", "Gadkhol Patiya"),
    ("gadhakhol", "Gadkhol Patiya"),
    ("gidc", "GIDC Ankleshwar"),
    ("ankhleshwar", "GIDC Ankleshwar"),
    ("city centre", "City Centre"),
    ("city center", "City Centre"),
    ("bhaili", "Bhaili"),
    ("pariwar", "Pariwar Char Rasta"),
    ("udhna", "Udhna"),
    ("maneja", "Maneja"),
    ("rander", "Rander Road"),
    ("gotri", "Gotri"),
    ("pandesara", "Pandesara"),
    ("dairy circle", "Dairy Circle"),
    ("baroda dairy", "Dairy Circle"),
    ("rajpipla", "Rajpipla"),
    ("rajpipala", "Rajpipla"),
    ("uma char", "Uma Char Rasta"),
    ("manjalpur", "Manjalpur"),
    ("subhanpura", "Subhanpura"),
    ("bardoli city", "Bardoli City"),
    ("bardoli", "Bardoli City"),
    ("sangam char", "Sangam Char Rasta"),
    ("chhani", "Chhani Jakat Naka"),
    ("sita nagar", "Sita Nagar Chowk"),
    ("sitanagar", "Sita Nagar Chowk"),
    ("dindoli", "Dindoli"),
    ("chokhandi", "Chokhandi"),
    ("tarsali", "Tarsali"),
    ("panchvati", "Panchvati Circle"),
    ("piplod", "Piplod"),
    ("piramal", "Piraman Naka"),
    ("piraman", "Piraman Naka"),
    ("mahadev enterprise", "Piraman Naka"),
    ("nikol", "Nikol"),
    ("nava naroda", "Nava Naroda"),
    ("padra", "Padra"),
    ("godadara", "Godadara"),
    ("bodeli", "Bodeli"),
    ("sardar patel mall", "Sardar Mall"),
    ("sardar mall", "Sardar Mall"),
    ("begumpura", "Begumpura"),
    ("begampura", "Begumpura"),
    ("ajwa", "Ajwa Road"),
    ("dabhoi", "Dabhoi"),
    ("karjan", "Karjan"),
    ("parul", "Parul University"),
    ("palanpur", "Palanpur"),
    ("fatehganj", "Fatehganj"),
    ("atladara", "Atladara"),
    ("prateen", "Prateen Chokdi"),
    ("bandra", "Bandra"),
    ("por", "Por"),
    ("pal", "Pal"),
]


_SKIP_OUTLET_LABELS = {
    "", "outlet", "outlets", "location", "location outlet", "outlet location", "mf",
    "total", "grand total", "all items", "warehouse", "outside", "direct", "no_mf",
    "city", "sr.no", "sr no", "sr no.", "date", "items", "item",
}


def normalize_outlet_name(raw: str, aliases: Optional[Dict[str, str]] = None) -> str:
    s = _clean_str(raw)
    if not s:
        return ""
    low = s.lower().strip()
    if aliases and low in aliases:
        return aliases[low]
    # Remove OUT-xxx codes, parenthetical prefixes/suffixes for matching
    cleaned = re.sub(r"\bout-\d+\b", "", low)
    cleaned = re.sub(r"\bmf-\d+\b", "", cleaned)
    cleaned = re.sub(r"[^a-z0-9\s]", " ", cleaned)
    cleaned = " ".join(cleaned.split())
    if not cleaned or cleaned in _SKIP_OUTLET_LABELS:
        return ""
    if aliases and cleaned in aliases:
        return aliases[cleaned]
    for pat, canonical in _CANONICAL_PATTERNS:
        if pat == "pal" and cleaned not in ("pal", "pal raj"):
            continue
        if pat == "por" and cleaned != "por":
            continue
        if pat in cleaned:
            return canonical
    # Fallback: title-case original without OUT-xxx
    return " ".join(re.sub(r"\bOUT-\d+\b", "", s, flags=re.I).split()).strip(" -")


def _is_skip_outlet(raw: str) -> bool:
    s = _clean_str(raw).lower()
    if not s or s in _SKIP_OUTLET_LABELS:
        return True
    if s.startswith("total") or s.startswith("date") or s.startswith("out-") or s.startswith("mf-"):
        return True
    if re.match(r"^[\d.,\-%]+$", s):
        return True
    if "shiv shakti enterprise" in s or "rangdutt" in s or "param" == s:
        return True
    return False


def _calc_rm_pct(purch_amt: Optional[float], sales_amt: Optional[float]) -> Optional[float]:
    if purch_amt is None or sales_amt is None or sales_amt <= 0:
        return None
    return round((purch_amt * 100.0) / sales_amt, 2)


def _normalize_period(raw: str, fallback: str) -> str:
    s = _clean_str(raw)
    if not s:
        return fallback
    s = re.sub(r"^date\s*[:\-]*\s*", "", s, flags=re.I).strip()
    return s or fallback


def _parse_rm_sheet(ws, aliases: Dict[str, str]) -> List[Dict[str, Any]]:
    """Parse all side-by-side financial RM% blocks in the RM sheet."""
    records: List[Dict[str, Any]] = []
    max_r, max_c = ws.max_row, ws.max_column

    # Scan for header rows containing OUTLET + PURCHESE/PURCHASE + SALES
    for r in range(1, max_r + 1):
        for c in range(1, max_c + 1):
            val = _clean_str(ws.cell(r, c).value).lower()
            if val in ("outlet", "outlet (surat)", "outlet (bharuch)"):
                # Check if next cols are purchase & sales
                h1 = _clean_str(ws.cell(r, c + 1).value).lower()
                h2 = _clean_str(ws.cell(r, c + 2).value).lower()
                if ("purch" in h1 or "purches" in h1) and "sale" in h2:
                    # Find period label above (r-1 or r-2)
                    period = ""
                    for pr in (r - 1, r - 2, 1):
                        if pr >= 1:
                            cand = _clean_str(ws.cell(pr, c).value) or _clean_str(ws.cell(pr, max(1, c - 1)).value)
                            if cand and ("aug" in cand.lower() or "sept" in cand.lower() or "oct" in cand.lower() or "nov" in cand.lower() or "date" in cand.lower() or "/" in cand):
                                period = _normalize_period(cand, "RM Summary")
                                break
                    if not period:
                        period = f"RM ({val.upper()})"

                    for rr in range(r + 1, max_r + 1):
                        raw_out = _clean_str(ws.cell(rr, c).value)
                        if not raw_out:
                            break
                        if raw_out.lower().startswith("total") or "outlet" in raw_out.lower():
                            break
                        outlet = normalize_outlet_name(raw_out, aliases)
                        if not outlet:
                            continue
                        p_amt = _to_float(ws.cell(rr, c + 1).value)
                        s_amt = _to_float(ws.cell(rr, c + 2).value)
                        if p_amt is None and s_amt is None:
                            continue
                        records.append({
                            "sheet": "RM",
                            "period": period,
                            "item": "All Items (Financial RM%)",
                            "category": "Financial Summary",
                            "outlet_raw": raw_out,
                            "outlet": outlet,
                            "purchase_qty": None,
                            "purchase_unit": "₹",
                            "purchase_amount": p_amt,
                            "sales_qty": None,
                            "sales_unit": "₹",
                            "sales_amount": s_amt,
                            "diff_qty": None,
                            "diff_amount": round((s_amt or 0.0) - (p_amt or 0.0), 2) if (p_amt is not None and s_amt is not None) else None,
                            "rm_pct": _calc_rm_pct(p_amt, s_amt),
                        })
    return records


def _parse_item_blocks_sheet(ws, sheet_name: str, aliases: Dict[str, str], rates: Dict[str, float]) -> List[Dict[str, Any]]:
    """
    Parse multi-block item tables (ITEAM, SALES & PURCHES, burger & tikki pizza report)
    where each block has an 'Outlet' header column and Purchase/Sales/Diff columns.
    """
    records: List[Dict[str, Any]] = []
    max_r, max_c = ws.max_row, ws.max_column

    for r in range(1, max_r + 1):
        for c in range(1, max_c + 1):
            cell_low = _clean_str(ws.cell(r, c).value).lower()
            if cell_low != "outlet":
                continue

            # Inspect columns to the right until blank header
            col_headers: Dict[str, int] = {}
            for cc in range(c + 1, min(max_c + 1, c + 10)):
                h = _clean_str(ws.cell(r, cc).value).lower()
                if not h:
                    break
                if h in ("outlet", "city"):
                    break
                col_headers[h] = cc

            if not col_headers:
                continue

            # Determine item title from r-1 (or r-2) near column c
            item_title = ""
            for ir in (r - 1, r - 2):
                if ir >= 1:
                    for ic in range(max(1, c - 1), min(max_c + 1, c + 4)):
                        cand = _clean_str(ws.cell(ir, ic).value)
                        if cand and not cand.lower().startswith("date") and cand.lower() not in ("vadodara", "surat", "bharuch"):
                            item_title = cand
                            break
                if item_title:
                    break
            if not item_title:
                continue

            # Normalize item title
            item_clean = re.sub(r"\s+", " ", item_title).strip().title()
            if "Garlic Brad" in item_clean:
                item_clean = "Garlic Bread"
            elif "Sandwich Brad" in item_clean:
                item_clean = "Sandwich Bread"
            elif item_clean.lower() in ("pizza", "pizza base"):
                item_clean = "Pizza Base"
            elif item_clean.lower() in ("burger", "burger bun"):
                item_clean = "Burger Bun"

            # Find nearest date header above row r
            period = ""
            for dr in range(r - 1, 0, -1):
                for dc in range(max(1, c - 3), min(max_c + 1, c + 4)):
                    cand = _clean_str(ws.cell(dr, dc).value)
                    if cand and ("date" in cand.lower() or "aug" in cand.lower() or "sept" in cand.lower() or "oct" in cand.lower() or "nov" in cand.lower()):
                        period = _normalize_period(cand, sheet_name)
                        break
                if period:
                    break
            if not period:
                period = sheet_name

            # Map columns
            p_col = None
            p_pack_col = None
            s_col = None
            for h, cc in col_headers.items():
                if "total pic" in h or "total glass" in h:
                    if "coffee" in item_clean.lower():
                        s_col = cc
                    else:
                        p_col = cc
                elif "purches pack" in h:
                    p_pack_col = cc
                elif "purches" in h or "purchase" in h or "pureches" in h:
                    if p_col is None:
                        p_col = cc
                elif "sale" in h:
                    if s_col is None:
                        s_col = cc

            unit = "Pieces"
            if "coffee" in item_clean.lower():
                unit = "Glasses / Pouches"
            elif "fries" in item_clean.lower():
                unit = "Plates / Packs"

            # Read outlet rows below r
            for rr in range(r + 1, max_r + 1):
                raw_out = _clean_str(ws.cell(rr, c).value)
                if not raw_out:
                    break
                if raw_out.lower().startswith("total") or raw_out.lower() == "outlet":
                    break
                if _is_skip_outlet(raw_out):
                    continue
                outlet = normalize_outlet_name(raw_out, aliases)
                if not outlet:
                    continue

                p_qty = _to_float(ws.cell(rr, p_col).value) if p_col else None
                p_packs = _to_float(ws.cell(rr, p_pack_col).value) if p_pack_col else None
                s_qty = _to_float(ws.cell(rr, s_col).value) if s_col else None
                if p_qty is None and p_packs is None and s_qty is None:
                    continue

                eff_p = p_qty if p_qty is not None else p_packs
                diff_qty = round((eff_p or 0.0) - (s_qty or 0.0), 2) if (eff_p is not None and s_qty is not None) else None

                # Lookup rate if available
                rate = rates.get(item_clean.lower())
                s_amt = round(s_qty * rate, 2) if (s_qty is not None and rate) else None

                records.append({
                    "sheet": sheet_name.strip(),
                    "period": period,
                    "item": item_clean,
                    "category": "Item Purchase vs Sales",
                    "outlet_raw": raw_out,
                    "outlet": outlet,
                    "purchase_qty": eff_p,
                    "purchase_packs": p_packs,
                    "purchase_unit": unit,
                    "purchase_amount": None,
                    "sales_qty": s_qty,
                    "sales_unit": unit,
                    "sales_amount": s_amt,
                    "diff_qty": diff_qty,
                    "diff_amount": None,
                    "rm_pct": None,
                })
    return records


def _parse_fries_sheet(ws, aliases: Dict[str, str], rates: Dict[str, float]) -> List[Dict[str, Any]]:
    """Parse all 4 period blocks in FRIES REPORT sheet."""
    rows: List[Dict[str, Any]] = []
    max_r, max_c = ws.max_row, ws.max_column
    fries_rate = rates.get("french fries", 45.0)

    for r in range(1, max_r + 1):
        for c in range(1, max_c + 1):
            if _clean_str(ws.cell(r, c).value).lower() != "outlet":
                continue
            period = _normalize_period(ws.cell(r - 1, c).value if r > 1 else "", "Fries Report")
            headers = [_clean_str(ws.cell(r, cc).value).lower() for cc in range(c, min(max_c + 1, c + 8))]
            # Identify column indices relative to c
            pack_col = next((c + i for i, h in enumerate(headers) if "pack" in h and "kg" not in h), None)
            kg_col = next((c + i for i, h in enumerate(headers) if "kg" in h), None)
            poss_col = next((c + i for i, h in enumerate(headers) if "possible" in h), None)
            # Note: in block 4, 'stutas' is total kg, 'sales ₹' is actually sales qty (plates)
            sales_col = next((c + i for i, h in enumerate(headers) if "sale" in h), None)
            status_col = next((c + i for i, h in enumerate(headers) if "status" in h or "stutas" in h), None)
            diff_col = next((c + i for i, h in enumerate(headers) if "diff" in h), None)

            for rr in range(r + 1, max_r + 1):
                raw_out = _clean_str(ws.cell(rr, c).value)
                if not raw_out or raw_out.lower().startswith("total"):
                    break
                if _is_skip_outlet(raw_out):
                    continue
                outlet = normalize_outlet_name(raw_out, aliases)
                if not outlet:
                    continue

                packs = _to_float(ws.cell(rr, pack_col).value) if pack_col else None
                pack_kg = _to_float(ws.cell(rr, kg_col).value) if kg_col else 2.5
                if pack_kg is None or pack_kg <= 0:
                    pack_kg = 2.5
                poss_per_pack = _to_float(ws.cell(rr, poss_col).value) if poss_col else 25.0
                if poss_per_pack is None or poss_per_pack <= 0:
                    poss_per_pack = 25.0
                sales_plates = _to_float(ws.cell(rr, sales_col).value) if sales_col else None
                if packs is None and sales_plates is None:
                    continue

                total_kg = round((packs or 0.0) * pack_kg, 2) if packs is not None else None
                total_grams = round(total_kg * 1000.0, 2) if total_kg is not None else None
                possible_plates = round((packs or 0.0) * poss_per_pack, 2) if packs is not None else None
                diff_plates = round((possible_plates or 0.0) - (sales_plates or 0.0), 2) if (possible_plates is not None and sales_plates is not None) else None
                grams_per_plate = (pack_kg * 1000.0) / poss_per_pack if poss_per_pack > 0 else 100.0
                stock_grams = round(diff_plates * grams_per_plate, 2) if diff_plates is not None else None

                rows.append({
                    "sheet": "FRIES REPORT",
                    "period": period,
                    "outlet_raw": raw_out,
                    "outlet": outlet,
                    "packs_purchased": packs,
                    "pack_size_kg": pack_kg,
                    "total_kg": total_kg,
                    "total_grams": total_grams,
                    "possible_plates_per_pack": poss_per_pack,
                    "possible_plates": possible_plates,
                    "sales_plates": sales_plates,
                    "sales_amount": round((sales_plates or 0.0) * fries_rate, 2) if sales_plates is not None else None,
                    "diff_plates": diff_plates,
                    "stock_grams": stock_grams,
                    "excel_diff": _to_float(ws.cell(rr, diff_col).value) if diff_col else None,
                    "excel_status": _to_float(ws.cell(rr, status_col).value) if status_col else None,
                })
    return rows


def _parse_coffee_chocolate_sheet(ws, aliases: Dict[str, str], rates: Dict[str, float]) -> List[Dict[str, Any]]:
    """Parse outlet-wise Coffee & Chocolate variants from COFFEE % sheet."""
    records: List[Dict[str, Any]] = []
    max_r, max_c = ws.max_row, ws.max_column

    for r in range(1, max_r + 1):
        first_cell = _clean_str(ws.cell(r, 1).value)
        if not first_cell.lower().startswith("date"):
            continue
        period = _normalize_period(first_cell, "COFFEE %")
        # Columns 3..max_c are outlet names
        outlet_cols: List[Tuple[int, str, str]] = []
        for c in range(3, max_c + 1):
            raw_out = _clean_str(ws.cell(r, c).value)
            if not raw_out or _is_skip_outlet(raw_out):
                continue
            out = normalize_outlet_name(raw_out, aliases)
            if out:
                outlet_cols.append((c, raw_out, out))

        if not outlet_cols:
            continue

        # Read variant rows below r until next DATE or blank block
        for rr in range(r + 1, min(max_r + 1, r + 15)):
            item_name = _clean_str(ws.cell(rr, 2).value)
            if not item_name:
                continue
            low = item_name.lower()
            if low.startswith("total") or low.startswith("cold coffee (") or low.startswith("cold chocolate (") or low == "%":
                continue
            if "date" in _clean_str(ws.cell(rr, 1).value).lower():
                break

            cat = "Chocolate" if "choc" in low else "Coffee"
            rate = rates.get(low)
            if rate is None:
                m = re.search(r"(\d+)", low)
                if m:
                    rate = float(m.group(1))

            display_item = item_name.strip().title()
            if low == "coffee 25":
                display_item = "Cold Coffee 25 (Small)"
            elif low == "coffee 30":
                display_item = "Cold Coffee 30 (Big)"
            elif low == "coffee 35":
                display_item = "Cold Coffee 35 (Bigger)"

            for c_idx, raw_out, out in outlet_cols:
                qty = _to_float(ws.cell(rr, c_idx).value)
                if qty is None:
                    continue
                records.append({
                    "sheet": "COFFEE %",
                    "period": period,
                    "item": display_item,
                    "category": cat,
                    "outlet_raw": raw_out,
                    "outlet": out,
                    "purchase_qty": None,
                    "purchase_unit": "Glasses",
                    "purchase_amount": None,
                    "sales_qty": qty,
                    "sales_unit": "Glasses",
                    "sales_amount": round(qty * rate, 2) if rate else None,
                    "diff_qty": None,
                    "diff_amount": None,
                    "rm_pct": None,
                })
    return records


def _parse_zomato_rates(ws) -> Dict[str, float]:
    """Extract menu item rates from ZOMETO RATE REPORT."""
    rates: Dict[str, float] = {}
    for r in range(1, ws.max_row + 1):
        # Left block (col 2=item, col 3=regular rate)
        left_item = _clean_str(ws.cell(r, 2).value).lower()
        left_rate = _to_float(ws.cell(r, 3).value)
        if left_item and left_rate and left_rate > 0 and left_item not in ("items", "burgers", "cold beverages", "pizza", "sandwich", "garlic bread"):
            rates[left_item] = left_rate
        # Right block (col 10=item, col 11=rate)
        right_item = _clean_str(ws.cell(r, 10).value).lower()
        right_rate = _to_float(ws.cell(r, 11).value)
        if right_item and right_rate and right_rate > 0 and right_item != "items":
            rates[right_item] = right_rate
    return rates


def _parse_combo_sheet(ws, aliases: Dict[str, str]) -> List[Dict[str, Any]]:
    records: List[Dict[str, Any]] = []
    for c in (1, 10):
        period = _normalize_period(ws.cell(1, c).value, "COMBO REPORT")
        for r in range(4, ws.max_row + 1):
            raw_out = _clean_str(ws.cell(r, c).value)
            if not raw_out or _is_skip_outlet(raw_out):
                continue
            outlet = normalize_outlet_name(raw_out, aliases)
            if not outlet:
                continue
            if c == 1:
                qty = _to_float(ws.cell(r, 2).value)
                item_lbl = "Combo Meals (All)"
            else:
                qty = _to_float(ws.cell(r, 12).value)
                item_lbl = "Combo Meals (New Items)"
            if qty is None:
                continue
            records.append({
                "sheet": "COMBO REPORT",
                "period": period,
                "item": item_lbl,
                "category": "Combos",
                "outlet_raw": raw_out,
                "outlet": outlet,
                "purchase_qty": None,
                "purchase_unit": "Combos",
                "purchase_amount": None,
                "sales_qty": qty,
                "sales_unit": "Combos",
                "sales_amount": None,
                "diff_qty": None,
                "diff_amount": None,
                "rm_pct": None,
            })
    return records


def load_data_xlsx(force_refresh: bool = False) -> Dict[str, Any]:
    if not os.path.exists(DATA_XLSX_PATH):
        return {"error": f"DATA.xlsx not found at {DATA_XLSX_PATH}", "records": [], "fries_rows": [], "outlets": [], "items": [], "periods": [], "sheets": []}

    mtime = os.path.getmtime(DATA_XLSX_PATH)
    size = os.path.getsize(DATA_XLSX_PATH)
    if not force_refresh and _CACHE["mtime"] == mtime and _CACHE["parsed"] is not None:
        return _CACHE["parsed"]

    if not force_refresh and os.path.exists(DATA_XLSX_CACHE_PATH):
        try:
            with open(DATA_XLSX_CACHE_PATH, "r", encoding="utf-8") as f:
                cached = json.load(f)
            if isinstance(cached, dict) and cached.get("source_size") == size and cached.get("records"):
                _CACHE["mtime"] = mtime
                _CACHE["parsed"] = cached
                return cached
        except Exception:
            pass

    aliases = load_outlet_aliases()
    wb = openpyxl.load_workbook(DATA_XLSX_PATH, data_only=True)

    rates = _parse_zomato_rates(wb["ZOMETO RATE REPORT"]) if "ZOMETO RATE REPORT" in wb.sheetnames else {}
    records: List[Dict[str, Any]] = []

    if "RM" in wb.sheetnames:
        records.extend(_parse_rm_sheet(wb["RM"], aliases))

    for sname in ("ITEAM", "SALES & PURCHES", "burger & tikki pizza report "):
        if sname in wb.sheetnames:
            records.extend(_parse_item_blocks_sheet(wb[sname], sname, aliases, rates))

    if "COFFEE %" in wb.sheetnames:
        records.extend(_parse_coffee_chocolate_sheet(wb["COFFEE %"], aliases, rates))

    if "COMBO REPORT" in wb.sheetnames:
        records.extend(_parse_combo_sheet(wb["COMBO REPORT"], aliases))

    fries_rows = _parse_fries_sheet(wb["FRIES REPORT "], aliases, rates) if "FRIES REPORT " in wb.sheetnames else []

    outlets = sorted({r["outlet"] for r in records if r.get("outlet")} | {r["outlet"] for r in fries_rows if r.get("outlet")})
    items = sorted({r["item"] for r in records if r.get("item")})
    periods = sorted({r["period"] for r in records if r.get("period")} | {r["period"] for r in fries_rows if r.get("period")})

    # Collect raw -> normalized outlet pairs for Outlet Alias Master
    raw_map: Dict[str, str] = {}
    for r in records + fries_rows:
        raw = r.get("outlet_raw", "")
        norm = r.get("outlet", "")
        if raw and norm:
            raw_map[raw] = norm

    parsed = {
        "filename": "DATA.xlsx",
        "source_size": size,
        "sheets": wb.sheetnames,
        "rates": rates,
        "outlets": outlets,
        "items": items,
        "periods": periods,
        "records": records,
        "fries_rows": fries_rows,
        "outlet_raw_map": [{"raw": k, "normalized": v} for k, v in sorted(raw_map.items())],
        "aliases": aliases,
    }
    try:
        wb.close()
    except Exception:
        pass
    try:
        with open(DATA_XLSX_CACHE_PATH, "w", encoding="utf-8") as f:
            json.dump(parsed, f, ensure_ascii=False)
    except Exception:
        pass
    _CACHE["mtime"] = mtime
    _CACHE["parsed"] = parsed
    return parsed
