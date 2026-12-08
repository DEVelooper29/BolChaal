import json
from uuid import uuid4

import httpx
import pytest
from app.main import create_app as backend_app
from postgrest import SyncPostgrestClient

from bolchaal_agent.language import Settings
from bolchaal_agent.main import create_app
from bolchaal_agent.tools import NavigationTools
from bolchaal_agent.models import Intent
from test_agent import Model, START


def fixture_backend():
    calls = {"routes": 0, "nearby": 0, "bodies": []}
    first = dict(osm_id="1", osm_type="node", name="Bus Stop East", latitude=12.9, longitude=77.601)
    second = dict(osm_id="2", osm_type="node", name="Bus Stop West", latitude=12.9, longitude=77.604)
    # Explicit prominence makes the intended cluster winner independent of
    # tiny projection rounding differences between equally relevant shops.
    refs = [
        dict(osm_id="10", osm_type="node", name="Market", category="shop", latitude=12.9, longitude=77.60105, landmark_relevance=0.56),
        dict(osm_id="11", osm_type="node", name="Library", category="library", latitude=12.9, longitude=77.603, landmark_relevance=0.50),
        *[dict(osm_id=str(i + 20), osm_type="node", name=f"Reference {i}", category="shop",
               latitude=12.9, longitude=77.6012 + i * 0.00013, landmark_relevance=0.28) for i in range(9)],
    ]

    def supabase(request):
        if request.url.path.endswith("/rpc/get_route_landmarks"):
            assert json.loads(request.content)["route_geojson"]["coordinates"][0] == [77.6, 12.9]
            calls["postgis"] = calls.get("postgis", 0) + 1
            results = refs
        else:
            assert request.url.path == "/landmarks"
            if ("osm_id" in request.url.params or "or" in request.url.params
                    or "aliases" in request.url.params or "category" in request.url.params):
                results = [first, second]
            else:
                assert len(request.url.params.get_list("latitude")) == 2
                results = refs
        offset = int(request.url.params.get("offset", "0"))
        limit = int(request.url.params.get("limit", str(len(results))))
        return httpx.Response(200, json=results[offset:offset + limit])

    def osrm(request):
        calls["routes"] += 1
        assert request.url.path.endswith("77.6,12.9;77.604,12.9")
        return httpx.Response(200, json={"code": "Ok", "routes": [{
            "distance": 434, "duration": 40,
            "geometry": {"coordinates": [[77.6, 12.9], [77.603, 12.9], [77.604, 12.9]]},
            "legs": [{"steps": [
                {"distance": 325, "duration": 29, "maneuver": {"type": "depart", "location": [77.6, 12.9]}},
                {"distance": 108.5, "duration": 10, "maneuver": {"type": "turn", "modifier": "right", "location": [77.603, 12.9]}},
                {"distance": 0.5, "duration": 1, "maneuver": {"type": "turn", "modifier": "left", "location": [77.603999, 12.9]}},
                {"distance": 0, "duration": 0, "maneuver": {"type": "arrive", "location": [77.604, 12.9]}},
            ]}],
        }]})

    app = backend_app()
    postgrest = SyncPostgrestClient("http://supabase.test")
    postgrest.session = httpx.Client(base_url="http://supabase.test", transport=httpx.MockTransport(supabase))
    app.state.landmark_supabase = postgrest
    app.state.http = httpx.AsyncClient(transport=httpx.MockTransport(osrm))

    async def record(request):
        if request.url.path == "/api/places/nearby-landmarks":
            calls["nearby"] += 1
        if request.url.path == "/api/routes/landmarks":
            calls["bodies"].append(json.loads(request.content))

    transport = httpx.ASGITransport(app=app)
    client = httpx.AsyncClient(transport=transport, base_url="http://backend", event_hooks={"request": [record]})
    return app, client, calls


@pytest.mark.asyncio
async def test_four_tools_and_geometry_end_to_end(tmp_path):
    backend, client, calls = fixture_backend()
    class IntegrationModel(Model):
        async def interpret(self, text, choices, previous_query, language, *, auto_detect_language=False, context=None):
            if text == "show nearby options":
                return Intent(responseLanguage=language, action="discover", destination=previous_query or "bus stop")
            return await super().interpret(
                text, choices, previous_query, language, auto_detect_language=auto_detect_language, context=context,
            )

    app = create_app(
        Settings(checkpoint_path=str(tmp_path / "state.db")),
        NavigationTools(client), IntegrationModel(),
    )
    async with client, backend.state.http, app.router.lifespan_context(app):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://agent") as agent:
            session = str(uuid4())

            async def send(**event):
                response = await agent.post("/agent/turn", json={
                    "sessionId": session, "turnId": str(uuid4()), **event,
                })
                response.raise_for_status()
                return response.json()

            clarification = await send(text="Bus stop", coordinates=START)
            assert clarification["choices"] == []
            choices = await send(text="show nearby options")
            assert [c["id"] for c in choices["choices"]] == ["node:1", "node:2"]
            assert len(choices["choices"][0]["nearby"]) == 3
            assert "Market" in choices["reply"]
            ready = await send(event="choice", choiceSetId=choices["choiceSetId"], candidateId="node:2")
            assert calls["nearby"] == calls["routes"] == calls["postgis"] == 1
            assert calls["bodies"][0]["geometry"] == ready["route"]["geometry"]
            assert [item["name"] for item in ready["route"]["landmarks"]] == [
                "Market", "Library",
            ]
            assert ready["route"]["steps"][2]["distance"] == 0.5
            assert "drawn the route" in ready["reply"].lower()
            assert "start navigation" in ready["reply"].lower()
            assert "metres" not in ready["reply"]


@pytest.mark.asyncio
async def test_landmark_near_two_segments_is_a_passing_cue():
    backend, client, _ = fixture_backend()
    async with client, backend.state.http:
        location = {"latitude": 12.9, "longitude": 77.603}
        response = await client.post("/api/routes/landmarks", json={
            "geometry": [START, location, {"latitude": 12.9, "longitude": 77.604}, START],
            "distanceMeters": 868, "durationSeconds": 120, "landmarks": [],
            "steps": [{
                "index": 0, "instruction": "Turn right", "type": "turn", "modifier": "right",
                "location": location, "distanceAlongRoute": 325, "duration": 10, "distance": 109,
            }],
            "attribution": "OSM",
        })
        response.raise_for_status()
        library = next(row for row in response.json()["landmarks"] if row["name"] == "Library")
        assert library["maneuverIndex"] is None


@pytest.mark.asyncio
async def test_discovery_returns_places_near_the_supplied_coordinates():
    backend, client, _ = fixture_backend()
    async with client, backend.state.http:
        points = await NavigationTools(client).discover_places(START)
        assert len(points) == 5
        assert points[0].name == "Market"
        assert [p.distanceMeters for p in points] == sorted(p.distanceMeters for p in points)



@pytest.mark.asyncio
async def test_agent_route_preserves_map_metadata_and_adds_postgis_landmarks():
    backend, client, calls = fixture_backend()

    def landmark_rpc(request):
        assert request.url.path.endswith("/rpc/get_route_landmarks")
        assert json.loads(request.content)["route_geojson"]["coordinates"][0] == [77.6, 12.9]
        return httpx.Response(200, json=[{
            "osm_id": "678", "osm_type": "node", "name": "Imported Junction",
            "latitude": 12.9, "longitude": 77.603, "route_progress": 0.75,
        }])

    http = httpx.Client(base_url="http://landmarks.test", transport=httpx.MockTransport(landmark_rpc))
    with http:
        backend.state.landmark_supabase = SyncPostgrestClient("http://landmarks.test", http_client=http)
        tools = NavigationTools(client)
        from bolchaal_agent.models import Place
        target = Place(id="node:2", name="Bus stop", source="bolchaal", latitude=12.9, longitude=77.604)
        async with client, backend.state.http:
            route = await tools.calculate_route(START, target)
            enriched = await tools.get_route_landmarks(route)
        data = route.model_dump()
        assert data["routeId"]
        assert len(data["cumulativeDistances"]) == len(data["geometry"])
        assert data["steps"][1]["maneuverLocation"]["longitude"] == 77.603
        imported = next(item.model_dump() for item in enriched.landmarks if item.id == "node:678")
        assert imported["maneuverIndex"] == 1
        assert imported["osmId"] == "678" and 0 < imported["routeProgress"] < 1
        assert calls["routes"] == 1
