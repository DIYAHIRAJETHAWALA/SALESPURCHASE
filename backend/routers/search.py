import re
from typing import List, Optional
from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session
from sqlalchemy import func, or_
from rapidfuzz import fuzz
from backend.database import get_db
from backend.models import Outlet, OutletAlias, Item
from backend.schemas import OutletSearchResult
from backend.matching import normalize_text

router = APIRouter(prefix="/api/search", tags=["Search"])


def phonetic_normalize(text: Optional[str]) -> str:
    s = re.sub(r"<br\s*/?>", " ", str(text or ""), flags=re.IGNORECASE)
    s = re.sub(r"[^a-z0-9\s]", " ", s.lower()).strip()
    s = re.sub(r"\s+", " ", s)
    if not s:
        return ""
    s = (
        s.replace("ph", "f")
        .replace("ck", "k")
        .replace("qu", "k")
        .replace("q", "k")
        .replace("oo", "u")
        .replace("ou", "u")
        .replace("ee", "i")
        .replace("ea", "i")
        .replace("ie", "i")
        .replace("y", "i")
    )
    s = re.sub(r"c(?=[ei])", "s", s)
    s = s.replace("c", "k").replace("z", "s").replace("w", "v")
    s = re.sub(r"(.)\1+", r"\1", s)
    return s.strip()


@router.get("/outlets", response_model=List[OutletSearchResult])
def search_outlets(
    q: str = Query(..., min_length=1, description="Query string for outlet search"),
    limit: int = 15,
    db: Session = Depends(get_db)
):
    """
    Intelligent autocomplete search matching official outlet name, code, city,
    and all registered aliases using both substring and RapidFuzz fuzzy scoring.
    """
    clean_q = q.strip().lower()
    norm_q = normalize_text(q)

    outlets = db.query(Outlet).filter(Outlet.is_active == True).all()
    results = []

    for o in outlets:
        aliases_list = [a.raw_alias for a in o.aliases]
        official_lower = o.official_name.lower()
        code_lower = (o.code or "").lower()
        city_lower = (o.city or "").lower()

        # Score calculation
        best_score = 0.0

        # Exact substring matches get high priority
        if clean_q == official_lower:
            best_score = 100.0
        elif clean_q == code_lower:
            best_score = 100.0
        elif clean_q in official_lower:
            best_score = 95.0
        elif clean_q in code_lower or (city_lower and clean_q in city_lower):
            best_score = 90.0
        else:
            # Check aliases
            for alias in aliases_list:
                alias_lower = alias.lower()
                if clean_q == alias_lower:
                    best_score = max(best_score, 98.0)
                elif clean_q in alias_lower:
                    best_score = max(best_score, 92.0)

        # Fuzzy check if score is not already maximum
        if best_score < 90.0:
            fuzz_official = max(
                fuzz.token_sort_ratio(norm_q, o.normalized_name),
                fuzz.partial_ratio(norm_q, o.normalized_name)
            )
            best_score = max(best_score, fuzz_official)

            for alias in aliases_list:
                norm_a = normalize_text(alias)
                fuzz_a = max(
                    fuzz.token_sort_ratio(norm_q, norm_a),
                    fuzz.partial_ratio(norm_q, norm_a)
                )
                best_score = max(best_score, fuzz_a)

        if best_score >= 50.0:
            results.append({
                "id": o.id,
                "official_name": o.official_name,
                "code": o.code,
                "city": o.city,
                "aliases": aliases_list[:5],
                "match_score": round(best_score, 1)
            })

    # Sort descending by match score
    results.sort(key=lambda x: x["match_score"], reverse=True)
    return [OutletSearchResult(**r) for r in results[:limit]]


@router.get("/items")
def search_items(
    q: str = Query(..., min_length=1, description="Query string for food item / recipe search"),
    category: Optional[str] = Query(None, description="Optional category filter e.g. Burger, Pizza"),
    limit: int = 25,
    db: Session = Depends(get_db),
):
    """
    Typo-tolerant phonetic + fuzzy search for food items and recipes.
    Handles misspellings like 'tiky', 'tikky', 'tykki' -> 'Tikki', 'Veg Tikki'.
    """
    clean_q = q.strip().lower()
    phon_q = phonetic_normalize(q)
    cat_filter = (category or "").strip().lower()

    items = db.query(Item).all()
    results = []

    for it in items:
        if cat_filter and cat_filter not in (it.category or "").lower():
            continue

        name_lower = (it.name or "").lower()
        phon_name = phonetic_normalize(it.name)
        best_score = 0.0

        if clean_q == name_lower:
            best_score = 100.0
        elif clean_q in name_lower:
            best_score = 95.0
        elif phon_q and phon_q == phon_name:
            best_score = 94.0
        elif phon_q and phon_q in phon_name:
            best_score = 90.0
        else:
            fuzz_raw = max(
                fuzz.token_sort_ratio(clean_q, name_lower),
                fuzz.partial_ratio(clean_q, name_lower),
            )
            fuzz_phon = (
                max(
                    fuzz.token_sort_ratio(phon_q, phon_name),
                    fuzz.partial_ratio(phon_q, phon_name),
                )
                if phon_q and phon_name
                else 0.0
            )
            best_score = max(fuzz_raw, fuzz_phon)

        if best_score >= 55.0:
            results.append({
                "id": it.id,
                "name": it.name,
                "code": it.code,
                "category": it.category,
                "match_score": round(best_score, 1),
            })

    results.sort(key=lambda x: x["match_score"], reverse=True)
    return results[:limit]