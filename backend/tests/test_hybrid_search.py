import pytest
from app.services.destinations import _deduplicate_landmarks, normalize_destination_query
from app.services.hybrid_search import category_intent, rank_hybrid


def row(id, name, category, similarity=None, **extra):
    return dict(osm_id=id, osm_type="node", name=name, aliases=[], category=category,
                latitude=12.95, longitude=77.73, semantic_similarity=similarity, **extra)


def rank(query, rows):
    return rank_hybrid(normalize_destination_query(query), rows)


def test_name_and_category_even_without_vector():
    rows = [row(1, "Siddapura", "restaurant", .99),
            row(2, "Siddapura", "bus_stop", .85),
            row(3, "Kundalahalli", "bus_stop", .70)]
    assert [r["id"] for r in rank("Siddapura bus stop", rows)] == ["node:2"]
    assert rank("Siddapura bus stand", [rows[1] | {"semantic_similarity": None}])[0]["match_type"] == "exact_category"


def test_category_mismatch_never_selected():
    assert not rank("Siddapura bus stop", [row(1, "Siddapura", "restaurant", .99)])


def test_bus_stop_name_with_petrol_bunk():
    assert category_intent(normalize_destination_query("Bellandur Petrol Bunk bus stop"))[1] == "bus_stop"
    assert rank("Bellandur Petrol Bunk bus stop", [
        row(1, "Bellandur Petrol Bunk", "bus_stop", .8),
        row(2, "Bellandur Petrol Bunk", "fuel", .99),
    ])[0]["id"] == "node:1"


def test_semantic_only_requires_confirmation():
    result = rank("blue residential building", [row(1, "Disha Panchavati", "apartments", .85)])
    assert result[0]["match_type"] == "semantic_candidate"


def test_low_similarity_unknown_is_not_returned():
    assert not rank("Zzz unknown", [row(1, "Siddapura", "bus_stop", .20)])


def test_exact_name_beats_semantic_only():
    result = rank("Stanza", [row(1, "Stanza", "clothes", .7), row(2, "Different shop", "clothes", .99)])
    assert result[0]["id"] == "node:1"


def test_distinct_same_name_landmarks_preserved():
    rows = [row(1, "Siddapura", "restaurant"), row(2, "Siddapura", "bus_stop"),
            row(3, "Siddapura", "bus_stop")]
    assert len(_deduplicate_landmarks(rows)) == 3
    assert len(rank("Siddapura bus stop", rows)) == 2


def test_cross_type_duplicate_collapsed():
    first = row(1, "Temple", "temple")
    assert len(_deduplicate_landmarks([first, first | {"osm_type": "way", "osm_id": 2}])) == 1


@pytest.mark.parametrize("query", ["ಸಿದ್ದಾಪುರ ಬಸ್ ನಿಲ್ದಾಣ", "सिद्धपुरा बस स्टॉप"])
def test_multilingual_category_detection(query):
    assert category_intent(normalize_destination_query(query))[1] == "bus_stop"
