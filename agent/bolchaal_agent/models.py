from typing import Literal
from uuid import UUID

from pydantic import AliasChoices, BaseModel, ConfigDict, Field, field_validator

from .languages import is_known_language


class Coordinates(BaseModel):
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)


class Turn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    timezone: str | None = Field(default=None, max_length=80)
    sessionId: UUID
    turnId: UUID
    language: str = Field(default="English", min_length=2, max_length=40)
    autoDetectLanguage: bool = False
    coordinates: Coordinates | None = None
    text: str = Field(default="", max_length=1000)
    event: Literal["text", "choice", "location", "confirm", "retry", "restore",
                   "navigation_start", "navigation_update", "navigation_stop", "navigation_complete", "travel_mode_change"] = "text"
    travelMode: Literal["car", "walking", "cycling"] | None = None
    accuracy: float | None = Field(default=None, ge=0)
    speed: float | None = Field(default=None, ge=0)
    updateIntervalSeconds: float | None = Field(default=None, gt=0, le=120)
    candidateId: str | None = None
    choiceSetId: str | None = None
    accepted: bool | None = None
    personalPreferences: dict[str, float] = Field(default_factory=dict)

    @field_validator("personalPreferences")
    @classmethod
    def validate_personal_preferences(cls, value: dict[str, float]) -> dict[str, float]:
        if len(value) > 5000 or any(not (-0.15 <= score <= 0.20) for score in value.values()):
            raise ValueError("Invalid personal landmark preferences.")
        return value

    @field_validator("language")
    @classmethod
    def validate_language(cls, value: str) -> str:
        if not is_known_language(value):
            raise ValueError("Unsupported conversation language.")
        return value


class Place(Coordinates):
    id: str
    name: str
    source: Literal["bolchaal", "openstreetmap"]
    address: str | None = None
    locality: str | None = None
    category: str | None = None
    distanceMeters: float | None = None
    matchScore: float | None = Field(default=None, ge=0, le=1)
    matchType: str | None = None
    displayName: str | None = None


class Landmark(BaseModel):
    id: str
    name: str
    displayName: str | None = None
    relevance: float
    distanceMeters: float


class Step(BaseModel):
    model_config = ConfigDict(extra="allow")
    index: int
    instruction: str
    type: str | None = None
    modifier: str | None = None
    maneuverLocation: Coordinates = Field(validation_alias=AliasChoices("maneuverLocation", "location"))
    distanceAlongRoute: float
    distance: float
    duration: float
    name: str | None = None
    displayName: str | None = None
    exit: int | None = None


class RouteLandmark(BaseModel):
    model_config = ConfigDict(extra="allow")
    id: str
    name: str
    distanceAlongRoute: float
    distanceFromRoute: float
    relevance: float
    maneuverIndex: int | None = None
    displayName: str | None = None


class Route(BaseModel):
    model_config = ConfigDict(extra="allow")
    geometry: list[Coordinates]
    distanceMeters: float
    durationSeconds: float
    steps: list[Step]
    attribution: str
    landmarks: list[RouteLandmark] = Field(default_factory=list)


class Enrichment(BaseModel):
    landmarks: list[RouteLandmark]
    landmarkStatus: Literal["available", "unavailable", "truncated"]


class NavigationProgress(BaseModel):
    model_config = ConfigDict(extra="allow")
    distanceAlongRoute: float
    remainingDistance: float
    distanceFromRoute: float
    passedIds: list[str]
    newlyPassed: list[dict] = Field(default_factory=list)
    nextLandmark: dict | None = None
    distanceToNextLandmark: float | None = None
    nextManeuver: dict | None = None
    distanceToNextManeuver: float | None = None
    checkpointManeuver: dict | None = None
    directionsToNextLandmark: list[dict] = Field(default_factory=list)
    followingLandmark: dict | None = None
    directionsToFollowingLandmark: list[dict] = Field(default_factory=list)
    additionalEventIds: list[str] = Field(default_factory=list)
    followingNeedsEarlyCue: bool = False
    event: str
    eventId: str | None = None
    shouldSpeak: bool = False
    arrived: bool = False
    offRoute: bool = False


class Intent(BaseModel):
    memoryPlaceId: str = Field(default="", max_length=100)
    latestVisit: bool = False
    memoryQuery: str = Field(default="", max_length=500)
    afterTime: str | None = Field(default=None, max_length=40)
    beforeTime: str | None = Field(default=None, max_length=40)
    action: Literal["navigate", "select", "repeat", "distance", "clarify", "cancel", "chat", "help", "discover", "start_navigation", "stop_navigation", "recall_memory"]
    responseLanguage: str = Field(min_length=2, max_length=40)
    destination: str = Field(default="", max_length=250)
    locality: str = Field(default="", max_length=250)
    candidateId: str = ""
    reply: str = Field(default="", max_length=1000)

    @field_validator("responseLanguage")
    @classmethod
    def validate_response_language(cls, value: str) -> str:
        if not is_known_language(value):
            raise ValueError("Unsupported response language.")
        return value

    @field_validator("destination", "locality", "candidateId", "reply", "memoryPlaceId", "memoryQuery", mode="before")
    @classmethod
    def normalize_empty_slot(cls, value):
        return "" if value is None else value
