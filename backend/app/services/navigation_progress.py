from typing import Any

from ..models import Coordinates
from .routing import cumulative_geometry_distances, haversine, route_projections


def evaluate_navigation_progress(
    *, geometry: list[Coordinates], route_distance: float, current: Coordinates,
    destination: Coordinates, steps: list[dict[str, Any]], landmarks: list[dict[str, Any]],
    previous_distance: float = 0, passed_ids: set[str] | None = None,
    announced_ids: set[str] | None = None, accuracy: float | None = None,
) -> dict[str, Any]:
    passed_ids = set(passed_ids or ())
    announced_ids = set(announced_ids or ())
    cumulative = cumulative_geometry_distances(geometry)
    geometry_length = cumulative[-1] if cumulative else 0
    scale = route_distance / geometry_length if geometry_length else 1
    projections = list(route_projections(geometry, current, cumulative)) if len(geometry) > 1 else []
    distance_from_route, projected = min(projections) if projections else (haversine(current, destination), 0)
    distance_along = max(previous_distance, projected * scale)
    distance_along = min(route_distance, distance_along)
    remaining = max(0.0, route_distance - distance_along)

    ordered_landmarks = sorted(landmarks, key=lambda item: float(item.get("distanceAlongRoute") or 0))
    newly_passed = [
        item for item in ordered_landmarks
        if item.get("id") not in passed_ids
        and float(item.get("distanceAlongRoute") or 0) <= distance_along - 15
    ]
    passed_ids.update(str(item["id"]) for item in newly_passed)
    next_landmark = next((item for item in ordered_landmarks if item.get("id") not in passed_ids), None)
    next_step = next((
        item for item in steps
        if item.get("type") not in {"depart", "arrive"}
        and float(item.get("distanceAlongRoute") or 0) > distance_along + 3
    ), None)
    checkpoint = newly_passed[-1] if newly_passed else next_landmark
    checkpoint_maneuver_index = checkpoint.get("maneuverIndex") if checkpoint else None
    checkpoint_maneuver = next((
        item for item in steps
        if checkpoint_maneuver_index is not None
        and item.get("index") == checkpoint_maneuver_index
    ), None)
    landmark_distance = max(0.0, float(next_landmark.get("distanceAlongRoute") or 0) - distance_along) if next_landmark else None
    maneuver_distance = max(0.0, float(next_step.get("distanceAlongRoute") or 0) - distance_along) if next_step else None
    reliable = accuracy is None or accuracy <= 60
    arrived = reliable and remaining <= 25 and haversine(current, destination) <= max(35, accuracy or 0)
    off_route = reliable and distance_from_route > 50

    event = "progress"
    event_id = ""
    if arrived:
        event, event_id = "arrived", "arrived"
    elif off_route:
        event, event_id = "off_route", "off_route"
    elif newly_passed:
        event, event_id = "checkpoint_passed", f"landmark:{newly_passed[-1]['id']}:passed"
    elif next_landmark and landmark_distance is not None and landmark_distance <= 80:
        event, event_id = "checkpoint_approaching", f"landmark:{next_landmark['id']}:approaching"
    elif next_step and maneuver_distance is not None and maneuver_distance <= 40:
        event, event_id = "maneuver_approaching", f"maneuver:{next_step.get('index')}:approaching"

    should_speak = bool(event_id and event_id not in announced_ids)
    return {
        "distanceAlongRoute": distance_along,
        "remainingDistance": remaining,
        "distanceFromRoute": distance_from_route,
        "passedIds": sorted(passed_ids),
        "newlyPassed": newly_passed,
        "nextLandmark": next_landmark,
        "distanceToNextLandmark": landmark_distance,
        "nextManeuver": next_step,
        "distanceToNextManeuver": maneuver_distance,
        "checkpointManeuver": checkpoint_maneuver,
        "event": event,
        "eventId": event_id or None,
        "shouldSpeak": should_speak,
        "arrived": arrived,
        "offRoute": off_route,
    }
