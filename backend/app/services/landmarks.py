import asyncio
import math
import re
import unicodedata
from dataclasses import dataclass
from time import perf_counter
from typing import Any, Literal

from ..logging import api_error, perf_elapsed, perf_span
from ..errors import ApiError, supabase_auth_error, SUPABASE_AUTH_MESSAGE
from ..models import Coordinates, RouteLandmark


LandmarkStatus = Literal["available", "unavailable", "truncated"]
MINIMUM_CHECKPOINT_SPACING_METERS = 50.0
CATEGORY_REPETITION_PENALTY = 0.15
# Bounded preference for named, durable, recognizable sites, not a brand rule.
FIXED_LANDMARK_BONUS = 0.08
FIXED_LANDMARK_MIN_RELEVANCE = 0.68
FIXED_LANDMARK_CATEGORIES = frozenset({
    "fuel", "hospital", "mall", "temple", "church", "mosque",
    "place_of_worship", "school", "college", "university", "railway_station",
})
SIGNAL_JUNCTION_RADIUS_METERS = 60.0
SIGNAL_JUNCTION_PAIR_LIMIT_METERS = 120.0

# Eligibility is distinct from the broad Supabase retrieval corridor.
CATEGORY_CORRIDOR_METERS = {
    "bus_stop": 25.0, "traffic_signals": 25.0,
    "shop": 35.0, "salon": 35.0, "hairdresser": 35.0, "beauty": 35.0,
    "pharmacy": 35.0, "hardware": 35.0, "laundry": 35.0,
    "convenience": 35.0, "bakery": 35.0, "confectionery": 35.0,
    "restaurant": 50.0, "cafe": 50.0, "fast_food": 50.0,
    "temple": 75.0, "place_of_worship": 75.0, "church": 75.0,
    "mosque": 75.0, "school": 75.0, "college": 75.0,
    "fuel": 100.0, "hospital": 100.0, "mall": 100.0,
    "apartments": 100.0, "university": 100.0, "railway_station": 100.0,
    "bus_station": 100.0, "supermarket": 100.0, "hotel": 100.0,
}
DEFAULT_CATEGORY_CORRIDOR_METERS = 35.0
STRICT_SEGMENT_CATEGORIES = frozenset({"bus_stop", "traffic_signals"})
PROJECTION_DISTANCE_SLACK_METERS = 5.0

# These bounds apply to both straight-line and along-route separation.
DEDUPLICATION_DISTANCE_METERS = {
    "bus_stop": 150.0,
    "traffic_signals": 80.0,
    "railway_station": 200.0,
    "fuel": 60.0,
    "apartments": 100.0,
}
DEFAULT_DEDUPLICATION_DISTANCE_METERS = 30.0
UNNAMED_SIGNAL_DISTANCE_METERS = 35.0
_CATEGORY_ALIASES = {
    "busstop": "bus_stop", "traffic_signal": "traffic_signals",
    "rail_station": "railway_station", "station": "railway_station",
    "apartment": "apartments", "petrol_pump": "fuel",
    "chemist": "pharmacy",
}
_GENERIC_NAMES = {
    "bus stop", "busstop", "stop", "platform", "traffic signal",
    "traffic signals", "traffic light", "traffic lights", "signal",
    "signals", "junction", "intersection", "railway station",
    "station", "fuel", "petrol pump", "gas station", "apartments",
    "apartment", "shop", "restaurant", "unknown", "unnamed",
}
_DIRECTIONAL_BUS_SUFFIX = re.compile(
    r"\s*(?:\(\s*(?:towards?|direction\s+to|bound\s+for|opposite|upbound|downbound)\b[^)]*\)"
    r"|\[\s*(?:towards?|direction\s+to|bound\s+for|opposite|upbound|downbound)\b[^\]]*\]"
    r"|(?:\s+[-–—,]\s*|\s+)(?:towards?|direction\s+to|bound\s+for)\s+.+)\s*$",
    re.IGNORECASE,
)


def _landmark_category(item: dict[str, Any]) -> str:
    category = re.sub(r"[\s-]+", "_", str(item.get("category") or "").casefold().strip())
    return _CATEGORY_ALIASES.get(category, category)


def category_corridor_meters(item: dict[str, Any], retrieval_corridor: float) -> float:
    category = _landmark_category(item)
    # Preserve legacy unclassified candidates with the global corridor.
    limit = CATEGORY_CORRIDOR_METERS.get(category, DEFAULT_CATEGORY_CORRIDOR_METERS) if category else retrieval_corridor
    return min(retrieval_corridor, limit)


@dataclass(frozen=True)
class RouteEligibility:
    distance: float
    along: float
    raw_fraction: float | None
    corridor: float
    reason: str | None
    junction_exception: bool = False


def evaluate_route_eligibility(
    item: dict[str, Any],
    projections: list[tuple[float, float, float | None]],
    *,
    corridor_meters: float,
    turn_tolerance_meters: float,
    route_scale: float = 1.0,
    maneuver_associated: bool = False,
) -> RouteEligibility:
    """Check actual travelled geometry before deduplication and ranking."""
    limit = category_corridor_meters(item, corridor_meters)
    category = _landmark_category(item)
    distance, along, raw = min(projections, key=lambda p: (p[0], p[1]))
    if distance > limit:
        return RouteEligibility(distance, along, raw, limit, "outside_category_corridor")
    if category not in STRICT_SEGMENT_CATEGORIES:
        return RouteEligibility(distance, along, raw, limit, None)
    # Near-equal projections on different passages of a looping route are
    # ambiguous, unlike neighboring segments meeting at the same vertex.
    def ambiguous(reference_distance: float, reference_along: float) -> bool:
        return any(
            other_raw is not None
            and other_distance <= min(limit, max(10.0, reference_distance + PROJECTION_DISTANCE_SLACK_METERS))
            and abs(other_along - reference_along) * route_scale > 2 * turn_tolerance_meters
            for other_distance, other_along, other_raw in projections
        )
    # Try all nearby nondegenerate segments, but never attach a landmark to
    # a substantially worse or distant passage just to make the fraction fit.
    valid = [
        p for p in projections
        if p[2] is not None and 0.0 <= p[2] <= 1.0
        and p[0] <= min(limit, distance + PROJECTION_DISTANCE_SLACK_METERS)
        and abs(p[1] - along) * route_scale <= 2 * turn_tolerance_meters
    ]
    if valid:
        selected_distance, selected_along, selected_raw = min(valid, key=lambda p: (p[0], p[1]))
        if ambiguous(selected_distance, selected_along):
            return RouteEligibility(selected_distance, selected_along, selected_raw, limit, "ambiguous_route_projection")
        return RouteEligibility(selected_distance, selected_along, selected_raw, limit, None)
    if ambiguous(distance, along):
        return RouteEligibility(distance, along, raw, limit, "ambiguous_route_projection")
    if category == "traffic_signals" and maneuver_associated:
        return RouteEligibility(distance, along, raw, limit, None, junction_exception=True)
    return RouteEligibility(distance, along, raw, limit, "outside_travelled_segment")


def _identity_names(item: dict[str, Any], category: str) -> set[str]:
    names = set()
    for raw in [item.get("name"), *(item.get("aliases") or [])]:
        if not isinstance(raw, str):
            continue
        name = unicodedata.normalize("NFKC", raw).casefold().strip()
        if category == "bus_stop":
            name = _DIRECTIONAL_BUS_SUFFIX.sub("", name).strip()
        # Keep Unicode letters and combining marks (Kannada/Hindi names);
        # punctuation is just a separator. Never transliterate or fuzzy-match.
        name = " ".join("".join(
            char if unicodedata.category(char)[0] in {"L", "M", "N"} else " "
            for char in name
        ).split())
        if category == "bus_stop":
            name = re.sub(r"\s+(?:bus stop|busstop)$", "", name).strip()
        if name and name not in _GENERIC_NAMES and not name.isdecimal():
            names.add(name)
    return names


def signal_junction_id(
    item: dict[str, Any],
    anchors: list[tuple[int, Coordinates, float]],
    route_scale: float,
) -> int | None:
    """Associate eligible signal nodes with a unique nearby route junction.

    Broader grouping radius is separate from the narrow maneuver-cue bonus.
    Never infer that a signal is on the travelled road from this grouping.
    """
    if _landmark_category(item) != "traffic_signals":
        return None
    from .routing import haversine
    coordinate = Coordinates(latitude=item["latitude"], longitude=item["longitude"])
    along = float(item["distanceAlongRoute"]) * route_scale
    matches = [
        index for index, location, step_along in anchors
        if abs(step_along - along) <= SIGNAL_JUNCTION_RADIUS_METERS
        and haversine(location, coordinate) <= SIGNAL_JUNCTION_RADIUS_METERS
    ]
    known = item.get("maneuverIndex")
    if len(matches) == 1 and (known is None or known == matches[0]):
        return matches[0]
    return None


def _same_physical_landmark(
    left: dict[str, Any], right: dict[str, Any],
    category: str, left_names: set[str], right_names: set[str],
    signal_junctions: dict[str, int] | None = None,
) -> bool:
    # The route might loop back past the same place. Do not merge separate
    # passages or objects far apart in geographic space.
    left_junction = (signal_junctions or {}).get(str(left["id"]))
    right_junction = (signal_junctions or {}).get(str(right["id"]))
    shared_junction = category == "traffic_signals" and left_junction is not None and left_junction == right_junction
    if category == "traffic_signals" and left_junction is not None and right_junction is not None and left_junction != right_junction:
        return False
    limit = SIGNAL_JUNCTION_PAIR_LIMIT_METERS if shared_junction else DEDUPLICATION_DISTANCE_METERS.get(category, DEFAULT_DEDUPLICATION_DISTANCE_METERS)
    along = abs(float(left["distanceAlongRoute"]) - float(right["distanceAlongRoute"]))
    if along > limit:
        return False
    try:
        a = Coordinates(latitude=float(left["latitude"]), longitude=float(left["longitude"]))
        b = Coordinates(latitude=float(right["latitude"]), longitude=float(right["longitude"]))
    except (KeyError, TypeError, ValueError):
        return False
    from .routing import haversine
    distance = haversine(a, b)
    if not math.isfinite(distance) or distance > limit:
        return False
    if category == "traffic_signals":
        left_turn, right_turn = left.get("maneuverIndex"), right.get("maneuverIndex")
        if left_turn is not None and right_turn is not None:
            # Two explicitly different maneuvers are evidence against merging.
            return left_turn == right_turn
        if shared_junction or left_names & right_names:
            return True
        # Without a junction ID, only merge very close generic/unnamed
        # signals. Distinct meaningful names are not evidence of one junction.
        return (
            (not left_names or not right_names)
            and along <= UNNAMED_SIGNAL_DISTANCE_METERS
            and distance <= UNNAMED_SIGNAL_DISTANCE_METERS
        )
    return bool(left_names & right_names)



@dataclass(frozen=True)
class LandmarkResult:
    landmarks: list[RouteLandmark]
    status: LandmarkStatus
    fetched_count: int = 0
    pages_fetched: int = 0


def landmark_relevance(value: Any) -> float:
    """Preserve valid stored scores (including zero); neutral fallback for legacy rows."""
    try:
        score = float(value)
    except (TypeError, ValueError):
        return 0.5
    return score if math.isfinite(score) and 0 <= score <= 1 else 0.5


def proximity_score(distance: float, radius: float) -> float:
    return max(0.0, 1.0 - max(0.0, distance) / max(radius, 1.0))


def select_nearby_references(
    landmarks: list[dict[str, Any]], radius_meters: float, limit: int = 3,
) -> list[dict[str, Any]]:
    """Prefer recognisable, nearby references within the existing radius."""
    eligible = [
        item for item in landmarks
        if str(item.get("name") or "").strip()
        and 0 <= float(item["distanceMeters"]) <= radius_meters
    ]
    def key(item):
        distance = float(item["distanceMeters"])
        score = (0.60 * landmark_relevance(item.get("relevance"))
                 + 0.40 * proximity_score(distance, radius_meters))
        return (-score, distance, str(item["id"]))

    # Do not spend multiple reference slots on identical names.
    selected = []
    names = set()
    for item in sorted(eligible, key=key):
        name = " ".join(str(item["name"]).casefold().split())
        if name not in names:
            names.add(name)
            selected.append(item)
        if len(selected) >= limit:
            break
    return selected


def cluster_route_landmarks(
    landmarks: list[dict[str, Any]], cluster_meters: float, *,
    corridor_meters: float = 100.0, turn_tolerance_meters: float = 20.0,
    maneuver_distances: dict[str, float] | None = None,
    signal_junctions: dict[str, int] | None = None,
    personal_bonuses: dict[str, float] | None = None,
    diagnostics: list[dict[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    """Consolidate physical duplicates and rank one checkpoint per bounded cluster.

    Clusters are anchored at their first landmark, so a chain of close points
    cannot accidentally grow into one enormous cluster. Rank by prominence
    (65%), route proximity (20%), and valid maneuver proximity (15%).
    Named major sites can receive a bounded recognizability bonus.
    Maneuver association is a bonus, not an absolute priority. Apply a soft
    15% compounding penalty for consecutive provisional winners of one
    category, except valid maneuver landmarks.
    Enforce a 50 m minimum along-route gap between winning checkpoints,
    keeping higher-ranked winners first and returning them in route order.
    """
    if not landmarks:
        return []
    phase_started = perf_counter()
    ordered = sorted(
        landmarks,
        key=lambda item: (float(item["distanceAlongRoute"]), str(item["id"])),
    )
    def score_components(item: dict[str, Any]) -> dict[str, float]:
        distance = float(item.get("distanceFromRoute") or 0)
        relevance = landmark_relevance(item.get("relevance"))
        turn_distance = (maneuver_distances or {}).get(str(item["id"]))
        turn_proximity = (
            proximity_score(turn_distance, turn_tolerance_meters)
            if item.get("maneuverIndex") is not None and turn_distance is not None else 0.0
        )
        return {
            "relevance": 0.65 * relevance,
            "routeProximity": 0.20 * proximity_score(distance, category_corridor_meters(item, corridor_meters)),
            "maneuverProximity": 0.15 * turn_proximity,
        }

    components_by_id = {str(item["id"]): score_components(item) for item in ordered}
    base_scores = {item_id: sum(parts.values()) for item_id, parts in components_by_id.items()}
    # Keep the weighted components intact; expose the small additive bonus
    # separately. Do not invent prominence for anonymous or low-rated sites.
    bonuses = {
        str(item["id"]): FIXED_LANDMARK_BONUS
        if _landmark_category(item) in FIXED_LANDMARK_CATEGORIES
        and landmark_relevance(item.get("relevance")) >= FIXED_LANDMARK_MIN_RELEVANCE
        and _identity_names(item, _landmark_category(item)) else 0.0
        for item in ordered
    }
    personal_adjustments = {
        str(item["id"]): max(-0.15, min(0.20, float((personal_bonuses or {}).get(str(item["id"]), 0.0))))
        for item in ordered
    }
    ranking_scores = {
        item_id: max(0.0, min(1.0, score + bonuses[item_id] + personal_adjustments[item_id]))
        for item_id, score in base_scores.items()
    }

    def checkpoint_key(item: dict[str, Any], factor: float = 1.0) -> tuple[object, ...]:
        return (
            -ranking_scores[str(item["id"])] * factor,
            float(item.get("distanceFromRoute") or 0),
            -landmark_relevance(item.get("relevance")),
            str(item["id"]),
        )

    perf_elapsed("landmarks.base_scoring", perf_counter() - phase_started, candidate_count=len(ordered))
    phase_started = perf_counter()
    # Group physical duplicates before forming spatial clusters. Process the
    # strongest representative first, requiring every member to match the
    # new candidate so a chain of stops cannot swallow an entire road.
    categories = {str(item["id"]): _landmark_category(item) for item in ordered}
    identities = {str(item["id"]): _identity_names(item, categories[str(item["id"])]) for item in ordered}
    groups: dict[str, list[list[dict[str, Any]]]] = {}
    representative_by_id: dict[str, str] = {}
    representatives: list[dict[str, Any]] = []
    for item in sorted(ordered, key=checkpoint_key):
        item_id = str(item["id"])
        category = categories[item_id]
        matching_group = None
        if category:
            for group in groups.get(category, []):
                if all(_same_physical_landmark(
                    item, member, category, identities[item_id], identities[str(member["id"])], signal_junctions
                ) for member in group):
                    matching_group = group
                    break
        if matching_group is None:
            representatives.append(item)
            representative_by_id[item_id] = item_id
            if category:
                groups.setdefault(category, []).append([item])
        else:
            representative_by_id[item_id] = str(matching_group[0]["id"])
            matching_group.append(item)

    perf_elapsed("landmarks.semantic_deduplication", perf_counter() - phase_started, candidate_count=len(ordered), representative_count=len(representatives))
    phase_started = perf_counter()
    clusters: list[list[dict[str, Any]]] = []
    for item in sorted(representatives, key=lambda row: (float(row["distanceAlongRoute"]), str(row["id"]))):
        distance = float(item["distanceAlongRoute"])
        if not clusters or distance - float(clusters[-1][0]["distanceAlongRoute"]) >= cluster_meters:
            clusters.append([item])
        else:
            clusters[-1].append(item)

    perf_elapsed("landmarks.clustering", perf_counter() - phase_started, cluster_count=len(clusters))
    phase_started = perf_counter()
    records: dict[str, dict[str, Any]] = {}
    if diagnostics is not None:
        for item in ordered:
            item_id = str(item["id"])
            representative = representative_by_id[item_id]
            duplicate = representative != item_id
            records[item_id] = {
                **item,
                "clusterId": None,
                "dedupRepresentativeId": representative,
                "normalizedCategory": categories[item_id],
                "normalizedNames": sorted(identities[item_id]),
                "maneuverDistanceMeters": (maneuver_distances or {}).get(item_id),
                "weightedComponents": components_by_id[item_id],
                "baseRankingScore": base_scores[item_id],
                "fixedLandmarkBonus": bonuses[item_id],
                "personalPreferenceBonus": personal_adjustments[item_id],
                "rankingScore": ranking_scores[item_id],
                "signalJunctionId": (signal_junctions or {}).get(item_id),
                "clusterWinnerId": None,
                "categoryRepetitionCount": 0,
                "diversityFactor": 1.0,
                "adjustedRankingScore": ranking_scores[item_id],
                "selected": False,
                "reason": "semantic_duplicate" if duplicate else "lower_cluster_rank",
                "beatenById": representative if duplicate else None,
            }

    perf_elapsed("landmarks.diagnostic_records", perf_counter() - phase_started, enabled=diagnostics is not None)
    phase_started = perf_counter()
    # Rank each cluster using the preceding provisional cluster winners.
    # Missing categories are not penalized; valid turn cues are exempt.
    selected = []
    factors: dict[str, float] = {}
    previous_category = ""
    consecutive_count = 0
    for cluster_id, cluster in enumerate(clusters, 1):
        counts = {}
        for item in cluster:
            item_id = str(item["id"])
            category = categories[item_id]
            repeated = consecutive_count if category and category == previous_category else 0
            turn_distance = (maneuver_distances or {}).get(item_id)
            has_turn = (item.get("maneuverIndex") is not None and turn_distance is not None
                        and 0 <= turn_distance <= turn_tolerance_meters)
            counts[item_id] = repeated
            factors[item_id] = 1.0 if has_turn else (1.0 - CATEGORY_REPETITION_PENALTY) ** repeated
        winner = min(cluster, key=lambda item: checkpoint_key(item, factors[str(item["id"])]))
        winner_id = str(winner["id"])
        selected.append(winner)
        if diagnostics is not None:
            for item in cluster:
                item_id = str(item["id"])
                records[item_id].update(
                    clusterId=cluster_id,
                    categoryRepetitionCount=counts[item_id],
                    diversityFactor=factors[item_id],
                    adjustedRankingScore=ranking_scores[item_id] * factors[item_id],
                    clusterWinnerId=winner_id,
                    selected=item is winner,
                    reason="selected" if item is winner else "lower_cluster_rank",
                    beatenById=None if item is winner else winner_id,
                )
        category = categories[winner_id]
        consecutive_count = consecutive_count + 1 if category and category == previous_category else (1 if category else 0)
        previous_category = category

    perf_elapsed("landmarks.cluster_ranking", perf_counter() - phase_started, winner_count=len(selected))
    phase_started = perf_counter()
    # Accept the strongest cluster winners first. Compare against every
    # retained winner so a rejected intermediate checkpoint cannot suppress
    # another candidate. The gap is measured along the route, not as a radius.
    spaced: list[dict[str, Any]] = []
    for landmark in sorted(selected, key=lambda item: checkpoint_key(item, factors[str(item["id"])])):
        distance = float(landmark["distanceAlongRoute"])
        blocker = next((
            winner for winner in spaced
            if abs(distance - float(winner["distanceAlongRoute"]))
            < MINIMUM_CHECKPOINT_SPACING_METERS
        ), None)
        if blocker is not None:
            if diagnostics is not None:
                records[str(landmark["id"])].update(
                    selected=False, reason="minimum_spacing",
                    beatenById=str(blocker["id"]),
                )
            continue
        spaced.append(landmark)
    perf_elapsed("landmarks.minimum_spacing", perf_counter() - phase_started, selected_count=len(spaced))
    if diagnostics is not None:
        diagnostics.extend(records[str(item["id"])] for item in ordered)
    return sorted(spaced, key=lambda item: (float(item["distanceAlongRoute"]), str(item["id"])))


def _project_onto_route(
    point: Coordinates,
    geometry: list[Coordinates],
    cumulative_distances: list[float],
) -> float:
    from .routing import distance_to_segment_meters

    if len(geometry) < 2:
        return 0.0
    best_distance = float("inf")
    best_along = 0.0
    for index, (start, end) in enumerate(zip(geometry, geometry[1:])):
        distance, fraction = distance_to_segment_meters(point, start, end)
        if distance < best_distance:
            segment_length = cumulative_distances[index + 1] - cumulative_distances[index]
            best_distance = distance
            best_along = cumulative_distances[index] + segment_length * fraction
    return best_along


def _fetch_page(
    client: Any,
    route_geojson: dict[str, Any],
    corridor_meters: float,
    start: int,
    end: int,
) -> list[dict[str, Any]]:
    response = (
        client.rpc(
            "get_route_landmarks",
            {
                "route_geojson": route_geojson,
                "corridor_meters": corridor_meters,
            },
        )
        .range(start, end)
        .execute()
    )
    error = getattr(response, "error", None)
    if error:
        raise RuntimeError(str(error))
    return list(response.data or [])


async def fetch_route_landmarks(
    *,
    client: Any | None,
    route_geojson: dict[str, Any],
    geometry: list[Coordinates],
    cumulative_distances: list[float],
    corridor_meters: float,
    max_landmarks: int,
    page_size: int,
) -> LandmarkResult:
    if client is None:
        return LandmarkResult([], "unavailable")

    rows: list[dict[str, Any]] = []
    pages_fetched = 0
    try:
        with perf_span("landmarks.supabase_retrieval"):
            while len(rows) <= max_landmarks:
                start = len(rows)
                count = min(page_size, max_landmarks + 1 - start)
                page = await asyncio.to_thread(
                    _fetch_page,
                    client,
                    route_geojson,
                    corridor_meters,
                    start,
                    start + count - 1,
                )
                pages_fetched += 1
                rows.extend(page)
                if len(page) < count:
                    break
    except Exception as exc:
        api_error("route", "landmark_rpc_failed", reason=type(exc).__name__)
        if supabase_auth_error(exc):
            raise ApiError(502, SUPABASE_AUTH_MESSAGE) from exc
        return LandmarkResult([], "unavailable", len(rows), pages_fetched)

    phase_started = perf_counter()
    truncated = len(rows) > max_landmarks
    unique: dict[tuple[str, str], RouteLandmark] = {}
    for row in rows[:max_landmarks]:
        osm_type = str(row["osm_type"])
        osm_id = str(row["osm_id"])
        key = (osm_type, osm_id)
        if key in unique:
            continue
        latitude = float(row["latitude"])
        longitude = float(row["longitude"])
        distance_along = _project_onto_route(
            Coordinates(latitude=latitude, longitude=longitude),
            geometry,
            cumulative_distances,
        )
        unique[key] = RouteLandmark(
            id=f"{osm_type}:{osm_id}",
            osmId=osm_id,
            osmType=osm_type,
            name=str(row["name"]),
            aliases=list(row.get("aliases") or []),
            category=row.get("category"),
            latitude=latitude,
            longitude=longitude,
            source="openstreetmap",
            distanceFromRoute=float(row.get("distance_from_route") or 0.0),
            distanceAlongRoute=distance_along,
            routeProgress=float(row.get("route_progress") or 0.0),
            side="near route",
            relevance=landmark_relevance(row.get("landmark_relevance")),
        )
    landmarks = sorted(unique.values(), key=lambda item: item.distance_along_route)
    perf_elapsed("landmarks.initial_projection_and_mapping", perf_counter() - phase_started, candidate_count=len(landmarks), fetched_count=len(rows), pages=pages_fetched, segment_count=max(0, len(geometry) - 1))
    return LandmarkResult(
        landmarks,
        "truncated" if truncated else "available",
        len(rows),
        pages_fetched,
    )
