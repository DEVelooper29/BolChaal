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


class RouteStep(ApiModel):
    index: int | None = None
    exit: int | None = None
    modifier: str | None = None
    location: Coordinates | None = None
    distance_along_route: float | None = Field(default=None, alias="distanceAlongRoute")

    instruction: str
    distance: float
    duration: float
    name: str | None = None
    type: str | None = None


class RouteLandmark(ApiModel):
    name: str
    category: str | None = None
    distance_along_route: float = Field(alias="distanceAlongRoute")
    side: str


class RouteRequest(ApiModel):
    start: Coordinates
    destination: Coordinates


class UnderstandRequest(ApiModel):
    text: str = Field(min_length=1)
    previous_destination: str | None = Field(default=None, alias="previousDestination")


class NarrateRequest(ApiModel):
    language: Literal["Kannada", "Hindi", "English"] = "Kannada"
    destination: str | None = None
    distance_meters: float | None = Field(default=None, alias="distanceMeters")
    duration_seconds: float | None = Field(default=None, alias="durationSeconds")
    steps: list[RouteStep] = Field(default_factory=list)
    landmarks: list[RouteLandmark] = Field(default_factory=list)

    landmark_reference: str | None = Field(default=None, alias="landmarkReference")

    @field_validator("language", mode="before")
    @classmethod
    def default_unsupported_language(cls, value: object) -> object:
        if value not in {"Kannada", "Hindi", "English"}:
            return "Kannada"
        return value


class RouteResult(ApiModel):
    distance_meters: float = Field(alias="distanceMeters")
    duration_seconds: float = Field(alias="durationSeconds")
    geometry: list[Coordinates]
    steps: list[RouteStep]
    landmarks: list[RouteLandmark]
    attribution: str
