from fastapi import APIRouter

from ..languages import language_catalog


router = APIRouter(prefix="/api", tags=["languages"])


@router.get("/languages")
async def get_languages() -> dict[str, list[dict[str, object]]]:
    """Return the canonical UI language list and per-capability rollout status."""
    return {"languages": language_catalog()}
