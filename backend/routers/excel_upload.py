import csv
import io
import re
from datetime import datetime
from typing import Any, Dict, List, Optional
import openpyxl
from fastapi import APIRouter, Depends, File, Form, Header, HTTPException, UploadFile
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session
import openpyxl
from openpyxl.styles import Font, PatternFill, Alignment
from backend.database import get_db
from backend.models import PersistedDatasetStore
from backend.parsers.manager import ParserManager
from backend.parsers.recipe_bom import RecipeBOMParser
from backend.parsers.base import is_excluded_name

router = APIRouter(prefix="/api", tags=["Excel Upload"])


def _parse_date_from_text(text: str) -> Optional[str]:
    """Try to extract a date from filename or text like 'From-01-11-2026-to-07-11-2026'."""
    patterns = [
        r"(\d{2})[.\-/](\d{2})[.\-/](\d{4})",   # DD-MM-YYYY or DD/MM/YYYY
        r"(\d{4})[.\-/](\d{2})[.\-/](\d{2})",   # YYYY-MM-DD
    ]
    for pat in patterns:
        m = re.search(pat, text)
        if m:
            groups = m.groups()
            try:
                if len(groups[0]) == 4:
                    return f"{groups[0]}-{groups[1]}-{groups[2]}"
                return f"{groups[2]}-{groups[1]}-{groups[0]}"
            except Exception:
                pass
    return None


def _extract_numeric(value: Any) -> float:
    """Convert cell value to float, handling None, formulas, and formatted strings."""
    if value is None:
        return 0.0
    if isinstance(value, (int, float)):
        return float(value)
    s = str(value).strip()
    if not s or s.startswith("="):
        return 0.0
    try:
        return float(s.replace(",", "").replace("%", "").strip())
    except ValueError:
        return 0.0


def _find_header_row(ws) -> Optional[int]:
    """Locate the header row containing 'Outlet Name' (or 'Item') in the first 10 rows."""
    for r_idx, row in enumerate(ws.iter_rows(min_row=1, max_row=10, values_only=True), start=1):
        for cell in row:
            if isinstance(cell, str):
                low = cell.strip().lower()
                if "outlet name" in low or low == "outlet" or "item name" in low:
                    return r_idx
    return None


def _parse_item_metadata(ws, sheet_name: str) -> Dict[str, str]:
    """Extract full item name, size/variant, and menu reference from rows 1-2."""
    title_raw = str(ws.cell(1, 1).value or "").strip()
    meta_raw = str(ws.cell(2, 1).value or "").strip()

    item_name = sheet_name
    if "–" in title_raw:
        item_name = title_raw.split("–", 1)[0].strip()
    elif "-" in title_raw and "outlet-wise" in title_raw.lower():
        item_name = re.split(r"\s+-\s+", title_raw, maxsplit=1)[0].strip()

    size = ""
    menu_ref = ""
    m_size = re.search(r"Variant/Size:\s*([^|]+)", meta_raw, re.IGNORECASE)
    if m_size:
        size = m_size.group(1).strip()
    m_menu = re.search(r"Menu:\s*(.+)$", meta_raw, re.IGNORECASE)
    if m_menu:
        menu_ref = m_menu.group(1).strip()

    return {"name": item_name, "size": size, "menu_ref": menu_ref}


def _map_columns(headers: List[str]) -> Dict[str, Any]:
    """Identify standard columns and dynamic size columns from a header row."""
    norm = [re.sub(r"\s+", " ", str(h or "").strip().lower()) for h in headers]

    def find_col(patterns: List[str]) -> int:
        for pat in patterns:
            for idx, h in enumerate(norm):
                if pat in h:
                    return idx
        return -1

    outlet_col = find_col(["outlet name", "outlet"])
    indiv_col = find_col(["individual sales total", "individual sales"])
    combo_col = find_col(["combo sales total", "combo sales"])
    total_col = find_col(["grand total sales", "total sales qty", "total sales"])
    packs_col = find_col(["purchase qty (packs)", "purchase packs"])
    units_col = find_col(["purchase qty (units)", "purchase units", "purchase qty"])
    rmd_col = find_col(["rmd %", "rmd%"])

    known_indices = {outlet_col, indiv_col, combo_col, total_col, packs_col, units_col, rmd_col}
    size_cols = [
        {"idx": idx, "label": str(headers[idx]).replace("\n", " ").strip()}
        for idx in range(len(headers))
        if idx not in known_indices and headers[idx] and str(headers[idx]).strip()
    ]

    return {
        "outlet": outlet_col,
        "indiv": indiv_col,
        "combo": combo_col,
        "total": total_col,
        "packs": packs_col,
        "units": units_col,
        "rmd": rmd_col,
        "size_cols": size_cols,
    }


def _is_total_row(label: str) -> bool:
    low = label.strip().lower()
    return not low or low.startswith("total") or low.startswith("grand total")


def _detect_report_type(filename: str) -> str:
    low = filename.lower()
    if any(k in low for k in ("order", "purchase", "indent", "material", "po_")):
        return "purchase"
    return "sales"


def _pick_header_row_idx(rows: List[List[Any]]) -> int:
    """Pick the real table header row in the first 15 rows."""
    keywords = ("outlet", "location", "branch", "store", "item", "product", "sales", "purchase", "qty")
    best_idx = 0
    best_count = -1
    for idx, r in enumerate(rows[:15]):
        non_empty = [str(c).strip() for c in r if c is not None and str(c).strip() != ""]
        if any(any(kw in cell.lower() for kw in keywords) for cell in non_empty) and len(non_empty) >= 2:
            return idx
        if len(non_empty) > best_count:
            best_count = len(non_empty)
            best_idx = idx
    return best_idx


def _is_direct_header(val: str) -> bool:
    norm = re.sub(r"[\s_\-]+", " ", str(val or "").strip().lower())
    return norm in ("direct", "direct no mf", "no mf") or (norm.startswith("direct ") and "no mf" in norm)


def _filter_direct_columns_and_rows(headers: List[str], data_rows: List[List[str]]) -> tuple[List[str], List[List[str]]]:
    """Remove 'Direct / NO_MF' group columns (the first 3 MF-xxx columns) and Direct rows."""
    if not headers:
        return headers, data_rows

    sub_row = data_rows[0] if data_rows else []
    keep_indices: List[int] = []
    in_direct_group = False

    for i, h in enumerate(headers):
        h_clean = str(h or "").strip()
        is_placeholder = bool(re.match(r"^col\s*\d+$", h_clean, re.IGNORECASE))
        if not is_placeholder and h_clean:
            in_direct_group = _is_direct_header(h_clean)

        sub_val = str(sub_row[i]).strip() if i < len(sub_row) else ""
        if in_direct_group or _is_direct_header(h_clean) or (sub_val and _is_direct_header(sub_val)):
            continue
        if in_direct_group or (is_placeholder and sub_val and is_excluded_name(sub_val)):
            continue
        keep_indices.append(i)

    new_headers = [headers[i] for i in keep_indices]
    new_rows: List[List[str]] = []
    for r in data_rows:
        first_cell = str(r[0]).strip() if r else ""
        if first_cell and _is_direct_header(first_cell):
            continue
        filtered_row = [r[i] if i < len(r) else "" for i in keep_indices]
        if any(filtered_row):
            new_rows.append(filtered_row)

    return new_headers, new_rows


def _extract_generic_sheets(contents: bytes, filename: str) -> List[Dict[str, Any]]:
    """Fallback parser: extract every sheet or CSV as a generic table."""
    sheets_out: List[Dict[str, Any]] = []
    if filename.lower().endswith(".csv"):
        text = contents.decode("utf-8-sig", errors="replace")
        all_rows = [r for r in csv.reader(io.StringIO(text)) if any(str(c).strip() for c in r)]
        if all_rows:
            hdr_idx = _pick_header_row_idx(all_rows)
            headers = [str(c).strip() or f"Col {i+1}" for i, c in enumerate(all_rows[hdr_idx])]
            data_rows = []
            for r in all_rows[hdr_idx + 1:]:
                padded = [str(r[i]).strip() if i < len(r) and r[i] is not None else "" for i in range(len(headers))]
                if any(padded):
                    data_rows.append(padded)
            headers, data_rows = _filter_direct_columns_and_rows(headers, data_rows)
            sheets_out.append({"sheet_name": "CSV Data", "headers": headers, "rows": data_rows})
        return sheets_out

    wb = ParserManager._load_excel_workbook(contents, filename)
    for sname in wb.sheetnames:
        ws = wb[sname]
        all_rows = []
        for row in ws.iter_rows(values_only=True):
            if any(c is not None and str(c).strip() != "" for c in row):
                all_rows.append(list(row))
        if not all_rows:
            continue
        hdr_idx = _pick_header_row_idx(all_rows)
        raw_hdr = all_rows[hdr_idx]
        # Trim trailing empty columns
        last_non_empty = len(raw_hdr) - 1
        while last_non_empty >= 0 and (raw_hdr[last_non_empty] is None or str(raw_hdr[last_non_empty]).strip() == ""):
            last_non_empty -= 1
        col_count = max(last_non_empty + 1, 1)
        headers = [
            str(raw_hdr[i]).replace("\n", " ").strip() if i < len(raw_hdr) and raw_hdr[i] is not None else f"Col {i+1}"
            for i in range(col_count)
        ]
        data_rows = []
        for r in all_rows[hdr_idx + 1:]:
            padded = [
                "" if (i >= len(r) or r[i] is None or str(r[i]).startswith("=")) else str(r[i]).strip()
                for i in range(col_count)
            ]
            if any(padded):
                data_rows.append(padded)
        headers, data_rows = _filter_direct_columns_and_rows(headers, data_rows)
        sheets_out.append({"sheet_name": sname, "headers": headers, "rows": data_rows})
    return sheets_out


def _parse_recipe_column_workbook(
    contents: bytes,
    filename: str,
    ensure_outlet: Any,
    outlets_map: Dict[str, Dict[str, Any]],
    outlet_order: List[str],
    report_type_override: str = "",
) -> Optional[tuple[str, str]]:
    """Parse category sheets that have a `RECIPE` column (Col B) and extract ONLY raw materials from `RECIPE` as items."""
    from backend.analysis.item_combo_service import PACK_CONVERSIONS

    wb = ParserManager._load_excel_workbook(contents, filename)
    matched_any = False
    detected_category = ""
    detected_kind = "sales"

    def _clean(val: Any) -> str:
        if val is None:
            return ""
        return re.sub(r"\s+", " ", str(val).strip())

    def _is_skip_outlet(name: str) -> bool:
        low = name.strip().lower()
        if not low:
            return True
        if low in ("warehouse", "total", "grand total", "direct", "no_mf", "no mf"):
            return True
        if low.startswith("total") or low.startswith("grand total"):
            return True
        return is_excluded_name(name)

    for ws in wb.worksheets:
        max_r = ws.max_row or 0
        if max_r < 2:
            continue

        # Locate header row containing RECIPE in Column B (col 2)
        hdr_row = None
        for r in range(1, min(10, max_r + 1)):
            b_val = _clean(ws.cell(r, 2).value).upper()
            if b_val == "RECIPE":
                hdr_row = r
                break
        if hdr_row is None:
            continue

        matched_any = True

        # Category title from Row 1 Col 1 if present
        if not detected_category:
            r1 = _clean(ws.cell(1, 1).value)
            if r1 and r1.upper() != "CATEGORY":
                detected_category = r1

        # Determine effective max column without scanning 16,384 empty formatted columns
        raw_max_c = min(ws.max_column or 1, 600)
        eff_max_c = 2
        empty_streak = 0
        scan_rows = [r for r in range(hdr_row, min(hdr_row + 4, max_r + 1))]
        for c in range(1, raw_max_c + 1):
            has_val = any(ws.cell(r, c).value is not None and str(ws.cell(r, c).value).strip() != "" for r in scan_rows)
            if has_val:
                eff_max_c = c
                empty_streak = 0
            else:
                empty_streak += 1
                if empty_streak >= 25 and c > 10:
                    break

        # Detect COUNT / AMOUNT sub-header row and optional Price column
        sub_row = None
        for r in range(hdr_row + 1, min(hdr_row + 4, max_r + 1)):
            row_vals = [_clean(ws.cell(r, c).value).upper() for c in range(1, eff_max_c + 1)]
            if "COUNT" in row_vals:
                sub_row = r
                break

        has_sales_row = False
        if sub_row is not None and sub_row > hdr_row + 1:
            for r in range(hdr_row + 1, sub_row):
                if any(_clean(ws.cell(r, c).value).upper() == "SALES" for c in range(1, eff_max_c + 1)):
                    has_sales_row = True
                    break

        price_col: Optional[int] = None
        if sub_row is not None:
            for c in range(1, eff_max_c + 1):
                sv = _clean(ws.cell(sub_row, c).value).upper()
                if sv in ("PRICE", "RATE", "UNIT PRICE"):
                    price_col = c
                    break

        if report_type_override == "purchase":
            is_purchase = True
        elif report_type_override == "sales":
            is_purchase = False
        elif has_sales_row:
            is_purchase = False
        elif price_col is not None or _detect_report_type(filename) == "purchase":
            is_purchase = True
        else:
            is_purchase = False

        if is_purchase:
            detected_kind = "purchase"

        # Map outlet (COUNT, AMOUNT) column pairs
        outlet_cols: List[tuple[str, int, Optional[int]]] = []
        first_outlet_col = eff_max_c + 1
        if sub_row is not None:
            c = 3
            while c <= eff_max_c:
                sub_val = _clean(ws.cell(sub_row, c).value).upper()
                if sub_val == "COUNT":
                    if first_outlet_col > eff_max_c:
                        first_outlet_col = c
                    o_name = _clean(ws.cell(hdr_row, c).value)
                    if not o_name and c > 3:
                        o_name = _clean(ws.cell(hdr_row, c - 1).value)
                    amt_col: Optional[int] = None
                    if c + 1 <= eff_max_c and _clean(ws.cell(sub_row, c + 1).value).upper().startswith("AMOUNT"):
                        amt_col = c + 1
                    if o_name and not _is_skip_outlet(o_name):
                        outlet_cols.append((o_name, c, amt_col))
                    c += 2 if amt_col is not None else 1
                else:
                    c += 1

        unit_end_col = min(first_outlet_col - 1, eff_max_c) if outlet_cols else min(eff_max_c, 6)
        unit_cols = [c for c in range(3, unit_end_col + 1)]
        data_start_row = (sub_row + 1) if sub_row is not None else (hdr_row + 1)

        # Aggregate raw materials per outlet: outlet -> item_name -> item_dict
        outlet_items: Dict[str, Dict[str, Dict[str, Any]]] = {}
        current_parent_vals: Optional[Dict[str, tuple[float, float]]] = None
        seen_purchase_sigs: set[tuple[str, tuple[float, ...]]] = set()

        for r in range(data_start_row, max_r + 1):
            cat_cell = _clean(ws.cell(r, 1).value)
            recipe_cell = _clean(ws.cell(r, 2).value)
            unit_parts = [_clean(ws.cell(r, uc).value) for uc in unit_cols if _clean(ws.cell(r, uc).value)]
            unit_str = " · ".join(unit_parts)
            row_price = _extract_numeric(ws.cell(r, price_col).value) if price_col is not None else 0.0

            row_vals: Dict[str, tuple[float, float]] = {}
            row_has_numbers = False
            for o_name, c_col, a_col in outlet_cols:
                c_raw = ws.cell(r, c_col).value
                a_raw = ws.cell(r, a_col).value if a_col is not None else None
                c_num = _extract_numeric(c_raw)
                a_num = _extract_numeric(a_raw) if a_col is not None else (c_num * row_price if row_price > 0 else 0.0)
                if c_raw is not None and str(c_raw).strip() != "" and not str(c_raw).strip().startswith("="):
                    row_has_numbers = True
                if a_raw is not None and str(a_raw).strip() != "" and not str(a_raw).strip().startswith("="):
                    row_has_numbers = True
                row_vals[o_name] = (c_num, a_num)

            if not cat_cell and not recipe_cell and not row_has_numbers:
                current_parent_vals = None
                continue

            if cat_cell:
                if row_has_numbers:
                    current_parent_vals = row_vals
                else:
                    current_parent_vals = None

            if not recipe_cell or _is_total_row(recipe_cell):
                continue

            # Deduplicate identical repeated purchase rows (e.g. BROWN BUN repeated under each burger recipe)
            if is_purchase and row_has_numbers:
                sig = (recipe_cell.upper(), tuple(row_vals[o_name][0] for o_name, _, _ in outlet_cols))
                if sig in seen_purchase_sigs:
                    continue
                seen_purchase_sigs.add(sig)

            # Only RECIPE column raw materials become items (OIL does not inherit parent qty)
            is_oil_row = recipe_cell.strip().upper() == "OIL"
            effective_vals = row_vals if row_has_numbers else ({} if is_oil_row else (current_parent_vals or {}))
            target_outlets = [o_name for o_name, _, _ in outlet_cols] if outlet_cols else ["All Outlets"]

            mult = 1.0
            pack_desc = ""
            if is_purchase:
                norm_item = recipe_cell.strip().upper()
                for k, v in PACK_CONVERSIONS.items():
                    if k.upper() == norm_item:
                        mult = float(v.get("unit_multiplier", 1.0) or 1.0)
                        pack_desc = str(v.get("pack_desc", "") or "")
                        break

            for o_name in target_outlets:
                cnt, amt = effective_vals.get(o_name, (0.0, 0.0))
                if o_name not in outlet_items:
                    outlet_items[o_name] = {}
                if recipe_cell not in outlet_items[o_name]:
                    outlet_items[o_name][recipe_cell] = {
                        "name": recipe_cell,
                        "size": pack_desc or unit_str,
                        "menu_ref": f"₹{row_price:g}" if row_price > 0 else "",
                        "individual_sales": 0.0,
                        "combo_sales": 0.0,
                        "sales_qty": 0.0,
                        "purchase_packs": 0.0,
                        "purchase_units": 0.0,
                        "sales_amount": 0.0,
                        "purchase_amount": 0.0,
                        "rmd_pct": 0.0,
                        "size_breakdown": {},
                    }
                it = outlet_items[o_name][recipe_cell]
                if (pack_desc or unit_str) and not it["size"]:
                    it["size"] = pack_desc or unit_str
                if row_price > 0 and not it["menu_ref"]:
                    it["menu_ref"] = f"₹{row_price:g}"
                if is_purchase:
                    it["purchase_packs"] += cnt
                    it["purchase_units"] += cnt * mult
                    it["purchase_amount"] += amt
                else:
                    it["individual_sales"] += cnt
                    it["sales_qty"] += cnt
                    it["sales_amount"] += amt

        for o_name, items_dict in outlet_items.items():
            entry = ensure_outlet(o_name)
            items_list = list(items_dict.values())
            entry["items"].extend(items_list)
            tot_sales = sum(it["sales_qty"] for it in entry["items"])
            tot_sales_amt = sum(it["sales_amount"] for it in entry["items"])
            tot_packs = sum(it["purchase_packs"] for it in entry["items"])
            tot_units = sum(it["purchase_units"] for it in entry["items"])
            tot_purch_amt = sum(it["purchase_amount"] for it in entry["items"])
            entry["summary"]["individual_sales"] = tot_sales
            entry["summary"]["total_sales_qty"] = tot_sales
            entry["summary"]["sales_amount"] = tot_sales_amt
            entry["summary"]["purchase_packs"] = tot_packs
            entry["summary"]["purchase_units"] = tot_units
            entry["summary"]["purchase_amount"] = tot_purch_amt
            entry["summary"]["rmd_pct"] = round((tot_sales / tot_units) * 100, 2) if tot_units > 0 else 0.0

    if not matched_any:
        return None
    return (detected_category or filename, detected_kind)


@router.post("/excel-upload")
async def upload_excel(
    file: UploadFile = File(...),
    period_label: str = Form(default=""),
    start_date: str = Form(default=""),
    end_date: str = Form(default=""),
    report_type: str = Form(default=""),
) -> Dict[str, Any]:
    """Parse ANY uploaded Excel/CSV report (.xlsx, .xlsm, .xls, .csv):
    1. Category Outlet Reports (SUMMARY + per-item sheets)
    2. Any Sales/Purchase Matrix or Flat Tabular report via ParserManager
    3. Any unknown spreadsheet as a universal searchable table
    """
    filename = file.filename or "Uploaded_Report.xlsx"
    low_name = filename.lower()
    if not low_name.endswith((".xlsx", ".xlsm", ".xls", ".csv")):
        raise HTTPException(
            status_code=400,
            detail="Supported formats: .xlsx, .xlsm, .xls, .csv",
        )

    contents = await file.read()
    category = (
        filename.replace("_Outlet_Report.xlsx", "")
        .replace(".xlsx", "")
        .replace(".xlsm", "")
        .replace(".xls", "")
        .replace(".csv", "")
        .replace("_", " ")
        .strip()
    )

    outlets_map: Dict[str, Dict[str, Any]] = {}
    outlet_order: List[str] = []
    size_headers: List[str] = []
    mode = "category_report"

    # --- Path 0: Recipe Costing / Bill of Materials (BOM) Grid ---
    if RecipeBOMParser.can_parse_bytes(contents, filename):
        recipe_bom = RecipeBOMParser.parse_bytes(contents, filename)
        if recipe_bom:
            RecipeBOMParser.save_bom(recipe_bom, filename=filename)
            return {
                "mode": "recipe_bom",
                "report_type": "recipe_bom",
                "category": "Recipe BOM",
                "filename": filename,
                "period_label": period_label or filename,
                "start_date": start_date,
                "end_date": end_date,
                "week_label": "",
                "month_label": "",
                "size_headers": [],
                "outlets": [],
                "raw_sheets": [],
                "recipe_bom": recipe_bom,
            }

    def ensure_outlet(name: str) -> Dict[str, Any]:
        if name not in outlets_map:
            outlets_map[name] = {
                "outlet": name,
                "summary": {
                    "individual_sales": 0.0,
                    "combo_sales": 0.0,
                    "total_sales_qty": 0.0,
                    "purchase_packs": 0.0,
                    "purchase_units": 0.0,
                    "sales_amount": 0.0,
                    "purchase_amount": 0.0,
                    "rmd_pct": 0.0,
                    "size_breakdown": {},
                },
                "items": [],
            }
            outlet_order.append(name)
        return outlets_map[name]

    # --- Path 0.5: Category Excel with RECIPE column (extract ONLY RECIPE raw materials as items) ---
    rt_override = report_type.strip().lower()
    recipe_kind_detected = ""
    if low_name.endswith((".xlsx", ".xlsm")) and not outlet_order:
        try:
            recipe_res = _parse_recipe_column_workbook(
                contents,
                filename,
                ensure_outlet,
                outlets_map,
                outlet_order,
                report_type_override=rt_override,
            )
            if recipe_res is not None and outlet_order:
                recipe_cat, recipe_kind_detected = recipe_res
                mode = f"recipe_column_{recipe_kind_detected}"
                category = recipe_cat
        except Exception:
            pass

    # --- Path 1: Category Outlet Report (.xlsx/.xlsm with Outlet Name rows) ---
    if low_name.endswith((".xlsx", ".xlsm")) and not outlet_order:
        try:
            wb = openpyxl.load_workbook(io.BytesIO(contents), data_only=True)
        except Exception as e:
            raise HTTPException(status_code=400, detail=f"Failed to read Excel file: {e}")

        if "SUMMARY" in wb.sheetnames:
            ws_sum = wb["SUMMARY"]
            h_row = _find_header_row(ws_sum)
            if h_row:
                headers = [ws_sum.cell(h_row, c).value for c in range(1, ws_sum.max_column + 1)]
                cols = _map_columns(headers)
                if cols["outlet"] != -1 and (cols["indiv"] != -1 or cols["total"] != -1 or cols["units"] != -1):
                    size_headers = [sc["label"] for sc in cols["size_cols"]]
                    for row in ws_sum.iter_rows(min_row=h_row + 1, values_only=True):
                        raw_name = row[cols["outlet"]] if cols["outlet"] < len(row) else None
                        if not raw_name:
                            continue
                        outlet_name = str(raw_name).strip()
                        if _is_total_row(outlet_name):
                            continue

                        entry = ensure_outlet(outlet_name)
                        indiv = _extract_numeric(row[cols["indiv"]]) if cols["indiv"] != -1 else 0.0
                        combo = _extract_numeric(row[cols["combo"]]) if cols["combo"] != -1 else 0.0
                        total_val = _extract_numeric(row[cols["total"]]) if cols["total"] != -1 else 0.0
                        sales_qty = total_val if total_val > 0 else (indiv + combo)
                        packs = _extract_numeric(row[cols["packs"]]) if cols["packs"] != -1 else 0.0
                        units = _extract_numeric(row[cols["units"]]) if cols["units"] != -1 else 0.0
                        rmd_pct = round((sales_qty / units) * 100, 2) if units > 0 else 0.0

                        size_bd = {
                            sc["label"]: _extract_numeric(row[sc["idx"]]) if sc["idx"] < len(row) else 0.0
                            for sc in cols["size_cols"]
                        }
                        entry["summary"] = {
                            "individual_sales": indiv,
                            "combo_sales": combo,
                            "total_sales_qty": sales_qty,
                            "purchase_packs": packs,
                            "purchase_units": units,
                            "rmd_pct": rmd_pct,
                            "size_breakdown": size_bd,
                        }

        if outlet_order:
            for sheet_name in wb.sheetnames:
                if sheet_name.strip().upper() == "SUMMARY":
                    continue
                ws = wb[sheet_name]
                h_row = _find_header_row(ws)
                if not h_row:
                    continue
                headers = [ws.cell(h_row, c).value for c in range(1, ws.max_column + 1)]
                cols = _map_columns(headers)
                if cols["outlet"] == -1:
                    continue
                if not size_headers and cols["size_cols"]:
                    size_headers = [sc["label"] for sc in cols["size_cols"]]
                meta = _parse_item_metadata(ws, sheet_name)

                for row in ws.iter_rows(min_row=h_row + 1, values_only=True):
                    raw_name = row[cols["outlet"]] if cols["outlet"] < len(row) else None
                    if not raw_name:
                        continue
                    outlet_name = str(raw_name).strip()
                    if _is_total_row(outlet_name):
                        continue

                    entry = ensure_outlet(outlet_name)
                    indiv = _extract_numeric(row[cols["indiv"]]) if cols["indiv"] != -1 else 0.0
                    combo = _extract_numeric(row[cols["combo"]]) if cols["combo"] != -1 else 0.0
                    total_val = _extract_numeric(row[cols["total"]]) if cols["total"] != -1 else 0.0
                    sales_qty = total_val if total_val > 0 else (indiv + combo)
                    packs = _extract_numeric(row[cols["packs"]]) if cols["packs"] != -1 else 0.0
                    units = _extract_numeric(row[cols["units"]]) if cols["units"] != -1 else 0.0
                    rmd_pct = round((sales_qty / units) * 100, 2) if units > 0 else 0.0
                    size_bd = {
                        sc["label"]: _extract_numeric(row[sc["idx"]]) if sc["idx"] < len(row) else 0.0
                        for sc in cols["size_cols"]
                    }
                    entry["items"].append({
                        "name": meta["name"],
                        "size": meta["size"],
                        "menu_ref": meta["menu_ref"],
                        "individual_sales": indiv,
                        "combo_sales": combo,
                        "sales_qty": sales_qty,
                        "purchase_packs": packs,
                        "purchase_units": units,
                        "rmd_pct": rmd_pct,
                        "size_breakdown": size_bd,
                    })

    # --- Path 2: Universal POS / Purchase / Sales Matrix or Flat Tabular via ParserManager ---
    detected_start = start_date
    detected_end = end_date
    detected_report_type = (
        recipe_kind_detected
        if recipe_kind_detected in ("sales", "purchase")
        else (rt_override if rt_override in ("sales", "purchase") else _detect_report_type(filename))
    )

    if not outlet_order:
        try:
            parsed = ParserManager.parse(
                contents,
                filename=filename,
                report_type=detected_report_type,
            )
            if parsed.records:
                mode = f"parsed_{detected_report_type}"
                if not detected_start and parsed.start_date:
                    detected_start = parsed.start_date
                if not detected_end and parsed.end_date:
                    detected_end = parsed.end_date

                # Group records by outlet -> item
                grouped: Dict[str, Dict[str, Dict[str, Any]]] = {}
                for rec in parsed.records:
                    o_name = str(rec.outlet_raw or "Unknown Outlet").strip()
                    i_name = str(rec.item_raw or "Unknown Item").strip()
                    if o_name not in grouped:
                        grouped[o_name] = {}
                    if i_name not in grouped[o_name]:
                        grouped[o_name][i_name] = {
                            "name": i_name,
                            "size": "",
                            "menu_ref": f"₹{rec.unit_price:g}" if rec.unit_price else "",
                            "individual_sales": 0.0,
                            "combo_sales": 0.0,
                            "sales_qty": 0.0,
                            "purchase_packs": 0.0,
                            "purchase_units": 0.0,
                            "sales_amount": 0.0,
                            "purchase_amount": 0.0,
                            "rmd_pct": 0.0,
                            "size_breakdown": {},
                        }
                    item_entry = grouped[o_name][i_name]
                    qty = float(rec.quantity or 0.0)
                    amt = float(rec.amount or 0.0) or (float(rec.unit_price or 0.0) * qty)
                    if detected_report_type == "purchase":
                        from backend.analysis.item_combo_service import PACK_CONVERSIONS
                        norm_item = i_name.strip().upper()
                        mult = 1.0
                        pack_desc = ""
                        for k, v in PACK_CONVERSIONS.items():
                            if k.upper() == norm_item:
                                mult = float(v.get("unit_multiplier", 1.0) or 1.0)
                                pack_desc = str(v.get("pack_desc", "") or "")
                                break
                        if pack_desc and not item_entry["size"]:
                            item_entry["size"] = pack_desc
                        item_entry["purchase_packs"] += qty
                        item_entry["purchase_units"] += qty * mult
                        item_entry["purchase_amount"] += amt
                    else:
                        low_item = i_name.strip().lower()
                        if low_item.startswith("(co)") or "combo" in low_item:
                            item_entry["combo_sales"] += qty
                        else:
                            item_entry["individual_sales"] += qty
                        item_entry["sales_qty"] += qty
                        item_entry["sales_amount"] += amt

                for o_name, items_dict in grouped.items():
                    entry = ensure_outlet(o_name)
                    items_list = list(items_dict.values())
                    entry["items"] = items_list
                    tot_indiv = sum(it["individual_sales"] for it in items_list)
                    tot_combo = sum(it["combo_sales"] for it in items_list)
                    tot_sales = sum(it["sales_qty"] for it in items_list)
                    tot_packs = sum(it["purchase_packs"] for it in items_list)
                    tot_units = sum(it["purchase_units"] for it in items_list)
                    tot_sales_amt = sum(it["sales_amount"] for it in items_list)
                    tot_purch_amt = sum(it["purchase_amount"] for it in items_list)
                    entry["summary"] = {
                        "individual_sales": tot_indiv,
                        "combo_sales": tot_combo,
                        "total_sales_qty": tot_sales,
                        "purchase_packs": tot_packs,
                        "purchase_units": tot_units,
                        "sales_amount": tot_sales_amt,
                        "purchase_amount": tot_purch_amt,
                        "rmd_pct": round((tot_sales / tot_units) * 100, 2) if tot_units > 0 else 0.0,
                        "size_breakdown": {},
                    }
        except Exception:
            pass

    # --- Path 3: Generic Raw Table Fallback for ANY unknown spreadsheet ---
    raw_sheets: List[Dict[str, Any]] = []
    if not outlet_order:
        mode = "generic_table"
        try:
            raw_sheets = _extract_generic_sheets(contents, filename)
        except Exception as e:
            raise HTTPException(status_code=400, detail=f"Failed to parse file: {e}")
        if not raw_sheets:
            raise HTTPException(status_code=400, detail="The uploaded file appears to be empty.")

    if not detected_start:
        detected_start = _parse_date_from_text(filename) or ""

    week_label = ""
    month_label = ""
    if detected_start:
        try:
            dt = datetime.strptime(detected_start, "%Y-%m-%d")
            week_num = dt.isocalendar()[1]
            week_label = f"Week {week_num} ({dt.strftime('%d %b %Y')})"
            month_label = dt.strftime("%B %Y")
        except Exception:
            pass

    return {
        "mode": mode,
        "report_type": detected_report_type,
        "category": category,
        "filename": filename,
        "period_label": period_label or detected_start or filename,
        "start_date": detected_start,
        "end_date": detected_end,
        "week_label": week_label,
        "month_label": month_label,
        "size_headers": size_headers,
        "outlets": [outlets_map[name] for name in outlet_order],
        "raw_sheets": raw_sheets,
    }


class SavedDatasetsPayload(BaseModel):
    datasets: list


@router.get("/saved")
def get_saved_datasets(
    db: Session = Depends(get_db),
    x_client_id: Optional[str] = Header(default=None, alias="X-Client-Id"),
):
    if not x_client_id or not x_client_id.strip():
        return {"datasets": []}
    key = f"uploaded_datasets:{x_client_id.strip()}"
    row = (
        db.query(PersistedDatasetStore)
        .filter(PersistedDatasetStore.store_key == key)
        .first()
    )
    if not row or not row.payload_json:
        return {"datasets": []}
    try:
        # pyrefly: ignore[unknown-name]
        return {"datasets": json.loads(row.payload_json)}
    except Exception:
        return {"datasets": []}


@router.put("/saved")
def put_saved_datasets(
    payload: SavedDatasetsPayload,
    db: Session = Depends(get_db),
    x_client_id: Optional[str] = Header(default=None, alias="X-Client-Id"),
):
    if not x_client_id or not x_client_id.strip():
        raise HTTPException(status_code=400, detail="X-Client-Id header is required")
    key = f"uploaded_datasets:{x_client_id.strip()}"
    # pyrefly: ignore[unknown-name]
    serialized = json.dumps(payload.datasets)
    row = (
        db.query(PersistedDatasetStore)
        .filter(PersistedDatasetStore.store_key == key)
        .first()
    )
    if row:
        row.payload_json = serialized
    else:
        row = PersistedDatasetStore(store_key=key, payload_json=serialized)
        db.add(row)
    db.commit()
    return {"status": "saved", "count": len(payload.datasets)}


class ExcelViewerExportPayload(BaseModel):
    filename_prefix: str = "Sales_Purchase_Difference_RM"
    summary_rows: list = []
    item_rows: list = []


@router.post("/export")
def export_viewer_excel(payload: ExcelViewerExportPayload):
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Outlet Summary & RM%"

    header_fill = PatternFill(start_color="1E293B", end_color="1E293B", fill_type="solid")
    header_font = Font(color="FFFFFF", bold=True, size=10)
    total_fill = PatternFill(start_color="0F172A", end_color="0F172A", fill_type="solid")
    total_font = Font(color="FFFFFF", bold=True, size=10)

    sum_headers = [
        "Outlet Name",
        "Individual Sales",
        "Combo Sales",
        "Total Sales Qty",
        "Sales Amount (INR)",
        "Purchase Packs",
        "Purchase Units (Qty)",
        "Purchase Amount (INR)",
        "Diff (Purch - Sales)",
        "Amt Diff (Sales - Purch)",
        "RM % (Purch Amt / Sales Amt)",
    ]
    ws.append(sum_headers)
    for col_idx in range(1, len(sum_headers) + 1):
        cell = ws.cell(1, col_idx)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = Alignment(horizontal="center" if col_idx > 1 else "left")

    tot_ind = tot_cmb = tot_sq = tot_sa = tot_pp = tot_pu = tot_pa = 0.0
    for r in payload.summary_rows:
        sq = float(r.get("total_sales_qty") or 0)
        sa = float(r.get("sales_amount") or 0)
        pp = float(r.get("purchase_packs") or 0)
        pu = float(r.get("purchase_units") or 0)
        pa = float(r.get("purchase_amount") or 0)
        ind = float(r.get("individual_sales") or 0)
        cmb = float(r.get("combo_sales") or 0)
        diff = pu - sq
        amt_diff = sa - pa
        rm_pct = round((pa * 100.0) / sa, 2) if sa > 0 else "N/A"
        ws.append([r.get("outlet", ""), ind, cmb, sq, sa, pp, pu, pa, diff, amt_diff, rm_pct])
        tot_ind += ind
        tot_cmb += cmb
        tot_sq += sq
        tot_sa += sa
        tot_pp += pp
        tot_pu += pu
        tot_pa += pa

    if payload.summary_rows:
        tot_diff = tot_pu - tot_sq
        tot_amt_diff = tot_sa - tot_pa
        tot_rm = round((tot_pa * 100.0) / tot_sa, 2) if tot_sa > 0 else "N/A"
        ws.append(["Grand Total", tot_ind, tot_cmb, tot_sq, tot_sa, tot_pp, tot_pu, tot_pa, tot_diff, tot_amt_diff, tot_rm])
        last_r = ws.max_row
        for col_idx in range(1, len(sum_headers) + 1):
            c = ws.cell(last_r, col_idx)
            c.fill = total_fill
            c.font = total_font

    for col in ws.columns:
        max_len = max((len(str(cell.value or "")) for cell in col), default=10)
        ws.column_dimensions[col[0].column_letter].width = min(max_len + 4, 42)

    ws2 = wb.create_sheet("Item-Wise Sales & Purchase")
    item_headers = [
        "Outlet Name",
        "Category",
        "Item Name",
        "Size / Pack",
        "Individual Sales",
        "Combo Sales",
        "Total Sales Qty",
        "Sales Amount (INR)",
        "Purchase Packs",
        "Purchase Units (Qty)",
        "Purchase Amount (INR)",
        "Diff (Purch - Sales)",
        "Amt Diff (Sales - Purch)",
        "RM %",
    ]
    ws2.append(item_headers)
    for col_idx in range(1, len(item_headers) + 1):
        cell = ws2.cell(1, col_idx)
        cell.fill = header_fill
        cell.font = header_font

    for it in payload.item_rows:
        sq = float(it.get("sales_qty") or 0)
        sa = float(it.get("sales_amount") or 0)
        pu = float(it.get("purchase_units") or 0)
        pa = float(it.get("purchase_amount") or 0)
        diff = pu - sq
        amt_diff = sa - pa
        rm_pct = round((pa * 100.0) / sa, 2) if sa > 0 else "N/A"
        ws2.append([
            it.get("outlet", ""),
            it.get("category", ""),
            it.get("name", ""),
            it.get("size", ""),
            float(it.get("individual_sales") or 0),
            float(it.get("combo_sales") or 0),
            sq,
            sa,
            float(it.get("purchase_packs") or 0),
            pu,
            pa,
            diff,
            amt_diff,
            rm_pct,
        ])

    for col in ws2.columns:
        max_len = max((len(str(cell.value or "")) for cell in col), default=10)
        ws2.column_dimensions[col[0].column_letter].width = min(max_len + 4, 42)

    out = io.BytesIO()
    wb.save(out)
    out.seek(0)
    safe_name = "".join(ch if ch.isalnum() or ch in ("_", "-") else "_" for ch in payload.filename_prefix)
    return StreamingResponse(
        out,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f"attachment; filename={safe_name}.xlsx"},
    )
