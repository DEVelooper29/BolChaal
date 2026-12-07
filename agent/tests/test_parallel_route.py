import asyncio
from uuid import uuid4

from fastapi.testclient import TestClient

from bolchaal_agent.language import Settings
from bolchaal_agent.main import create_app
from test_agent import Model, START, Tools


def test_nearby_and_route_overlap(tmp_path):
    class ConcurrentTools(Tools):
        def __init__(self):
            super().__init__([.9])
            self.nearby_started = asyncio.Event()
            self.route_started = asyncio.Event()

        async def get_nearby_landmarks(self, ids):
            self.nearby_started.set()
            await asyncio.wait_for(self.route_started.wait(), timeout=3)
            return await super().get_nearby_landmarks(ids)

        async def calculate_route(self, start, destination):
            self.route_started.set()
            await asyncio.wait_for(self.nearby_started.wait(), timeout=3)
            return await super().calculate_route(start, destination)

    tools = ConcurrentTools()
    with TestClient(create_app(Settings(checkpoint_path=str(tmp_path / "state.db")), tools, Model())) as client:
        response = client.post("/agent/turn", json={
            "sessionId": str(uuid4()), "turnId": str(uuid4()),
            "text": "take me to Bus stop", "coordinates": START,
        })
        assert response.status_code == 200, response.text
        assert response.json()["status"] == "route_ready"
        assert response.json()["destination"]["nearby"]
