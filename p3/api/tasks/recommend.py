"""The job that works out a user's recommendations from their likes."""

import logging
from typing import Optional

from p3.api.deps import get_db
from p3.api.job_queue import job_runner
from p3.api.tasks.common import _get_settings, _make_embedder

logger = logging.getLogger(__name__)


def queue_recommendations(db, username: str) -> Optional[str]:
    """Queue the job, unless the user likes nothing (None) or one is already
    waiting (its id). One that is running may have missed the latest like, so
    another is queued behind it."""
    if not db.liked_episode_ids(username):
        return None
    for job in db.get_active_jobs(username):
        if job["job_type"] == "recommend" and job["status"] == "pending":
            return job["id"]
    job_id = db.create_job("recommend", username=username)
    job_runner.enqueue(task_recommend, job_id, username)
    return job_id


def task_recommend(job_id: str, username: str):
    db = get_db()
    try:
        db.update_job(job_id, status="running", message="Looking for more...")
        from p3.recommend import Recommender

        recommender = Recommender(db, username, _make_embedder(_get_settings()))
        found = recommender.build(
            lambda fraction, message: db.update_job(
                job_id, progress=fraction, message=message
            )
        )
        db.update_job(
            job_id,
            status="completed",
            progress=1.0,
            message=(
                f"Recommended {len(found['episodes'])} episodes and "
                f"{len(found['podcasts'])} podcasts"
            ),
            error="; ".join(recommender.problems) or None,
        )
    except Exception as e:
        logger.exception("Recommendations failed")
        db.update_job(job_id, status="failed", error=str(e))
