from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.settings import Settings
from app.models import Coordinates
from app.services.routing import cumulative_geometry_distances, route_segment_projections, segment_projection_meters
from app.services.landmarks import (
    cluster_route_landmarks, landmark_relevance, select_nearby_references,
    category_corridor_meters, evaluate_route_eligibility, signal_junction_id,
)
from test_route_api import LandmarkSupabase, landmark


def checkpoint(id, along, off, relevance, maneuver=None):
    return dict(id=id, name=id, distanceAlongRoute=along, distanceFromRoute=off,
                relevance=relevance, maneuverIndex=maneuver)


def test_default_corridor_is_100_meters(monkeypatch):
    monkeypatch.delenv("LANDMARK_CORRIDOR_METERS", raising=False)
    assert Settings(_env_file=None).landmark_corridor_meters == 100


def test_prominent_landmark_can_beat_nearer_shop():
    rows = [checkpoint("salon", 100, 3, .28), checkpoint("fuel", 125, 8, .8)]
    assert [r["id"] for r in cluster_route_landmarks(rows, 120)] == ["fuel"]


def test_maneuver_proximity_is_a_bonus_not_absolute_priority():
    rows = [checkpoint("turn-far", 100, 8, .76, 1),
            checkpoint("turn-near", 105, 8, .76, 1),
            checkpoint("hospital", 115, 1, 1)]
    distances = {"turn-far": 18, "turn-near": 2}
    assert [r["id"] for r in cluster_route_landmarks(
        rows[:2], 120, maneuver_distances=distances)] == ["turn-near"]
    assert [r["id"] for r in cluster_route_landmarks(
        rows, 120, maneuver_distances=distances)] == ["hospital"]


def test_shell_can_beat_turn_associated_restaurant():
    # Illustrative Shell offset; actual route distance must be measured.
    rows = [checkpoint("ambur", 289, 6.39, .4, 2),
            checkpoint("shell", 350, 55, .8)]
    diagnostics = []
    result = cluster_route_landmarks(rows, 120,
                                    maneuver_distances={"ambur": 10},
                                    diagnostics=diagnostics)
    assert [r["id"] for r in result] == ["shell"]
    by_id = {r["id"]: r for r in diagnostics}
    assert by_id["shell"]["rankingScore"] == pytest.approx(.61)
    assert by_id["ambur"]["reason"] == "lower_cluster_rank"
    assert by_id["ambur"]["beatenById"] == "shell"
    assert by_id["ambur"]["selected"] is False
    assert by_id["shell"]["selected"] is True


def test_cluster_winners_less_than_50_meters_apart_keep_the_stronger_one():
    rows = [checkpoint("a", 0, 4, .3), checkpoint("b", 110, 8, .8),
            checkpoint("c", 125, 4, .4), checkpoint("d", 260, 9, .8)]
    diagnostics = []
    result = cluster_route_landmarks(list(reversed(rows)), 120, diagnostics=diagnostics)
    assert [r["id"] for r in result] == ["b", "d"]
    by_id = {r["id"]: r for r in diagnostics}
    assert by_id["c"]["reason"] == "minimum_spacing"
    assert by_id["c"]["beatenById"] == "b"
    assert by_id["c"]["selected"] is False


@pytest.mark.parametrize("gap,expected", [(49.9, ["strong"]), (50, ["strong", "next"]), (50.1, ["strong", "next"])])
def test_minimum_gap_boundary(gap, expected):
    rows = [checkpoint("anchor", 0, 4, .28),
            checkpoint("strong", 100, 3, .8),
            checkpoint("next", 100 + gap, 4, .76)]
    assert [r["id"] for r in cluster_route_landmarks(rows, 120)] == expected


def test_rejected_intermediate_winner_cannot_suppress_another_checkpoint():
    rows = [checkpoint("first", 0, 5, .76),
            checkpoint("middle", 40, 5, .7),
            checkpoint("last", 80, 5, .8)]
    diagnostics = []
    result = cluster_route_landmarks(rows, 30, diagnostics=diagnostics)
    assert [r["id"] for r in result] == ["first", "last"]
    by_id = {r["id"]: r for r in diagnostics}
    assert by_id["middle"]["beatenById"] == "last"


def test_shell_and_siddapura_bus_stop_survive_boundary_spacing():
    # Actual candidate distances and relevance from the Siddapura route.
    # The first row anchors cluster 2 at 324.65 m.
    rows = [
        checkpoint("weaver", 324.653659, 17.707699, .28),
        checkpoint("ambur", 324.681214, 6.389705, .4, 3),
        checkpoint("shell", 381.566517, 44.226467, .8),
        checkpoint("golden-bakes", 445.268626, 18.242371, .4),
        checkpoint("siddapura", 450.975247, 3.375463, .76),
    ]
    diagnostics = []
    result = cluster_route_landmarks(
        rows, 120, maneuver_distances={"ambur": 11.396424},
        diagnostics=diagnostics,
    )
    assert [r["id"] for r in result] == ["shell", "siddapura"]
    by_id = {r["id"]: r for r in diagnostics}
    assert by_id["shell"]["selected"] is True
    assert by_id["siddapura"]["selected"] is True
    assert by_id["ambur"]["beatenById"] == "shell"
    assert result[1]["distanceAlongRoute"] - result[0]["distanceAlongRoute"] == pytest.approx(69.40873)



def physical_checkpoint(id, along, name, category, relevance=.76, *, north=0, aliases=(), maneuver=None, off=4):
    # Roughly metre-spaced synthetic coordinates near Bengaluru.
    return checkpoint(id, along, off, relevance, maneuver) | {
        "name": name, "category": category, "aliases": list(aliases),
        "latitude": 12.95 + north / 111_195,
        "longitude": 77.73 + along / 108_350,
    }


def test_opposite_direction_bus_stops_are_deduplicated_before_clustering():
    rows = [
        physical_checkpoint("a", 0, "Brookefields (towards Whitefield)", "bus_stop", off=5),
        physical_checkpoint("b", 125, "Brookefields (towards Kundalahalli)", "bus_stop", north=15, off=3),
        physical_checkpoint("c", 280, "Brookefields", "bus_stop"),
    ]
    diagnostics = []
    result = cluster_route_landmarks(rows, 120, diagnostics=diagnostics)
    assert [r["id"] for r in result] == ["b", "c"]
    by_id = {r["id"]: r for r in diagnostics}
    assert by_id["a"]["reason"] == "semantic_duplicate"
    assert by_id["a"]["beatenById"] == "b"
    assert by_id["a"]["normalizedNames"] == ["brookefields"]
    assert by_id["c"]["reason"] == "selected"


def test_bus_stop_deduplication_requires_identity_and_geographic_proximity():
    rows = [
        physical_checkpoint("a", 0, "Brookefields", "bus_stop"),
        physical_checkpoint("b", 125, "Kundalahalli", "bus_stop"),
        physical_checkpoint("c", 250, "Kundalahalli", "bus_stop", north=160),
        physical_checkpoint("d", 400, "Bus stop", "bus_stop"),
        physical_checkpoint("e", 530, "Bus stop", "bus_stop"),
    ]
    assert [r["id"] for r in cluster_route_landmarks(rows, 120)] == ["a", "b", "c", "d", "e"]


def test_named_aliases_and_unicode_are_preserved():
    rows = [
        physical_checkpoint("a", 0, "ಸಿದ್ದಾಪುರ", "bus_stop", aliases=["Siddapura Bus Stop"]),
        physical_checkpoint("b", 130, "Siddapura (towards Kundalahalli)", "bus_stop", off=2),
    ]
    diagnostics = []
    assert [r["id"] for r in cluster_route_landmarks(rows, 120, diagnostics=diagnostics)] == ["b"]
    assert "ಸಿದ್ದಾಪುರ" in diagnostics[0]["normalizedNames"]


def test_signal_grouping_uses_maneuvers_and_does_not_merge_distinct_turns():
    rows = [
        physical_checkpoint("a", 0, "Traffic signals", "traffic_signals", maneuver=1, off=2),
        physical_checkpoint("b", 60, "Traffic signals", "traffic_signals", maneuver=1, off=8),
        physical_checkpoint("c", 120, "Traffic signals", "traffic_signals", maneuver=2, off=3),
    ]
    diagnostics = []
    result = cluster_route_landmarks(rows, 50, maneuver_distances={"a": 0, "b": 8, "c": 0}, diagnostics=diagnostics)
    assert [r["id"] for r in result] == ["a", "c"]
    assert diagnostics[1]["reason"] == "semantic_duplicate"
    assert diagnostics[1]["beatenById"] == "a"


def test_generic_signal_nodes_merge_only_when_very_close():
    rows = [
        physical_checkpoint("a", 0, "Traffic signal", "traffic_signals", off=2),
        physical_checkpoint("b", 30, "Traffic signals", "traffic_signals", off=8),
        physical_checkpoint("c", 70, "Traffic signals", "traffic_signals", off=3),
    ]
    diagnostics = []
    assert [r["id"] for r in cluster_route_landmarks(rows, 20, diagnostics=diagnostics)] == ["a", "c"]
    assert diagnostics[1]["reason"] == "semantic_duplicate"


def test_duplicate_groups_cannot_chain_across_route():
    rows = [
        physical_checkpoint("a", 0, "Brookefields", "bus_stop", off=3),
        physical_checkpoint("b", 100, "Brookefields", "bus_stop", off=1),
        physical_checkpoint("c", 200, "Brookefields", "bus_stop", off=3),
    ]
    diagnostics = []
    assert len(cluster_route_landmarks(rows, 50, diagnostics=diagnostics)) == 2
    assert sum(r["reason"] == "semantic_duplicate" for r in diagnostics) == 1


def test_diversity_penalty_prefers_a_competitive_different_category():
    rows = [
        physical_checkpoint("first", 0, "Stop A", "bus_stop"),
        physical_checkpoint("second", 130, "Stop B", "bus_stop"),
        physical_checkpoint("temple", 150, "Temple A", "temple", .70),
        physical_checkpoint("third", 270, "Stop C", "bus_stop"),
    ]
    diagnostics = []
    result = cluster_route_landmarks(rows, 120, diagnostics=diagnostics)
    assert [r["id"] for r in result] == ["first", "temple", "third"]
    by_id = {r["id"]: r for r in diagnostics}
    assert by_id["second"]["diversityFactor"] == pytest.approx(.85)
    assert by_id["second"]["adjustedRankingScore"] == pytest.approx(by_id["second"]["rankingScore"] * .85)
    assert by_id["third"]["diversityFactor"] == 1


def test_diversity_compounds_but_valid_turn_cues_are_exempt():
    rows = [
        physical_checkpoint("first", 0, "Stop A", "bus_stop"),
        physical_checkpoint("second", 130, "Stop B", "bus_stop"),
        physical_checkpoint("third", 260, "Stop C", "bus_stop"),
        physical_checkpoint("turn", 390, "Stop D", "bus_stop", maneuver=2),
    ]
    diagnostics = []
    assert len(cluster_route_landmarks(rows, 120, maneuver_distances={"turn": 5}, diagnostics=diagnostics)) == 4
    assert [r["diversityFactor"] for r in diagnostics] == pytest.approx([1, .85, .85 ** 2, 1])
    assert diagnostics[3]["categoryRepetitionCount"] == 3


@pytest.mark.parametrize("category,limit", [("fuel", 60), ("apartments", 100), ("railway_station", 200), ("restaurant", 30)])
def test_named_site_deduplication_uses_category_specific_bounds(category, limit):
    rows = [
        physical_checkpoint("a", 0, "Example Place", category, off=2),
        physical_checkpoint("b", limit - 2, "Example Place", category, off=3),
        physical_checkpoint("c", limit + 10, "Example Place", category, off=4),
    ]
    diagnostics = []
    cluster_route_landmarks(rows, 10, diagnostics=diagnostics)
    assert diagnostics[1]["reason"] == "semantic_duplicate"
    assert diagnostics[2]["reason"] != "semantic_duplicate"



def local_point(east, north):
    return Coordinates(latitude=12.95 + north / 111_320, longitude=77.73 + east / 108_480)


def evaluate_geometry(category, coordinate, route, *, associated=False, corridor=100):
    cumulative = cumulative_geometry_distances(route)
    return evaluate_route_eligibility(
        {"category": category},
        list(route_segment_projections(route, coordinate, cumulative)),
        corridor_meters=corridor, turn_tolerance_meters=20,
        maneuver_associated=associated,
    )


def test_raw_projection_distinguishes_segment_extensions():
    distance, fraction, raw = segment_projection_meters(local_point(125, 10), local_point(0, 0), local_point(100, 0))
    assert raw == pytest.approx(1.25)
    assert fraction == 1
    assert distance == pytest.approx((25**2 + 10**2)**.5, abs=.1)
    assert segment_projection_meters(local_point(0, 0), local_point(0, 0), local_point(0, 0))[2] is None


def test_bus_stop_on_untravelled_junction_arm_is_ineligible():
    # Approach from south, turn west. East arm is never travelled.
    route = [local_point(0, -150), local_point(0, 0), local_point(-150, 0)]
    result = evaluate_geometry("bus_stop", local_point(18, 5), route, associated=True)
    assert result.distance < 25
    assert result.reason == "outside_travelled_segment"
    assert evaluate_geometry("bus_stop", local_point(-40, 12), route).reason is None


def test_traffic_signal_at_actual_junction_can_use_exception():
    route = [local_point(0, -150), local_point(0, 0), local_point(-150, 0)]
    coordinate = local_point(18, 5)
    assert evaluate_geometry("traffic_signals", coordinate, route).reason == "outside_travelled_segment"
    result = evaluate_geometry("traffic_signals", coordinate, route, associated=True)
    assert result.reason is None and result.junction_exception


def test_large_landmark_keeps_wider_corridor():
    route = [local_point(0, 0), local_point(200, 0)]
    coordinate = local_point(100, 45)
    assert evaluate_geometry("bus_stop", coordinate, route).reason == "outside_category_corridor"
    assert evaluate_geometry("shop", coordinate, route).reason == "outside_category_corridor"
    assert evaluate_geometry("fuel", coordinate, route).reason is None
    assert evaluate_geometry("fuel", coordinate, route, corridor=40).reason == "outside_category_corridor"


def test_nearby_valid_segment_is_used_at_polyline_vertex():
    route = [local_point(0, 0), local_point(100, 0), local_point(100, 100)]
    result = evaluate_geometry("bus_stop", local_point(105, 10), route)
    assert result.reason is None
    assert 0 <= result.raw_fraction <= 1


def test_looping_route_rejects_ambiguous_bus_stop_projection():
    route = [local_point(0, 0), local_point(200, 0), local_point(200, 15), local_point(0, 15)]
    result = evaluate_geometry("bus_stop", local_point(80, 7), route)
    assert result.reason == "ambiguous_route_projection"


def test_category_aware_proximity_scores():
    rows = [
        physical_checkpoint("stop", 100, "Stop A", "bus_stop", off=20),
        physical_checkpoint("fuel", 250, "Shell", "fuel", .8, off=20),
    ]
    diagnostics = []
    cluster_route_landmarks(rows, 120, diagnostics=diagnostics)
    by_id = {row["id"]: row for row in diagnostics}
    assert by_id["stop"]["weightedComponents"]["routeProximity"] == pytest.approx(.04)
    assert by_id["fuel"]["weightedComponents"]["routeProximity"] == pytest.approx(.16)
    assert category_corridor_meters({"category": "apartment"}, 60) == 60


def test_route_endpoint_rejects_wrong_arm_before_deduplication():
    app = create_app()
    route = [local_point(0, -150), local_point(0, 0), local_point(-150, 0)]
    wrong = local_point(18, 5)
    valid = local_point(-40, 12)
    app.state.landmark_supabase = LandmarkSupabase([
        landmark(1, progress=.5, name="Siddapura (towards Whitefield)") | {
            "category": "bus_stop", "landmark_relevance": .76,
            "latitude": wrong.latitude, "longitude": wrong.longitude,
        },
        landmark(2, progress=.65, name="Siddapura (towards Kundalahalli)") | {
            "category": "bus_stop", "landmark_relevance": .76,
            "latitude": valid.latitude, "longitude": valid.longitude,
        },
    ])
    app.state.settings = SimpleNamespace(
        landmark_corridor_meters=100, max_route_landmarks=2000,
        landmark_rpc_page_size=1000, landmark_turn_tolerance_meters=20,
        agent_landmark_cluster_meters=120,
    )
    body = {
        "geometry": [p.model_dump() for p in route],
        "distanceMeters": cumulative_geometry_distances(route)[-1], "steps": [],
    }
    response = TestClient(app).post("/api/routes/landmarks?debugLandmarks=true", json=body)
    assert response.status_code == 200
    data = response.json()
    assert [r["id"] for r in data["landmarks"]] == ["node:2"]
    info = data["landmarkDiagnostics"]
    assert info["candidateCount"] == 2
    assert info["eligibleCandidateCount"] == 1
    assert info["ineligibleCandidateCount"] == 1
    by_id = {row["id"]: row for row in info["candidates"]}
    assert by_id["node:1"]["reason"] == "outside_travelled_segment"
    assert by_id["node:1"]["rankingScore"] is None
    assert by_id["node:2"]["eligible"] is True



def test_recognizable_major_site_can_beat_competing_bus_stop():
    rows = [
        physical_checkpoint("bus", 100, "Siddapura", "bus_stop", off=3),
        physical_checkpoint("shell", 130, "Shell", "fuel", .8, off=44),
    ]
    diagnostics = []
    result = cluster_route_landmarks(rows, 120, diagnostics=diagnostics)
    assert [r["id"] for r in result] == ["shell"]
    by_id = {row["id"]: row for row in diagnostics}
    assert by_id["shell"]["fixedLandmarkBonus"] == .08
    assert by_id["shell"]["rankingScore"] == pytest.approx(by_id["shell"]["baseRankingScore"] + .08)
    assert by_id["bus"]["fixedLandmarkBonus"] == 0
    assert by_id["bus"]["clusterWinnerId"] == "shell"


def test_major_site_bonus_requires_meaningful_name_and_relevance():
    rows = [
        physical_checkpoint("generic", 0, "Petrol pump", "fuel", .8),
        physical_checkpoint("low", 150, "Named Fuel", "fuel", .4),
    ]
    diagnostics = []
    cluster_route_landmarks(rows, 120, diagnostics=diagnostics)
    assert [row["fixedLandmarkBonus"] for row in diagnostics] == [0, 0]


def test_signals_on_same_junction_arms_merge_across_clusters():
    rows = [
        physical_checkpoint("a", 30, "Traffic signals", "traffic_signals", off=2, maneuver=4),
        physical_checkpoint("b", 100, "Traffic signals", "traffic_signals", off=3),
        physical_checkpoint("c", 170, "Traffic signals", "traffic_signals", off=2),
    ]
    diagnostics = []
    result = cluster_route_landmarks(
        rows, 60, signal_junctions={"a": 4, "b": 4, "c": 5},
        maneuver_distances={"a": 5}, diagnostics=diagnostics,
    )
    assert [r["id"] for r in result] == ["a", "c"]
    assert diagnostics[1]["reason"] == "semantic_duplicate"
    assert diagnostics[1]["signalJunctionId"] == 4


def test_signal_junction_assignment_uses_both_distances_and_unique_anchor():
    row = physical_checkpoint("a", 100, "Signal", "traffic_signals")
    location = Coordinates(latitude=row["latitude"], longitude=row["longitude"])
    assert signal_junction_id(row, [(1, location, 130)], 1) == 1
    assert signal_junction_id(row, [(1, location, 170)], 1) is None
    assert signal_junction_id(row, [(1, location, 130), (2, location, 140)], 1) is None
    assert signal_junction_id(row | {"maneuverIndex": 2}, [(1, location, 130)], 1) is None


def test_terminal_debug_does_not_change_normal_response(capsys):
    app = create_app()
    app.state.landmark_supabase = LandmarkSupabase([
        landmark(1, progress=.1, name="Shell") | {"category": "fuel", "landmark_relevance": .8},
    ])
    app.state.settings = SimpleNamespace(
        landmark_corridor_meters=100, max_route_landmarks=2000,
        landmark_rpc_page_size=1000, landmark_turn_tolerance_meters=20,
        agent_landmark_cluster_meters=120, landmark_debug_logs=True,
    )
    body = {
        "geometry": [{"latitude": 12.9, "longitude": 77.6},
                     {"latitude": 12.91, "longitude": 77.61}],
        "distanceMeters": 1550, "steps": [],
    }
    response = TestClient(app).post("/api/routes/landmarks", json=body)
    assert response.status_code == 200
    assert "landmarkDiagnostics" not in response.json()
    output = capsys.readouterr().out
    assert "LANDMARK DEBUG BEGIN" in output and "LANDMARK DEBUG END" in output
    assert '"stage": "candidate"' in output and '"name": "Shell"' in output
    assert '"stage": "pipeline"' in output and '"stage": "final"' in output


@pytest.mark.parametrize("value,expected", [(0, 0), (1, 1), (.76, .76), (None, .5), ("invalid", .5), (float("nan"), .5), (-1, .5)])
def test_relevance_validation(value, expected):
    assert landmark_relevance(value) == expected


def test_nearby_reference_ranking_respects_radius_and_deduplicates_names():
    rows = [
        dict(id="salon", name="Salon", relevance=.28, distanceMeters=5),
        dict(id="fuel", name="Petrol Pump", relevance=.8, distanceMeters=35),
        dict(id="fuel-duplicate", name=" petrol  pump ", relevance=.8, distanceMeters=40),
        dict(id="temple", name="Temple", relevance=.76, distanceMeters=65),
        dict(id="far", name="Hospital", relevance=1, distanceMeters=251),
    ]
    assert [r["id"] for r in select_nearby_references(rows, 250)] == ["fuel", "temple", "salon"]


def test_route_enrichment_uses_stored_relevance_and_keeps_contract():
    app = create_app()
    app.state.landmark_supabase = LandmarkSupabase([
        landmark(1, progress=.1, name="Salon", distance=3) | {"landmark_relevance": .28},
        landmark(2, progress=.12, name="Petrol Pump", distance=8) | {"landmark_relevance": .8},
    ])
    app.state.settings = SimpleNamespace(
        landmark_corridor_meters=50, max_route_landmarks=2000,
        landmark_rpc_page_size=1000, landmark_turn_tolerance_meters=20,
        agent_landmark_cluster_meters=120,
    )
    client = TestClient(app)
    body = {
        "geometry": [{"latitude": 12.9, "longitude": 77.6},
                     {"latitude": 12.91, "longitude": 77.61}],
        "distanceMeters": 1550, "steps": [],
    }
    response = client.post("/api/routes/landmarks", json=body)
    assert response.status_code == 200
    data = response.json()
    assert data["landmarkStatus"] == "available"
    assert [item["id"] for item in data["landmarks"]] == ["node:2"]
    assert data["landmarks"][0]["relevance"] == .8
    assert "maneuverIndex" in data["landmarks"][0]
    assert "landmarkDiagnostics" not in data
    debug = client.post("/api/routes/landmarks?debugLandmarks=true", json=body).json()
    assert debug["landmarks"] == data["landmarks"]
    info = debug["landmarkDiagnostics"]
    assert info["candidateCount"] == 2
    assert info["selectedCount"] == 1
    assert info["corridorMeters"] == 50
    assert info["minimumSpacingMeters"] == 50
    assert info["deduplicatedCandidateCount"] == 2
    assert info["categoryRepetitionPenalty"] == .15
    assert info["deduplicationDistanceMeters"]["bus_stop"] == 150
    assert [r["selected"] for r in info["candidates"]] == [False, True]
    assert info["candidates"][0]["beatenById"] == "node:2"


def test_nearby_endpoint_passes_stored_scores_to_ranker(monkeypatch):
    from app.routers import navigation
    app = create_app()
    app.state.landmark_supabase = SimpleNamespace(table=lambda _: None)
    app.state.settings = SimpleNamespace(nearby_landmark_radius_meters=250)
    candidate = dict(osm_type="node", osm_id=1, latitude=12.9, longitude=77.6)

    async def fake_rows(build_query):
        return [candidate]

    async def fake_references(client, geometry, radius, *, include_relevance=False):
        assert include_relevance
        return [
            candidate | {"id": "node:1", "name": "Destination", "landmark_relevance": .8},
            dict(id="node:2", name="Salon", latitude=12.90004, longitude=77.6, landmark_relevance=.28),
            dict(id="node:3", name="Temple", latitude=12.9003, longitude=77.6, landmark_relevance=.76),
        ]

    monkeypatch.setattr(navigation, "rows", fake_rows)
    monkeypatch.setattr(navigation, "reference_places", fake_references)
    response = TestClient(app).post("/api/places/nearby-landmarks", json={"candidateIds": ["node:1"]})
    assert response.status_code == 200
    results = response.json()["landmarks"]["node:1"]
    assert [r["id"] for r in results] == ["node:3", "node:2"]
    assert results[0]["relevance"] == .76


def test_personal_preference_bonus_can_change_checkpoint_winner_without_changing_global_relevance():
    familiar = physical_checkpoint("familiar", 0, "Familiar shop", "shop", .70)
    globally_prominent = physical_checkpoint("global", 60, "Popular shop", "shop", .80)
    original_relevance = [familiar["relevance"], globally_prominent["relevance"]]
    diagnostics = []

    selected = cluster_route_landmarks(
        [familiar, globally_prominent], 120,
        personal_bonuses={"familiar": .15},
        diagnostics=diagnostics,
    )

    assert [row["id"] for row in selected] == ["familiar"]
    assert [familiar["relevance"], globally_prominent["relevance"]] == original_relevance
    by_id = {row["id"]: row for row in diagnostics}
    assert by_id["familiar"]["personalPreferenceBonus"] == pytest.approx(.15)
    assert by_id["global"]["personalPreferenceBonus"] == 0


def test_personal_preference_bonus_is_bounded():
    row = physical_checkpoint("familiar", 0, "Familiar shop", "shop", .70)
    diagnostics = []
    cluster_route_landmarks(
        [row], 120, personal_bonuses={"familiar": .9}, diagnostics=diagnostics,
    )
    assert diagnostics[0]["personalPreferenceBonus"] == pytest.approx(.20)

    diagnostics = []
    cluster_route_landmarks(
        [row], 120, personal_bonuses={"familiar": -.9}, diagnostics=diagnostics,
    )
    assert diagnostics[0]["personalPreferenceBonus"] == pytest.approx(-.15)
