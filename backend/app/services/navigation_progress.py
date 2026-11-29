from typing import Any

from ..models import Coordinates
from .routing import cumulative_geometry_distances, haversine, route_projections


EARLY_CHECKPOINT_GAP_METERS = 250.0
GPS_UPDATE_INTERVAL_SECONDS = 10.0


def evaluate_navigation_progress(
    *, geometry: list[Coordinates], route_distance: float, current: Coordinates,
    destination: Coordinates, steps: list[dict[str, Any]], landmarks: list[dict[str, Any]],
    previous_distance: float = 0, passed_ids: set[str] | None = None,
    announced_ids: set[str] | None = None, accuracy: float | None = None,
    speed: float | None = None,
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
    previous_landmark = next((
        item for item in reversed(ordered_landmarks)
        if next_landmark
        and float(item.get("distanceAlongRoute") or 0)
        < float(next_landmark.get("distanceAlongRoute") or 0)
    ), None)
    following_landmark = next((
        item for item in ordered_landmarks
        if next_landmark and item.get("id") not in passed_ids
        and item.get("id") != next_landmark.get("id")
        and float(item.get("distanceAlongRoute") or 0)
        > float(next_landmark.get("distanceAlongRoute") or 0)
    ), None)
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
    def directions_until(target, after_distance=distance_along):
        if not target:
            return []
        target_distance = float(target.get("distanceAlongRoute") or 0)
        return [
            item for item in steps
            if item.get("type") not in {"depart", "arrive"}
            and float(item.get("distanceAlongRoute") or 0) > after_distance + 3
            and float(item.get("distanceAlongRoute") or 0) <= target_distance + 5
        ]

    directions_to_next = directions_until(next_landmark)
    directions_to_following = directions_until(
        following_landmark,
        float(next_landmark.get("distanceAlongRoute") or 0) if next_landmark else distance_along,
    )
    reliable = accuracy is None or accuracy <= 60
    arrived = reliable and remaining <= 25 and haversine(current, destination) <= max(35, accuracy or 0)
    off_route = reliable and distance_from_route > 50

    event = "progress"
    event_id = ""
    # Allow for the 10-second location polling interval plus model generation
    # and speech playback. A two-second warning is already stale by the time it
    # reaches the driver at normal road speed.
    landmark_warning_distance = max(
        45.0, (speed or 0) * (GPS_UPDATE_INTERVAL_SECONDS + 3) + (accuracy or 0),
    )
    maneuver_warning_distance = max(
        25.0, (speed or 0) * (GPS_UPDATE_INTERVAL_SECONDS + 2) + (accuracy or 0),
    )
    landmark_due = bool(
        next_landmark and landmark_distance is not None
        and landmark_distance <= landmark_warning_distance
    )
    maneuver_due = bool(
        next_step and maneuver_distance is not None
        and maneuver_distance <= maneuver_warning_distance
    )
    previous_checkpoint_distance = (
        float(previous_landmark.get("distanceAlongRoute") or 0)
        if previous_landmark else None
    )
    checkpoint_gap = (
        float(next_landmark.get("distanceAlongRoute") or 0) - previous_checkpoint_distance
        if next_landmark and previous_checkpoint_distance is not None else None
    )
    needs_early_checkpoint_cue = checkpoint_gap is None or checkpoint_gap >= EARLY_CHECKPOINT_GAP_METERS

    if arrived:
        event, event_id = "arrived", "arrived"
    elif off_route:
        event, event_id = "off_route", "off_route"
    # When a checkpoint and its nearby turn are both due, speak about the
    # checkpoint first and include the turn in the same sentence. Otherwise a
    # turn event can mask the checkpoint until it has already been passed.
    elif landmark_due and (
        not maneuver_due or landmark_distance <= (maneuver_distance or 0) + 25
    ):
        event, event_id = "checkpoint_approaching", f"landmark:{next_landmark['id']}:approaching"
    elif maneuver_due:
        event, event_id = "maneuver_approaching", f"maneuver:{next_step.get('index')}:approaching"
    elif next_landmark and needs_early_checkpoint_cue:
        event, event_id = "checkpoint_next", f"landmark:{next_landmark['id']}:next"

    should_speak = bool(event_id and event_id not in announced_ids)
    additional_event_ids = []
    if event == "checkpoint_approaching" and checkpoint_maneuver:
        maneuver_id = f"maneuver:{checkpoint_maneuver.get('index')}:approaching"
        if maneuver_id not in announced_ids:
            additional_event_ids.append(maneuver_id)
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
        "checkpointGapMeters": checkpoint_gap,
        "needsEarlyCheckpointCue": needs_early_checkpoint_cue,
        "landmarkWarningDistance": landmark_warning_distance,
        "checkpointManeuver": checkpoint_maneuver,
        "directionsToNextLandmark": directions_to_next,
        "followingLandmark": following_landmark,
        "directionsToFollowingLandmark": directions_to_following,
        "additionalEventIds": additional_event_ids,
        "event": event,
        "eventId": event_id or None,
        "shouldSpeak": should_speak,
        "arrived": arrived,
        "offRoute": off_route,
    }
