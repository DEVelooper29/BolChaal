from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator


class Coordinates(BaseModel):
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)


class Turn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    sessionId: UUID
    turnId: UUID
    language: Literal["English", "Hindi", "Kannada"] = "English"
    coordinates: Coordinates | None = None
    text: str = Field(default="", max_length=1000)
    event: Literal["text", "choice", "location", "confirm", "retry", "restore"] = "text"
    candidateId: str | None = None
    choiceSetId: str | None = None
    accepted: bool | None = None


class Place(Coordinates):
    id: str
    name: str
    source: Literal["bolchaal", "openstreetmap"]
    address: str | None = None
    locality: str | None = None
    category: str | None = None
    distanceMeters: float | None = None
    matchScore: float | None = Field(default=None, ge=0, le=1)


class Landmark(BaseModel):
    id: str
    name: str
    relevance: float
    distanceMeters: float


class Step(BaseModel):
    index: int
    instruction: str
    type: str
    modifier: str | None = None
    location: Coordinates
    distanceAlongRoute: float
    distance: float
    duration: float
    name: str | None = None
    exit: int | None = None


class RouteLandmark(BaseModel):
    id: str
    name: str
    distanceAlongRoute: float
    distanceFromRoute: float
    relevance: float
    maneuverIndex: int | None = None


class Route(BaseModel):
    geometry: list[Coordinates]
    distanceMeters: float
    durationSeconds: float
    steps: list[Step]
    attribution: str
    landmarks: list[RouteLandmark] = Field(default_factory=list)


class Intent(BaseModel):
    action: Literal["navigate", "select", "repeat", "distance", "clarify", "cancel", "chat", "help", "discover"]
    destination: str = Field(default="", max_length=250)
    locality: str = Field(default="", max_length=250)
    candidateId: str = ""
    reply: str = Field(default="", max_length=1000)

    @field_validator("destination", "locality", "candidateId", "reply", mode="before")
    @classmethod
    def normalize_empty_slot(cls, value):
        return "" if value is None else value
