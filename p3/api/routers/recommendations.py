"""What P3 recommends a user from the episodes they liked."""

from fastapi import APIRouter, Depends

from p3.api.auth import current_username
from p3.api.deps import get_db
from p3.api.models import RecommendationKey, RecommendationsOut

router = APIRouter(prefix="/api/recommendations", tags=["recommendations"])


@router.get("", response_model=RecommendationsOut)
def get_recommendations(username: str = Depends(current_username)):
    from p3.recommend import current

    db = get_db()
    active = [
        j["id"] for j in db.get_active_jobs(username) if j["job_type"] == "recommend"
    ]
    return {**current(db, username), "job_id": active[-1] if active else None}


@router.post("/dismiss", response_model=dict)
def dismiss_recommendation(
    body: RecommendationKey, username: str = Depends(current_username)
):
    """Never recommend this episode or show again (also sent once it is
    added)."""
    from p3.recommend import dismiss

    dismiss(get_db(), username, body.key)
    return {"dismissed": True}
