from typing import Any

from ..models import Coordinates
from .routing import cumulative_geometry_distances, haversine, route_projections


GPS_UPDATE_INTERVAL_SECONDS = 10.0
MIN_TWO_CUE_TRAVEL_SECONDS = 16.0
MIN_TWO_CUE_UPDATE_WINDOWS = 1.5
OFF_ROUTE_BASE_METERS = {"car": 35.0, "cycling": 25.0, "walking": 20.0}
MAX_REROUTE_ACCURACY_METERS = 40.0


def evaluate_navigation_progress(
    *, geometry: list[Coordinates], route_distance: float, current: Coordinates,
    destination: Coordinates, steps: list[dict[str, Any]], landmarks: list[dict[str, Any]],
    previous_distance: float = 0, passed_ids: set[str] | None = None,
    announced_ids: set[str] | None = None, accuracy: float | None = None,
    speed: float | None = None, update_interval_seconds: float | None = None,
    travel_mode: str | None = None,
) -> dict[str, Any]:
    passed_ids = set(passed_ids or ())
    announced_ids = set(announced_ids or ())
    cumulative = cumulative_geometry_distances(geometry)
    geometry_length = cumulative[-1] if cumulative else 0
    scale = route_distance / geometry_length if geometry_length else 1
    projections = list(route_projections(geometry, current, cumulative)) if len(geometry) > 1 else []
    distance_from_route, projected = min(projections) if projections else (haversine(current, destination), 0)
    # A bad fix must not advance old-route landmarks or manufacture arrival.
    reliable = accuracy is not None and accuracy <= MAX_REROUTE_ACCURACY_METERS
    threshold = max(OFF_ROUTE_BASE_METERS.get(travel_mode, 50.0), 1.5 * (accuracy or 0))
    off_route = reliable and distance_from_route > threshold
    # Preserve existing clients without accuracy for ordinary progress, but
    # do not use an unknown-accuracy fix to confirm deviation.
    frozen = off_route or (accuracy is not None and not reliable)
    distance_along = previous_distance if frozen else max(previous_distance, projected * scale)
    distance_along = min(route_distance, distance_along)
    remaining = max(0.0, route_distance - distance_along)

    ordered_landmarks = sorted(landmarks, key=lambda item: float(item.get("distanceAlongRoute") or 0))
    newly_passed = [
        item for item in ordered_landmarks
        if not frozen and item.get("id") not in passed_ids
        and float(item.get("distanceAlongRoute") or 0) <= distance_along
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
    checkpoint = next_landmark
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
    arrived = not frozen and remaining <= 25 and haversine(current, destination) <= max(35, accuracy or 0)

    event = "progress"
    event_id = ""
    # Derive the warning window from observed movement as well as the reported
    # device speed. This also follows accelerated simulation runs, where the
    # reported vehicle speed alone does not include the time multiplier.
    update_interval = max(0.25, update_interval_seconds or GPS_UPDATE_INTERVAL_SECONDS)
    progress_delta = max(0.0, distance_along - previous_distance)
    observed_speed = min(45.0, progress_delta / update_interval)
    effective_speed = max(0.5, speed if speed is not None else observed_speed or 4.0)
    distance_per_update = max(progress_delta, effective_speed * update_interval)
    previous_checkpoint_distance = (
        float(previous_landmark.get("distanceAlongRoute") or 0)
        if previous_landmark else 0.0
    )
    checkpoint_gap = (
        float(next_landmark.get("distanceAlongRoute") or 0) - previous_checkpoint_distance
        if next_landmark else None
    )
    # The approach cue belongs near the landmark, while still allowing for one
    # delayed location update and speech generation. The earlier "next" cue has
    # its own tighter lead window below instead of firing anywhere on the route.
    uncapped_landmark_warning = max(
        5.0,
        effective_speed * (5 + update_interval),
    )
    landmark_warning_distance = (
        min(uncapped_landmark_warning, max(35.0, checkpoint_gap * 0.45))
        if checkpoint_gap is not None else uncapped_landmark_warning
    )
    early_checkpoint_distance = (
        min(
            max(
                landmark_warning_distance + max(35.0, effective_speed * 5.0),
                effective_speed * 15.0,
                distance_per_update * 2.0,
            ),
            max(landmark_warning_distance, checkpoint_gap * 0.85),
        )
        if checkpoint_gap is not None else landmark_warning_distance
    )
    maneuver_warning_distance = max(
        25.0,
        effective_speed * 3.0 + (accuracy or 0),
        distance_per_update * 1.05,
    )
    landmark_due = bool(
        next_landmark and landmark_distance is not None
        and landmark_distance <= landmark_warning_distance
    )
    maneuver_due = bool(
        next_step and maneuver_distance is not None
        and maneuver_distance <= maneuver_warning_distance
    )

    def supports_two_cues(gap: float | None) -> bool:
        if gap is None or gap <= 0:
            return False
        return (
            gap / effective_speed >= MIN_TWO_CUE_TRAVEL_SECONDS
            and gap / max(distance_per_update, 1.0) >= MIN_TWO_CUE_UPDATE_WINDOWS
        )

    needs_early_checkpoint_cue = supports_two_cues(checkpoint_gap)
    following_gap = (
        float(following_landmark.get("distanceAlongRoute") or 0)
        - float(next_landmark.get("distanceAlongRoute") or 0)
        if next_landmark and following_landmark else None
    )
    following_needs_early_cue = supports_two_cues(following_gap)

    if arrived:
        event, event_id = "arrived", "arrived"
    elif off_route:
        event, event_id = "off_route", "off_route"
    elif frozen:
        event = "location_unreliable"
    # When both windows overlap, announce whichever physical event comes first.
    # A turn may only be folded into a landmark cue when they are effectively
    # the same event; a turn before the landmark must never be masked by it.
    elif landmark_due and maneuver_due and maneuver_distance + 5 < landmark_distance:
        event, event_id = "maneuver_approaching", f"maneuver:{next_step.get('index')}:approaching"
    elif landmark_due:
        event, event_id = "checkpoint_approaching", f"landmark:{next_landmark['id']}:approaching"
    elif maneuver_due:
        event, event_id = "maneuver_approaching", f"maneuver:{next_step.get('index')}:approaching"
    elif (
        next_landmark and needs_early_checkpoint_cue
        and landmark_distance is not None
        and landmark_distance > landmark_warning_distance + effective_speed * 7
        and (previous_landmark is not None or landmark_distance <= early_checkpoint_distance)
    ):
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
        "earlyCheckpointDistance": early_checkpoint_distance,
        "followingGapMeters": following_gap,
        "followingNeedsEarlyCue": following_needs_early_cue,
        "landmarkWarningDistance": landmark_warning_distance,
        "effectiveSpeed": effective_speed,
        "distancePerUpdate": distance_per_update,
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
        "offRouteThresholdMeters": threshold,
        "reliableLocation": reliable,
    }
