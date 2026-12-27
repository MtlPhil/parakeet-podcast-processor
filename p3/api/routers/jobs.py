"""Job status routes."""

import json
import time

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse

from p3.api.auth import current_username
from p3.api.deps import get_db
from p3.api.job_queue import job_runner
from p3.api.models import JobOut
from p3.api.tasks.content import (
    task_generate_synopsis,
    task_write_blog,
    task_write_linkedin,
)
from p3.api.tasks.daily_run import resume_daily_run
from p3.api.tasks.pipeline import (
    task_digest,
    task_fetch,
    task_full_pipeline,
    task_transcribe,
)
from p3.database import INTERRUPTED_ERROR
from p3.db.jobs import job_changes, wait_for_job_change

router = APIRouter(prefix="/api/jobs", tags=["jobs"])

# A stream sends a comment this often when nothing changed (the public URL's
# proxy drops a response silent for about 100 s), and ends after
# _STREAM_SECONDS: the page reconnects.
_KEEPALIVE_SECONDS = 15.0
_STREAM_SECONDS = 1800.0

# Job types whose work can be reconstructed from the job row alone.
_EPISODE_TASKS = {
    "transcribe": task_transcribe,
    "digest": task_digest,
    "full_pipeline": task_full_pipeline,
}

# The episode status each step still needs in order to be worth retrying.
_STEP_STILL_NEEDED = {
    "transcribe": lambda st: st == "downloaded",
    "digest": lambda st: st == "transcribed",
    "full_pipeline": lambda st: st != "processed",
}


def _same_fetch(db, a, b) -> bool:
    """True if two fetch jobs fetch the same thing (same picks, same limit)."""
    (max_a, guids_a), (max_b, guids_b) = db.job_fetch_args(a), db.job_fetch_args(b)
    if (guids_a is None) != (guids_b is None):
        return False
    return max_a == max_b and set(guids_a or []) == set(guids_b or [])


def _newer_completed(db, job, same) -> bool:
    """True if a later job of the same type, for which ``same(later)``
    holds, has already completed."""
    for j in db.get_recent_jobs(limit=200):
        if (
            j["job_type"] == job["job_type"]
            and j["status"] == "completed"
            and j["created_at"]
            and job["created_at"]
            and j["created_at"] > job["created_at"]
            and same(j)
        ):
            return True
    return False


def _newer_completed_fetch(db, job) -> bool:
    """True if a later fetch of the same podcast and the same selection has
    already completed. A plain fetch of the newest episodes doesn't stand
    in for a hand-picked one, nor the other way round."""
    return _newer_completed(
        db,
        job,
        lambda j: j["podcast_id"] == job["podcast_id"] and _same_fetch(db, j, job),
    )


def _writing_plan(db, job):
    """_retry_plan for LinkedIn posts, synopses and blog posts, from the
    arguments the job recorded (jobs from before they were recorded use the
    user's default model; such a blog post can't be retried)."""
    job_type, username = job["job_type"], job["username"]
    args = db.job_args(job)
    provider, model = args.get("provider"), args.get("model")
    create = {"username": username, "args": args or None}

    if job_type == "write":
        if not args.get("topic") or not args.get("date"):
            return None
        if _newer_completed(db, job, lambda j: db.job_args(j) == args):
            return None
        task_args = (args["topic"], args["date"], args.get("target_grade", 91.0))
        return task_write_blog, (*task_args, provider, model, username), create

    episode = db.get_episode_by_id(job["episode_id"]) if job["episode_id"] else None
    if not episode or not (username and db.user_has_episode(username, episode["id"])):
        return None
    create.update(episode_id=episode["id"], podcast_id=episode["podcast_id"])
    if job_type == "synopsis":
        summary = db.get_summary_by_episode(episode["id"])
        if not summary or summary.get("long_summary"):
            return None  # no digest to build on, or done since
        task_fn = task_generate_synopsis
    else:
        if _newer_completed(db, job, lambda j: j["episode_id"] == episode["id"]):
            return None
        task_fn = task_write_linkedin
    return task_fn, (episode["id"], provider, model, username), create


def _retry_plan(db, job):
    """Return (task_fn, task_args, create_kwargs) to re-run this failed job,
    or None if it is unsupported, its target is gone, or it already succeeded
    on a later attempt."""
    job_type = job["job_type"]

    if job_type == "fetch":
        pid = job["podcast_id"]
        if not pid or not db.get_podcast_by_id(pid):
            return None
        if _newer_completed_fetch(db, job):
            return None
        max_eps, guids = db.job_fetch_args(job)
        return (
            task_fetch,
            (pid, max_eps, guids, job["username"]),
            {
                "podcast_id": pid,
                "username": job["username"],
                "episode_guids": guids,
                "max_episodes": max_eps,
            },
        )

    if job_type in ("write", "write_linkedin", "synopsis"):
        return _writing_plan(db, job)

    if job_type in _EPISODE_TASKS:
        episode = db.get_episode_by_id(job["episode_id"]) if job["episode_id"] else None
        if not episode or not _STEP_STILL_NEEDED[job_type](episode["status"]):
            return None
        return (
            _EPISODE_TASKS[job_type],
            (episode["id"],),
            {
                "episode_id": episode["id"],
                "podcast_id": episode["podcast_id"],
                "username": job["username"],
            },
        )

    return None


@router.get("", response_model=list[JobOut])
def list_jobs(
    active_only: bool = False,
    attention: bool = False,
    limit: int | None = None,
    username: str = Depends(current_username),
):
    """List the jobs the user started or that concern their podcasts. limit
    is omitted (or <=0) to return all — the frontend filters and paginates
    client-side. ``attention`` keeps the failed jobs nothing has superseded
    since (``P3Database.jobs_needing_attention``)."""
    db = get_db()
    if active_only:
        return db.get_active_jobs(username)
    if attention:
        return db.jobs_needing_attention(username)
    return db.get_recent_jobs(limit=limit, username=username)


@router.post("/retry-failed", response_model=dict)
def retry_failed_jobs(username: str = Depends(current_username)):
    """Re-queue every failed job that still needs doing, then clear the failed
    records — they're superseded by the new jobs (or already resolved).
    Each target+step is retried at most once. Declared before ``/{job_id}``
    so ``retry-failed`` is not read as an id."""
    db = get_db()
    seen = set()
    job_ids = []
    # A daily run a restart cut short is resumed as a whole, so it still
    # finishes and emails its report; plain re-queued jobs would not.
    resumed = resume_daily_run(db, username)
    for job in db.get_failed_jobs(username):
        max_eps, guids = db.job_fetch_args(job)
        picks = frozenset(guids) if guids is not None else None
        args = json.dumps(db.job_args(job), sort_keys=True)
        key = (
            job["job_type"],
            job["episode_id"],
            job["podcast_id"],
            max_eps,
            picks,
            args,
        )
        if key in seen:
            continue
        seen.add(key)
        plan = _retry_plan(db, job)
        if plan is None:
            continue
        task_fn, task_args, create_kwargs = plan
        new_id = db.create_job(job["job_type"], **create_kwargs)
        job_runner.enqueue(task_fn, new_id, *task_args)
        job_ids.append(new_id)
    db.clear_failed_jobs(username)
    return {
        "queued": len(job_ids) + (1 if resumed else 0),
        "job_ids": job_ids,
        "resumed_run": resumed,
    }


@router.delete("/failed", response_model=dict)
def clear_failed_jobs(username: str = Depends(current_username)):
    """Delete the user's visible failed job records. Declared before
    ``/{job_id}`` so ``failed`` is not read as an id."""
    db = get_db()
    return {"deleted": db.clear_failed_jobs(username)}


@router.delete("", response_model=dict)
def clear_jobs(username: str = Depends(current_username)):
    """Delete the user's visible completed and failed job records.
    Pending/running jobs are kept."""
    db = get_db()
    return {"deleted": db.clear_finished_jobs(username)}


@router.get("/{job_id}", response_model=JobOut)
def get_job(job_id: str, username: str = Depends(current_username)):
    db = get_db()
    job = db.get_job(job_id)
    if not job or not db.job_visible_to(job_id, username):
        raise HTTPException(404, "Job not found")
    return job


@router.get("/{job_id}/events")
def job_events(job_id: str, username: str = Depends(current_username)):
    """Server-Sent Events: the job (as ``GET /api/jobs/{id}``) now and after
    each change, until it completes or fails; ``event: gone`` if it is
    deleted."""
    db = get_db()
    if not db.get_job(job_id) or not db.job_visible_to(job_id, username):
        raise HTTPException(404, "Job not found")

    def events():
        sent = None
        ends = time.monotonic() + _STREAM_SECONDS
        while time.monotonic() < ends:
            seen = job_changes()
            job = db.get_job(job_id)
            if not job:
                yield "event: gone\ndata: {}\n\n"
                return
            data = JobOut(**job).model_dump_json()
            if data != sent:
                sent = data
                yield f"data: {data}\n\n"
                if job["status"] in ("completed", "failed"):
                    return
            if not wait_for_job_change(seen, _KEEPALIVE_SECONDS):
                yield ": keep-alive\n\n"

    return StreamingResponse(
        events(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.post("/{job_id}/retry", response_model=dict)
def retry_job(job_id: str, username: str = Depends(current_username)):
    """Re-queue a single failed job as a new job. The original row is kept as
    history."""
    db = get_db()
    job = db.get_job(job_id)
    if not job or not db.job_visible_to(job_id, username):
        raise HTTPException(404, "Job not found")
    if job["status"] != "failed":
        raise HTTPException(400, "Only failed jobs can be retried")

    if job["run_id"] and job["error"] == INTERRUPTED_ERROR:
        # Cut short with its daily run: resume the run so it still finishes
        # and emails its report, rather than re-running this job alone.
        if resume_daily_run(db, username) == job["run_id"]:
            return {"job_id": None, "resumed_run": job["run_id"]}

    plan = _retry_plan(db, job)
    if plan is None:
        raise HTTPException(
            400,
            "This job can't be retried — unsupported type, its target is gone, "
            "or it already succeeded on a later attempt",
        )
    task_fn, task_args, create_kwargs = plan
    new_id = db.create_job(job["job_type"], **create_kwargs)
    job_runner.enqueue(task_fn, new_id, *task_args)
    return {"job_id": new_id}
