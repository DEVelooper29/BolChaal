"""Category-aware candidate ranking; vector similarity is not route confidence."""
import math
from typing import Any

from .destinations import (
    CATEGORY_TERMS, MAX_AMBIGUOUS_RESULTS, AUTO_SELECT_MARGIN,
    MIN_MATCH_SCORE, _distance, _score_landmark, _text_score,
    normalize_destination_query,
)

# Treat dataset-specific equivalent categories as compatible, not as new names.
CATEGORY_EQUIVALENTS = {"apartment": "apartments", "chemist": "pharmacy"}


def category_intent(query: str) -> tuple[str, str | None]:
    # Prefer suffixes: "Bellandur Petrol Bunk bus stop" refers to a bus stop.
    terms = sorted(
        {(normalize_destination_query(term), category) for term, category in CATEGORY_TERMS.items()},
        key=lambda item: (-len(item[0]), item[0], item[1]),
    )
    for term, category in terms:
        if query.endswith(" " + term):
            return query[:-len(term)].strip(), category
    for term, category in terms:
        if query.startswith(term + " "):
            return query[len(term):].strip(), category
    return query, None


def compatible_category(row: dict[str, Any], requested: str) -> bool:
    actual = str(row.get("category") or "").casefold().strip()
    if actual and actual not in {"yes", "other", "unknown"}:
        return CATEGORY_EQUIVALENTS.get(actual, actual) == requested
    tags = row.get("osm_tags") or {}
    return any(CATEGORY_EQUIVALENTS.get(str(tags.get(key)), str(tags.get(key))) == requested
               for key in ("amenity", "shop", "highway", "building", "healthcare", "leisure", "tourism"))


def rank_hybrid(query, rows, origin=None, min_similarity=0.68):
    identity, category = category_intent(query)
    ranked = []
    for row in rows:
        base = _score_landmark(query, row)
        lexical = base["match_score"]
        if category:
            if not compatible_category(row, category):
                # Explicit category takes precedence even if the name is similar.
                continue
            for name in [row.get("name") or "", *(row.get("aliases") or [])]:
                normalized = normalize_destination_query(str(name))
                stripped, candidate_category = category_intent(normalized)
                lexical = max(lexical, _text_score(identity, normalized))
                if candidate_category == category:
                    lexical = max(lexical, _text_score(identity, stripped))
        try:
            semantic = float(row.get("semantic_similarity"))
            if not math.isfinite(semantic):
                semantic = None
        except (ValueError, TypeError):
            semantic = None

        # Exact compatible name/alias is stronger than vector resemblance.
        exact = lexical == 1.0
        # Semantic candidates can be offered but never auto-selected without
        # reliable name evidence. Scores below are ordering signals, not probabilities.
        eligible_semantic = semantic is not None and semantic >= min_similarity
        if lexical < MIN_MATCH_SCORE and not eligible_semantic:
            continue
        if exact:
            score = 1.0 if base["match_score"] == 1.0 else 0.98
            match_type = base["match_type"] if base["match_score"] == 1.0 else "exact_category"
        else:
            parts = [(0.30, lexical)]
            if semantic is not None:
                parts.append((0.45, max(0.0, min(1.0, semantic))))
            if category:
                parts.append((0.20, 1.0))
            if origin:
                parts.append((0.05, 1 / (1 + _distance(origin, row) / 1000)))
            score = sum(weight * value for weight, value in parts) / sum(weight for weight, _ in parts)
            # Strong lexical results remain available during an inference outage.
            if lexical >= 0.90:
                score = max(score, lexical * 0.97)
            match_type = "hybrid_name" if lexical >= 0.90 and score >= 0.84 else "semantic_candidate"
        ranked.append(base | {"match_score": score, "match_type": match_type,
                              "_lexical": lexical, "_semantic_eligible": eligible_semantic})

    ranked.sort(key=lambda row: (-row["match_score"],
                                _distance(origin, row) if origin else 0, row["id"]))
    if not ranked:
        return []
    first = ranked[0]
    # Never auto-select when another plausible candidate is close.
    close = [row for row in ranked
             if first["match_score"] - row["match_score"] < AUTO_SELECT_MARGIN]
    if len(close) >= 2:
        return close[:MAX_AMBIGUOUS_RESULTS]
    if first["match_type"] != "semantic_candidate":
        return [first]
    # A weak lexical-only singleton is not a valid result; a semantic-only
    # singleton is returned explicitly for user confirmation in the agent.
    return [first] if first["_semantic_eligible"] else []
