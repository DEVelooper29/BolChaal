from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


class ApiModel(BaseModel):
    model_config = ConfigDict(populate_by_name=True)


class Coordinates(ApiModel):
    latitude: float = Field(allow_inf_nan=False, ge=-90, le=90)
    longitude: float = Field(allow_inf_nan=False, ge=-180, le=180)


class Destination(Coordinates):
    id: str
    name: str
    source: Literal["bolchaal", "openstreetmap"]
    category: str | None = None
    address: str | None = None
    locality: str | None = None


class RouteStep(ApiModel):
    index: int
    instruction: str
    distance: float
    duration: float
    name: str | None = None
    type: str | None = None
    modifier: str | None = None
    maneuver_location: Coordinates = Field(alias="maneuverLocation")
    bearing_before: int | None = Field(default=None, alias="bearingBefore")
    bearing_after: int | None = Field(default=None, alias="bearingAfter")
    distance_along_route: float = Field(alias="distanceAlongRoute")
    duration_along_route: float = Field(alias="durationAlongRoute")
    exit: int | None = None


class RouteLandmark(ApiModel):
    id: str
    osm_id: str = Field(alias="osmId")
    osm_type: Literal["node", "way", "relation"] = Field(alias="osmType")
    name: str
    aliases: list[str] = Field(default_factory=list)
    category: str | None = None
    latitude: float
    longitude: float
    source: str = "openstreetmap"
    distance_from_route: float = Field(alias="distanceFromRoute")
    distance_along_route: float = Field(alias="distanceAlongRoute")
    route_progress: float = Field(alias="routeProgress")
    side: Literal["left", "right", "near route"] = "near route"
    relevance: float = Field(default=0.5, ge=0, le=1)


class NarrationStep(ApiModel):
    instruction: str
    distance: float
    duration: float
    name: str | None = None
    type: str | None = None


class NarrationLandmark(ApiModel):
    name: str
    category: str | None = None
    distance_along_route: float = Field(alias="distanceAlongRoute")
    side: str


TravelMode = Literal["car", "walking", "cycling"]


class RouteRequest(ApiModel):
    start: Coordinates
    destination: Coordinates
    travel_mode: TravelMode = Field(default="car", alias="travelMode")


class UnderstandRequest(ApiModel):
    text: str = Field(min_length=1)
    previous_destination: str | None = Field(default=None, alias="previousDestination")


class NarrateRequest(ApiModel):
    language: Literal["Kannada", "Hindi", "English", "Gujarati"] = "Kannada"
    destination: str | None = None
    distance_meters: float | None = Field(default=None, alias="distanceMeters")
    duration_seconds: float | None = Field(default=None, alias="durationSeconds")
    landmark_reference: str | None = Field(default=None, alias="landmarkReference")
    steps: list[NarrationStep] = Field(default_factory=list)
    landmarks: list[NarrationLandmark] = Field(default_factory=list)

    @field_validator("language", mode="before")
    @classmethod
    def default_unsupported_language(cls, value: object) -> object:
        if value not in {"Kannada", "Hindi", "English", "Gujarati"}:
            return "Kannada"
        return value


class RouteResult(ApiModel):
    travel_mode: TravelMode = Field(default="car", alias="travelMode")
    route_id: str = Field(alias="routeId")
    distance_meters: float = Field(alias="distanceMeters")
    duration_seconds: float = Field(alias="durationSeconds")
    geometry: list[Coordinates]
    cumulative_distances: list[float] = Field(alias="cumulativeDistances")
    geometry_length_meters: float = Field(alias="geometryLengthMeters")
    snapped_start: Coordinates = Field(alias="snappedStart")
    snapped_destination: Coordinates = Field(alias="snappedDestination")
    steps: list[RouteStep]
    landmarks: list[RouteLandmark]
    landmark_status: Literal["available", "unavailable", "truncated"] = Field(
        alias="landmarkStatus"
    )
    landmark_diagnostics: "LandmarkDiagnostics | None" = Field(
        default=None, alias="landmarkDiagnostics"
    )
    attribution: str


class LandmarkDiagnostics(ApiModel):
    supabase_fetched: int = Field(alias="supabaseFetched")
    backend_returned: int = Field(alias="backendReturned")
    pages_fetched: int = Field(alias="pagesFetched")
    progress_segments: list[int] = Field(alias="progressSegments")
