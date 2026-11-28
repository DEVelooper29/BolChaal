import math

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.main import create_app
from app.models import Coordinates, NarrateRequest, RouteRequest, UnderstandRequest


def validation_client() -> TestClient:
    application = create_app()

    @application.post("/_test/understand")
    async def validate_understand(body: UnderstandRequest) -> dict[str, str]:
        return {"text": body.text}

    return TestClient(application)


def test_malformed_json_returns_error_shape() -> None:
    response = validation_client().post(
        "/_test/understand",
        content="{not-json",
        headers={"Content-Type": "application/json"},
    )

    assert 400 <= response.status_code < 500
    assert set(response.json()) == {"error"}
    assert isinstance(response.json()["error"], str)


def test_missing_required_field_returns_error_shape() -> None:
    response = validation_client().post("/_test/understand", json={})

    assert 400 <= response.status_code < 500
    assert set(response.json()) == {"error"}
    assert "text" in response.json()["error"].lower()


def test_models_serialize_camel_case() -> None:
    request = NarrateRequest(
        language="English",
        destination="Market",
        distanceMeters=1200,
        durationSeconds=300,
        steps=[],
        landmarks=[],
        landmarkReference="near the temple",
    )

    payload = request.model_dump(by_alias=True)

    assert payload["distanceMeters"] == 1200
    assert payload["durationSeconds"] == 300
    assert payload["landmarkReference"] == "near the temple"
    assert "distance_meters" not in payload


@pytest.mark.parametrize("value", [math.nan, math.inf, -math.inf])
def test_non_finite_coordinates_are_rejected(value: float) -> None:
    with pytest.raises(ValidationError):
        RouteRequest(
            start=Coordinates(latitude=value, longitude=77.6),
            destination=Coordinates(latitude=12.9, longitude=77.7),
        )
