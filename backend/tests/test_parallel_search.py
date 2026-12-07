import asyncio
from threading import Barrier
from types import SimpleNamespace

import pytest

from app.settings import Settings
from app.services.destinations import search_destinations
from app.services import embeddings


ROW = {"osm_type": "node", "osm_id": "1", "name": "Brookfield Mall",
       "aliases": [], "category": "mall", "latitude": 12.95, "longitude": 77.73}


class Query:
    def __init__(self, barrier):
        self.barrier = barrier

    def select(self, _): return self
    def or_(self, _): return self
    def neq(self, *_): return self
    def limit(self, _): return self

    def execute(self):
        self.barrier.wait(timeout=3)
        return SimpleNamespace(data=[ROW.copy()])


class Database:
    def __init__(self, barrier):
        self.barrier = barrier

    def table(self, _): return Query(self.barrier)


@pytest.mark.asyncio
@pytest.mark.parametrize("semantic_fails", [False, True])
async def test_retrieval_branches_overlap_and_semantic_failure_falls_back(monkeypatch, semantic_fails):
    # All three independent branches must reach the barrier; sequential code fails.
    barrier = Barrier(3)

    async def semantic(*args, **kwargs):
        await asyncio.to_thread(barrier.wait, 3)
        if semantic_fails:
            raise RuntimeError("simulated vector failure")
        return [ROW | {"semantic_similarity": .95}]

    monkeypatch.setattr(embeddings, "semantic_candidates", semantic)
    result = await asyncio.wait_for(
        search_destinations("brookfield mall", landmark_supabase=Database(barrier),
                            settings=Settings(semantic_search_enabled=True)),
        timeout=5,
    )
    assert [item.id for item in result.results] == ["node:1"]
