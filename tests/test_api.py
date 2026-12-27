"""Tests for the FastAPI API endpoints."""

import json
import os
import tempfile
from datetime import datetime
from pathlib import Path
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

# Patch deps before importing the app so it uses a temp database
_tmp_dir = tempfile.mkdtemp()
_tmp_db = os.path.join(_tmp_dir, "test.duckdb")

import p3.api.deps as deps

# Proxy mode with no proxy: every request acts as this user (other users are
# simulated with a Remote-User header). As the first user of each fresh
# database, they are its admin.
os.environ["P3_AUTH"] = "proxy"
os.environ["P3_DEV_USER"] = "tester"
USER = "tester"

deps._DB_PATH = _tmp_db
deps._CONFIG_PATH = os.path.join(_tmp_dir, "feeds.yaml")

# Write a minimal config
Path(deps._CONFIG_PATH).write_text(
    "feeds: []\nsettings:\n  llm_provider: ollama\n  llm_model: gemma4:12b\n"
)

from p3.api.main import app

client = TestClient(app)


@pytest.fixture(autouse=True)
def _reset_db():
    """Ensure a clean database for each test."""
    deps.close_db()
    if os.path.exists(_tmp_db):
        os.unlink(_tmp_db)
    yield
    deps.close_db()


# ------------------------------------------------------------------
# Stats
# ------------------------------------------------------------------


class TestStats:
    def test_get_stats(self):
        resp = client.get("/api/stats")
        assert resp.status_code == 200
        data = resp.json()
        assert data["total_podcasts"] == 0
        assert data["total_episodes"] == 0

    def test_get_stats_splits_running_and_queued(self):
        db = deps.get_db()
        pid = db.add_podcast("Pod", "http://example.com/rss")
        db.create_job("fetch", podcast_id=pid)  # pending
        running = db.create_job("fetch", podcast_id=pid)
        db.update_job(running, status="running")

        data = client.get("/api/stats").json()
        assert data["queued_jobs"] == 1
        assert data["running_jobs"] == 1
        assert data["active_jobs"] == 2

    def test_needs_attention_counts_only_failures_nothing_superseded(self):
        db = deps.get_db()
        pid = db.add_podcast("Pod", "http://example.com/rss")
        eps = [
            db.add_episode(pid, f"Ep {n}", None, f"http://example.com/{n}.mp3")
            for n in range(4)
        ]
        minute = [0]

        def job(kind, status, error="boom", **ids):
            jid = db.create_job(kind, **ids)
            db.update_job(
                jid, status=status, error=error if status == "failed" else None
            )
            minute[0] += 1
            db.conn.execute(
                "UPDATE jobs SET created_at = TIMESTAMP '2026-12-01 00:00:00'"
                " + to_minutes(?) WHERE id = ?",
                [minute[0], jid],
            )
            return jid

        stuck = job("full_pipeline", "failed", episode_id=eps[0])
        job("transcribe", "failed", episode_id=eps[1])
        job("full_pipeline", "completed", episode_id=eps[1])  # retried since
        job("digest", "failed", episode_id=eps[2])
        db.update_episode_status(eps[2], "processed")  # done another way
        job(
            "transcribe",
            "failed",
            error="interrupted: server restarted",
            episode_id=eps[3],
        )
        job("fetch", "failed", podcast_id=pid)
        fetch = job("fetch", "failed", podcast_id=pid)  # the latest fetch counts once

        assert client.get("/api/stats").json()["needs_attention"] == 2
        ids = {
            j["id"] for j in client.get("/api/jobs", params={"attention": True}).json()
        }
        assert ids == {stuck, fetch}
        # Someone who follows none of this sees none of it.
        bob = {"Remote-User": "bob"}
        assert client.get("/api/stats", headers=bob).json()["needs_attention"] == 0


# ------------------------------------------------------------------
# Podcasts
# ------------------------------------------------------------------


class TestPodcasts:
    def test_list_empty(self):
        resp = client.get("/api/podcasts")
        assert resp.status_code == 200
        assert resp.json() == []

    def test_add_podcast(self):
        resp = client.post(
            "/api/podcasts",
            json={
                "url": "http://example.com/feed.xml",
                "name": "Test Podcast",
                "category": "tech",
            },
        )
        assert resp.status_code == 200
        data = resp.json()
        assert "podcast_id" in data
        assert "job_id" in data

    def test_add_duplicate_podcast(self):
        client.post("/api/podcasts", json={"url": "http://example.com/feed.xml"})
        resp = client.post("/api/podcasts", json={"url": "http://example.com/feed.xml"})
        assert resp.status_code == 409

    def test_get_podcast(self):
        result = client.post(
            "/api/podcasts",
            json={
                "url": "http://example.com/feed.xml",
                "name": "My Pod",
            },
        ).json()
        resp = client.get(f"/api/podcasts/{result['podcast_id']}")
        assert resp.status_code == 200
        assert resp.json()["title"] == "My Pod"

    def test_get_podcast_not_found(self):
        resp = client.get("/api/podcasts/999")
        assert resp.status_code == 404

    def test_delete_podcast(self):
        result = client.post(
            "/api/podcasts",
            json={
                "url": "http://example.com/feed.xml",
            },
        ).json()
        resp = client.delete(f"/api/podcasts/{result['podcast_id']}")
        assert resp.status_code == 200
        assert resp.json()["deleted"] is True

        resp = client.get(f"/api/podcasts/{result['podcast_id']}")
        assert resp.status_code == 404

    def test_delete_podcast_removes_its_jobs(self):
        pid = client.post(
            "/api/podcasts",
            json={
                "url": "http://example.com/feed.xml",
            },
        ).json()[
            "podcast_id"
        ]  # auto-creates a fetch job
        other_pid = client.post(
            "/api/podcasts",
            json={
                "url": "http://example.com/other.xml",
            },
        ).json()["podcast_id"]

        client.delete(f"/api/podcasts/{pid}")

        jobs = client.get("/api/jobs").json()
        assert all(j["podcast_id"] != pid for j in jobs)
        assert any(j["podcast_id"] == other_pid for j in jobs)

    def test_update_podcast(self):
        pid = client.post(
            "/api/podcasts",
            json={
                "url": "http://example.com/feed.xml",
                "name": "Before",
            },
        ).json()["podcast_id"]
        resp = client.patch(
            f"/api/podcasts/{pid}",
            json={
                "title": "After",
                "category": "news",
            },
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["title"] == "After"
        assert body["rss_url"] == "http://example.com/feed.xml"
        assert body["category"] == "news"

    def test_update_podcast_with_episodes(self):
        pid = client.post(
            "/api/podcasts",
            json={
                "url": "http://example.com/feed.xml",
                "name": "Before",
            },
        ).json()["podcast_id"]
        deps.get_db().add_episode(
            pid, "Ep 1", datetime.now(), "http://example.com/ep1.mp3"
        )
        resp = client.patch(f"/api/podcasts/{pid}", json={"category": "news"})
        assert resp.status_code == 200
        assert resp.json()["category"] == "news"

    def test_list_podcasts_latest_episode_and_unprocessed(self):
        pid = client.post(
            "/api/podcasts", json={"url": "http://example.com/feed.xml"}
        ).json()["podcast_id"]
        db = deps.get_db()
        old = db.add_episode(
            pid, "Old", datetime(2026, 1, 1), "http://example.com/1.mp3"
        )
        new = db.add_episode(
            pid, "New", datetime(2026, 2, 1), "http://example.com/2.mp3"
        )
        for eid in (old, new):
            db.link_episode("tester", eid)
        db.update_episode_status(new, "processed")
        (body,) = client.get("/api/podcasts").json()
        assert body["latest_episode_at"].startswith("2026-02-01")
        assert body["unprocessed_count"] == 1

    def test_update_podcast_not_found(self):
        resp = client.patch("/api/podcasts/999", json={"title": "X"})
        assert resp.status_code == 404


class TestPreviewSource:
    @pytest.fixture(autouse=True)
    def _no_jobs(self, monkeypatch):
        from p3.api import job_queue

        self.enqueued = []
        monkeypatch.setattr(
            job_queue.job_runner,
            "enqueue",
            lambda fn, *args: self.enqueued.append((fn.__name__, args)),
        )

    def test_preview_lists_every_entry(self, monkeypatch):
        from p3 import downloader

        episodes = [
            {
                "title": "A",
                "url": "http://x/a.mp3",
                "date": None,
                "description": "",
                "guid": "a",
            },
            {
                "title": "B",
                "url": "http://x/b.mp3",
                "date": None,
                "description": "",
                "guid": "b",
            },
        ]
        monkeypatch.setattr(
            downloader.PodcastDownloader,
            "list_preview_episodes",
            lambda self, url, months=12: episodes,
        )
        resp = client.get(
            "/api/podcasts/preview", params={"url": "http://example.com/feed.xml"}
        )
        assert resp.status_code == 200
        data = resp.json()
        assert data["source_type"] == "rss"
        assert [e["guid"] for e in data["episodes"]] == ["a", "b"]

    def test_preview_sorts_newest_first(self, monkeypatch):
        from p3 import downloader

        episodes = [
            {
                "title": "Old",
                "url": "u1",
                "date": datetime(2020, 1, 1),
                "description": "",
                "guid": "old",
            },
            {
                "title": "New",
                "url": "u2",
                "date": datetime(2024, 1, 1),
                "description": "",
                "guid": "new",
            },
        ]
        monkeypatch.setattr(
            downloader.PodcastDownloader,
            "list_preview_episodes",
            lambda self, url, months=12: episodes,
        )
        resp = client.get(
            "/api/podcasts/preview", params={"url": "http://example.com/feed.xml"}
        )
        assert [e["guid"] for e in resp.json()["episodes"]] == ["new", "old"]

    def test_preview_playlist_is_rejected(self):
        resp = client.get(
            "/api/podcasts/preview",
            params={"url": "https://www.youtube.com/playlist?list=PL1"},
        )
        assert resp.status_code == 400

    def test_preview_existing_podcast_is_409(self):
        client.post("/api/podcasts", json={"url": "http://example.com/feed.xml"})
        resp = client.get(
            "/api/podcasts/preview", params={"url": "http://example.com/feed.xml"}
        )
        assert resp.status_code == 409

    def test_add_podcast_with_episode_guids_passes_through(self):
        resp = client.post(
            "/api/podcasts",
            json={"url": "http://example.com/feed.xml", "episode_guids": ["a", "c"]},
        )
        assert resp.status_code == 200
        assert self.enqueued[0][0] == "task_fetch"
        assert self.enqueued[0][1][-2:] == (["a", "c"], USER)

    def test_add_podcast_without_episode_guids_passes_none(self):
        resp = client.post("/api/podcasts", json={"url": "http://example.com/feed.xml"})
        assert resp.status_code == 200
        assert self.enqueued[0][1][-2:] == (None, USER)

    def test_available_flags_episodes_already_in_library(self, monkeypatch):
        from p3 import downloader

        db = deps.get_db()
        pid = db.add_podcast("Pod", "http://example.com/feed.xml")
        db.add_episode(pid, "Have", None, "http://x/have.mp3")
        db.add_episode(pid, "Moved", None, "http://x/moved-old.mp3", guid="moved")
        listing = [
            {
                "title": t,
                "url": f"http://x/{t}.mp3",
                "date": None,
                "description": "",
                "guid": t,
            }
            for t in ("have", "new", "moved")
        ]
        monkeypatch.setattr(
            downloader.PodcastDownloader,
            "list_preview_episodes",
            lambda self, url, months=12: listing,
        )

        resp = client.get(f"/api/podcasts/{pid}/available")
        assert resp.status_code == 200
        flags = {e["guid"]: e["in_library"] for e in resp.json()["episodes"]}
        assert flags == {"have": True, "new": False, "moved": True}

    def test_available_unknown_podcast_is_404(self):
        assert client.get("/api/podcasts/999/available").status_code == 404

    def test_fetch_hand_picked_episodes(self):
        db = deps.get_db()
        pid = db.add_podcast("Pod", "http://example.com/feed.xml")
        resp = client.post(f"/api/podcasts/{pid}/fetch", json={"episode_guids": ["a"]})
        assert resp.status_code == 200
        assert self.enqueued == [
            ("task_fetch", (resp.json()["job_id"], pid, None, ["a"], USER))
        ]


# ------------------------------------------------------------------
# Episodes
# ------------------------------------------------------------------


class TestEpisodes:
    def _seed_episode(self):
        db = deps.get_db()
        pid = db.add_podcast("Pod", "http://example.com/rss")
        eid = db.add_episode(
            pid,
            "Ep 1",
            datetime.now(),
            "http://example.com/ep1.mp3",
            file_path="/tmp/audio.wav",
        )
        return pid, eid

    def test_list_episodes_empty(self):
        resp = client.get("/api/episodes")
        assert resp.status_code == 200
        assert resp.json() == []

    def test_list_episodes(self):
        self._seed_episode()
        resp = client.get("/api/episodes")
        assert resp.status_code == 200
        assert len(resp.json()) == 1

    def test_list_episodes_by_podcast(self):
        pid, _ = self._seed_episode()
        resp = client.get(f"/api/episodes?podcast_id={pid}")
        assert resp.status_code == 200
        assert len(resp.json()) == 1

    def test_get_episode(self):
        _, eid = self._seed_episode()
        resp = client.get(f"/api/episodes/{eid}")
        assert resp.status_code == 200
        assert resp.json()["title"] == "Ep 1"

    def test_get_episode_includes_language(self):
        _, eid = self._seed_episode()
        assert client.get(f"/api/episodes/{eid}").json()["language"] is None
        deps.get_db().set_episode_language(eid, "fr")
        assert client.get(f"/api/episodes/{eid}").json()["language"] == "fr"

    def test_get_episode_not_found(self):
        resp = client.get("/api/episodes/999")
        assert resp.status_code == 404

    def test_transcribe_wrong_status(self):
        _, eid = self._seed_episode()
        db = deps.get_db()
        db.update_episode_status(eid, "processed")
        resp = client.post(f"/api/episodes/{eid}/transcribe")
        assert resp.status_code == 400

    def test_digest_wrong_status(self):
        _, eid = self._seed_episode()
        # Episode is 'downloaded', not 'transcribed'
        resp = client.post(f"/api/episodes/{eid}/digest")
        assert resp.status_code == 400

    def test_synopsis_requires_existing_summary(self):
        db = deps.get_db()
        pid = db.add_podcast("Pod", "http://example.com/syn.rss")
        eid = db.add_episode(pid, "Ep", datetime.now(), "http://example.com/syn.mp3")
        with patch("p3.api.routers.episodes.job_runner"):
            resp = client.post(f"/api/episodes/{eid}/synopsis")
        assert resp.status_code == 400

    def test_synopsis_unknown_episode(self):
        resp = client.post("/api/episodes/999999/synopsis")
        assert resp.status_code == 404


class TestEmailSynopsis:
    def _seed(self, synopsis="First part.\n\nSecond part.", synopsis_fr=None):
        db = deps.get_db()
        pid = db.add_podcast("Pod", "http://example.com/mail.rss")
        eid = db.add_episode(pid, "Ep", datetime.now(), "http://example.com/mail.mp3")
        db.add_summary(eid, ["t"], ["th"], [], [], full_summary="Short")
        if synopsis:
            db.update_summary_long_summary(eid, synopsis)
        if synopsis_fr:
            db.update_summary_fields(eid, long_summary_fr=synopsis_fr)
        return eid

    def _send(self, eid, **body):
        with patch("p3.api.routers.episodes.send_email") as send:
            resp = client.post(f"/api/episodes/{eid}/synopsis/email", json=body)
        return resp, send

    def test_sends_one_message_to_every_address(self):
        eid = self._seed()
        resp, send = self._send(eid, to="a@example.com, b@example.org;c@example.net")
        assert resp.status_code == 200
        assert resp.json()["to"] == ["a@example.com", "b@example.org", "c@example.net"]
        _, to, subject, text, html = send.call_args.args
        assert to == "a@example.com, b@example.org, c@example.net"
        assert subject == "Synopsis: Ep"
        assert "Second part." in text and "<p>Second part.</p>" in html

    def test_sends_the_french_synopsis_when_asked(self):
        eid = self._seed(synopsis_fr="Première partie.")
        _, send = self._send(eid, to="a@example.com", language="fr")
        assert "Première partie." in send.call_args.args[3]
        assert send.call_args.args[2] == "Synopsis : Ep"

    def test_french_falls_back_to_english_before_translation(self):
        eid = self._seed()
        _, send = self._send(eid, to="a@example.com", language="fr")
        assert "First part." in send.call_args.args[3]

    def test_rejects_an_invalid_address(self):
        eid = self._seed()
        resp, send = self._send(eid, to="a@example.com, not-an-address")
        assert resp.status_code == 400
        assert "not-an-address" in resp.json()["detail"]
        send.assert_not_called()

    def test_rejects_an_address_with_a_line_break(self):
        eid = self._seed()
        resp, send = self._send(eid, to="a@example.com\nBcc: x@example.com")
        assert resp.status_code == 400
        send.assert_not_called()

    def test_rejects_an_empty_list(self):
        eid = self._seed()
        resp, send = self._send(eid, to=" , ")
        assert resp.status_code == 400
        send.assert_not_called()

    def test_needs_a_synopsis(self):
        eid = self._seed(synopsis=None)
        resp, send = self._send(eid, to="a@example.com")
        assert resp.status_code == 400
        send.assert_not_called()

    def test_reports_a_sending_failure(self):
        eid = self._seed()
        with patch(
            "p3.api.routers.episodes.send_email",
            side_effect=RuntimeError("smtp_host is not set in config/feeds.yaml"),
        ):
            resp = client.post(
                f"/api/episodes/{eid}/synopsis/email", json={"to": "a@example.com"}
            )
        assert resp.status_code == 400
        assert resp.json()["detail"] == "Fill in the mail server first."

    def test_someone_elses_episode_is_not_found(self):
        eid = self._seed()
        client.get("/api/me")  # the tester takes over the seeded episode
        with patch("p3.api.routers.episodes.send_email") as send:
            resp = client.post(
                f"/api/episodes/{eid}/synopsis/email",
                json={"to": "a@example.com"},
                headers={"Remote-User": "bob"},
            )
        assert resp.status_code == 404
        send.assert_not_called()


# ------------------------------------------------------------------
# Batch pipeline triggers
# ------------------------------------------------------------------


class TestBatchProcessing:
    @pytest.fixture(autouse=True)
    def _no_run(self, monkeypatch):
        """Queue jobs but never execute them (no ML work in tests)."""
        from p3.api import job_queue

        self.enqueued = []
        monkeypatch.setattr(
            job_queue.job_runner,
            "enqueue",
            lambda fn, *a: self.enqueued.append((fn.__name__, a)),
        )

    def _seed(self, statuses):
        db = deps.get_db()
        pid = db.add_podcast("Pod", "http://example.com/rss")
        for i, st in enumerate(statuses):
            eid = db.add_episode(
                pid, f"Ep {i}", datetime.now(), f"http://example.com/ep{i}.mp3"
            )
            db.update_episode_status(eid, st)
        return pid

    def test_per_podcast_only_eligible_episodes_queued(self):
        pid = self._seed(["downloaded", "downloaded", "transcribed", "processed"])
        resp = client.post(f"/api/podcasts/{pid}/process/transcribe")
        assert resp.status_code == 200
        assert resp.json()["queued"] == 2
        assert len(self.enqueued) == 2

    def test_library_wide_digest(self):
        self._seed(["transcribed", "transcribed", "downloaded"])
        resp = client.post("/api/episodes/process/digest")
        assert resp.status_code == 200
        assert resp.json()["queued"] == 2

    def test_bad_step_is_400(self):
        pid = self._seed(["downloaded"])
        assert client.post(f"/api/podcasts/{pid}/process/bogus").status_code == 400
        assert client.post("/api/episodes/process/bogus").status_code == 400

    def test_unknown_podcast_is_404(self):
        assert client.post("/api/podcasts/999/process/transcribe").status_code == 404

    def test_pipeline_step_skips_processed(self):
        self._seed(["downloaded", "transcribed", "processed"])
        resp = client.post("/api/episodes/process/pipeline")
        assert resp.json()["queued"] == 2


# ------------------------------------------------------------------
# Jobs
# ------------------------------------------------------------------


class TestJobs:
    def test_list_jobs_empty(self):
        resp = client.get("/api/jobs")
        assert resp.status_code == 200
        assert resp.json() == []

    def test_list_jobs_no_default_cap(self):
        db = deps.get_db()
        pid = db.add_podcast("Pod", "http://example.com/rss")
        for _ in range(60):
            db.create_job("fetch", podcast_id=pid)

        assert len(client.get("/api/jobs").json()) == 60
        assert len(client.get("/api/jobs?limit=10").json()) == 10

    def test_get_job_not_found(self):
        resp = client.get("/api/jobs/nonexistent")
        assert resp.status_code == 404

    def test_job_events_follow_the_job_until_it_ends(self):
        import threading
        import time

        db = deps.get_db()
        client.get("/api/me")
        job_id = db.create_job("fetch", username="tester")
        db.update_job(job_id, status="running", progress=0.5, message="Halfway")

        def finish():
            time.sleep(0.3)
            db.update_job(job_id, progress=0.9)
            db.update_job(job_id, status="completed", progress=1.0)

        threading.Thread(target=finish).start()
        started = time.monotonic()
        with client.stream("GET", f"/api/jobs/{job_id}/events") as resp:
            assert resp.headers["content-type"].startswith("text/event-stream")
            events = [
                json.loads(line[6:])
                for line in resp.iter_lines()
                if line.startswith("data: ")
            ]
        assert time.monotonic() - started < 5  # pushed, not the 15 s keep-alive
        assert events[0]["message"] == "Halfway"
        assert events[-1]["status"] == "completed"
        assert [e["progress"] for e in events][-1] == 1.0

    def test_job_events_of_someone_elses_job_are_hidden(self):
        db = deps.get_db()
        client.get("/api/me")
        db.ensure_user("other")
        job_id = db.create_job("fetch", username="other")
        resp = client.get(
            f"/api/jobs/{job_id}/events", headers={"Remote-User": "viewer"}
        )
        assert resp.status_code == 404

    def test_job_created_on_podcast_add(self):
        client.post("/api/podcasts", json={"url": "http://example.com/rss"})
        resp = client.get("/api/jobs")
        assert resp.status_code == 200
        jobs = resp.json()
        assert len(jobs) >= 1
        assert jobs[0]["job_type"] == "fetch"

    def test_retry_not_found(self):
        assert client.post("/api/jobs/nope/retry").status_code == 404

    def test_retry_rejects_non_failed(self):
        db = deps.get_db()
        pid = db.add_podcast("Pod", "http://example.com/rss")
        jid = db.create_job("fetch", podcast_id=pid)
        db.update_job(jid, status="completed")
        assert client.post(f"/api/jobs/{jid}/retry").status_code == 400

    def test_retry_fetch_creates_new_job(self, monkeypatch):
        from p3.api import job_queue

        monkeypatch.setattr(job_queue.job_runner, "enqueue", lambda *a, **k: None)
        monkeypatch.setattr(
            job_queue.job_runner, "enqueue_priority", lambda *a, **k: None
        )
        db = deps.get_db()
        pid = db.add_podcast("Pod", "http://example.com/rss")
        jid = db.create_job("fetch", podcast_id=pid)
        db.update_job(jid, status="failed", error="boom")

        resp = client.post(f"/api/jobs/{jid}/retry")
        assert resp.status_code == 200
        new_id = resp.json()["job_id"]
        assert new_id != jid
        new_job = db.get_job(new_id)
        assert new_job["job_type"] == "fetch"
        assert new_job["podcast_id"] == pid
        assert new_job["status"] == "pending"
        # original stays as history
        assert db.get_job(jid)["status"] == "failed"

    def test_retry_fetch_repeats_the_hand_picked_episodes(self, monkeypatch):
        from p3.api import job_queue
        from p3.api.routers import jobs as jobs_router

        enqueued = []
        monkeypatch.setattr(
            job_queue.job_runner, "enqueue", lambda *a, **k: enqueued.append(a)
        )
        monkeypatch.setattr(
            job_queue.job_runner, "enqueue_priority", lambda *a, **k: None
        )
        db = deps.get_db()
        pid = db.add_podcast("Chan", "https://www.youtube.com/channel/UC1")
        picked = db.create_job("fetch", podcast_id=pid, episode_guids=["v1", "v2"])
        db.update_job(picked, status="failed", error="blocked")
        # A later plain fetch of the newest episodes completes: it does not
        # stand in for the picks, so they can still be retried.
        plain = db.create_job("fetch", podcast_id=pid)
        db.update_job(plain, status="completed")

        resp = client.post(f"/api/jobs/{picked}/retry")

        assert resp.status_code == 200
        new_job = db.get_job(resp.json()["job_id"])
        assert db.job_fetch_args(new_job) == (None, ["v1", "v2"])
        [(fn, _job_id, _pid, max_eps, guids, _user)] = enqueued
        assert fn is jobs_router.task_fetch
        assert (max_eps, guids) == (None, ["v1", "v2"])

    def test_retry_fetch_rejected_once_the_same_picks_succeeded(self, monkeypatch):
        from p3.api import job_queue

        monkeypatch.setattr(job_queue.job_runner, "enqueue", lambda *a, **k: None)
        db = deps.get_db()
        pid = db.add_podcast("Chan", "https://www.youtube.com/channel/UC1")
        picked = db.create_job("fetch", podcast_id=pid, episode_guids=["v1", "v2"])
        db.update_job(picked, status="failed")
        again = db.create_job("fetch", podcast_id=pid, episode_guids=["v2", "v1"])
        db.update_job(again, status="completed")

        assert client.post(f"/api/jobs/{picked}/retry").status_code == 400

    def test_retry_all_keeps_each_selection_of_a_podcast(self, monkeypatch):
        from p3.api import job_queue

        enqueued = []
        monkeypatch.setattr(
            job_queue.job_runner, "enqueue", lambda *a, **k: enqueued.append(a)
        )
        db = deps.get_db()
        pid = db.add_podcast("Chan", "https://www.youtube.com/channel/UC1")
        for guids in (["v1"], ["v2", "v3"], ["v3", "v2"]):
            jid = db.create_job("fetch", podcast_id=pid, episode_guids=guids)
            db.update_job(jid, status="failed")

        resp = client.post("/api/jobs/retry-failed")

        assert resp.json()["queued"] == 2
        assert sorted(sorted(a[4]) for a in enqueued) == [["v1"], ["v2", "v3"]]

    def test_add_and_fetch_record_the_picks_on_the_job(self, monkeypatch):
        from p3 import url_resolver
        from p3.api import job_queue

        monkeypatch.setattr(job_queue.job_runner, "enqueue", lambda *a, **k: None)
        monkeypatch.setattr(
            url_resolver,
            "resolve_source",
            lambda url: url_resolver.ResolvedSource(
                url=url, name="Pod", source_type="rss"
            ),
        )
        db = deps.get_db()

        resp = client.post(
            "/api/podcasts",
            json={"url": "http://example.com/rss", "episode_guids": ["a", "b"]},
        )
        job = db.get_job(resp.json()["job_id"])
        assert db.job_fetch_args(job) == (None, ["a", "b"])

        pid = resp.json()["podcast_id"]
        resp = client.post(f"/api/podcasts/{pid}/fetch", json={"max_episodes": 3})
        job = db.get_job(resp.json()["job_id"])
        assert db.job_fetch_args(job) == (3, None)

    def test_retry_transcribe_reuses_episode(self, monkeypatch):
        from p3.api import job_queue

        monkeypatch.setattr(job_queue.job_runner, "enqueue", lambda *a, **k: None)
        monkeypatch.setattr(
            job_queue.job_runner, "enqueue_priority", lambda *a, **k: None
        )
        db = deps.get_db()
        pid = db.add_podcast("Pod", "http://example.com/rss")
        eid = db.add_episode(pid, "Ep", datetime.now(), "http://example.com/e.mp3")
        jid = db.create_job("transcribe", episode_id=eid, podcast_id=pid)
        db.update_job(jid, status="failed")

        resp = client.post(f"/api/jobs/{jid}/retry")
        assert resp.status_code == 200
        new_job = db.get_job(resp.json()["job_id"])
        assert new_job["job_type"] == "transcribe"
        assert new_job["episode_id"] == eid

    def _queue(self, monkeypatch):
        from p3.api import job_queue

        queued = []

        def record(fn, *args, **kwargs):
            queued.append((fn.__name__, args))

        monkeypatch.setattr(job_queue.job_runner, "enqueue", record)
        monkeypatch.setattr(job_queue.job_runner, "enqueue_priority", record)
        return queued

    def _episode(self, db):
        pid = db.add_podcast("Pod", "http://example.com/rss")
        return db.add_episode(pid, "Ep", datetime.now(), "http://example.com/e.mp3")

    def test_retry_linkedin_repeats_the_request(self, monkeypatch):
        queued = self._queue(monkeypatch)
        db = deps.get_db()
        eid = self._episode(db)
        body = {"episode_id": eid, "provider": "gemini", "model": "gemini-x"}
        jid = client.post("/api/linkedin", json=body).json()["job_id"]
        db.update_job(jid, status="failed", error="timed out")

        queued.clear()
        resp = client.post(f"/api/jobs/{jid}/retry")
        assert resp.status_code == 200
        new_id = resp.json()["job_id"]
        assert queued == [
            ("task_write_linkedin", (new_id, eid, "gemini", "gemini-x", USER))
        ]
        # Once a later post for the episode is written, no more retries.
        db.update_job(new_id, status="completed")
        assert client.post(f"/api/jobs/{jid}/retry").status_code == 400

    def test_retry_synopsis_until_there_is_one(self, monkeypatch):
        queued = self._queue(monkeypatch)
        db = deps.get_db()
        eid = self._episode(db)
        db.add_summary(eid, [], [], [], [], "Short summary.")
        jid = client.post(f"/api/episodes/{eid}/synopsis").json()["job_id"]
        db.update_job(jid, status="failed", error="timed out")

        queued.clear()
        resp = client.post(f"/api/jobs/{jid}/retry")
        assert resp.status_code == 200
        assert queued == [
            ("task_generate_synopsis", (resp.json()["job_id"], eid, None, None, USER))
        ]
        db.update_summary_long_summary(eid, "Notes.")
        assert client.post(f"/api/jobs/{jid}/retry").status_code == 400

    def test_retry_blog_post_with_its_topic_and_date(self, monkeypatch):
        queued = self._queue(monkeypatch)
        db = deps.get_db()
        ids = []
        for topic in ("AI agents", "Hockey"):
            body = {"topic": topic, "date": "2026-11-01", "target_grade": 85}
            ids.append(client.post("/api/blogs", json=body).json()["job_id"])
        for jid in ids:
            db.update_job(jid, status="failed", error="timed out")

        queued.clear()
        # Two posts on different topics are two retries, not one.
        assert client.post("/api/jobs/retry-failed").json()["queued"] == 2
        assert sorted(args[1:4] for _, args in queued) == [
            ("AI agents", "2026-11-01", 85.0),
            ("Hockey", "2026-11-01", 85.0),
        ]

    def test_a_writing_job_without_its_arguments_is_not_retried(self):
        db = deps.get_db()
        jid = db.create_job("write", username=USER)  # from before they were kept
        db.update_job(jid, status="failed")
        client.get("/api/me")
        assert client.post(f"/api/jobs/{jid}/retry").status_code == 400

    def test_retry_unsupported_type(self):
        db = deps.get_db()
        jid = db.create_job("export", username=USER)
        db.update_job(jid, status="failed")
        resp = client.post(f"/api/jobs/{jid}/retry")
        assert resp.status_code == 400

    def test_retry_rejects_superseded(self, monkeypatch):
        from p3.api import job_queue

        monkeypatch.setattr(job_queue.job_runner, "enqueue", lambda *a, **k: None)
        monkeypatch.setattr(
            job_queue.job_runner, "enqueue_priority", lambda *a, **k: None
        )
        db = deps.get_db()
        pid = db.add_podcast("Pod", "http://example.com/rss")
        eid = db.add_episode(pid, "Ep", datetime.now(), "http://example.com/e.mp3")
        jid = db.create_job("transcribe", episode_id=eid, podcast_id=pid)
        db.update_job(jid, status="failed")
        db.update_episode_status(eid, "processed")  # a later attempt succeeded

        assert client.post(f"/api/jobs/{jid}/retry").status_code == 400

    def test_retry_failed_all_dedups_and_skips(self, monkeypatch):
        from p3.api import job_queue

        calls = []
        monkeypatch.setattr(
            job_queue.job_runner,
            "enqueue",
            lambda fn, *a: calls.append((fn.__name__, a)),
        )
        db = deps.get_db()
        pid = db.add_podcast("Pod", "http://example.com/rss")
        e1 = db.add_episode(pid, "E1", datetime.now(), "http://example.com/1.mp3")
        e2 = db.add_episode(pid, "E2", datetime.now(), "http://example.com/2.mp3")

        # e1: two failed transcribe attempts, still 'downloaded' -> one retry
        for _ in range(2):
            j = db.create_job("transcribe", episode_id=e1, podcast_id=pid)
            db.update_job(j, status="failed")
        # e2: failed transcribe, but episode already processed -> skipped
        j = db.create_job("transcribe", episode_id=e2, podcast_id=pid)
        db.update_job(j, status="failed")
        db.update_episode_status(e2, "processed")
        # an unsupported failed job -> skipped
        j = db.create_job("export", username=USER)
        db.update_job(j, status="failed")

        resp = client.post("/api/jobs/retry-failed")
        assert resp.status_code == 200
        assert resp.json()["queued"] == 1
        assert len(calls) == 1
        fn_name, args = calls[0]
        assert fn_name == "task_transcribe"
        assert args[1] == e1  # (new_job_id, episode_id)
        # every failed record considered — retried, superseded, or
        # unsupported — is cleared, whether or not it was retried
        assert db.get_failed_jobs() == []

    def test_retry_failed_all_empty(self):
        resp = client.post("/api/jobs/retry-failed")
        assert resp.status_code == 200
        assert resp.json()["queued"] == 0

    def test_clear_jobs_keeps_active(self):
        db = deps.get_db()
        pid = db.add_podcast("Pod", "http://example.com/rss")
        done = db.create_job("fetch", podcast_id=pid)
        db.update_job(done, status="completed")
        bad = db.create_job("fetch", podcast_id=pid)
        db.update_job(bad, status="failed")
        running = db.create_job("fetch", podcast_id=pid)
        db.update_job(running, status="running")

        resp = client.delete("/api/jobs")
        assert resp.status_code == 200
        assert resp.json()["deleted"] == 2
        remaining = {j["id"] for j in client.get("/api/jobs").json()}
        assert remaining == {running}

    def test_clear_failed_jobs_route(self):
        db = deps.get_db()
        pid = db.add_podcast("Pod", "http://example.com/rss")
        done = db.create_job("fetch", podcast_id=pid)
        db.update_job(done, status="completed")
        bad = db.create_job("fetch", podcast_id=pid)
        db.update_job(bad, status="failed")

        resp = client.delete("/api/jobs/failed")
        assert resp.status_code == 200
        assert resp.json()["deleted"] == 1
        remaining = {j["id"] for j in client.get("/api/jobs").json()}
        assert remaining == {done}

    def test_clear_jobs_empty(self):
        resp = client.delete("/api/jobs")
        assert resp.status_code == 200
        assert resp.json()["deleted"] == 0


# ------------------------------------------------------------------
# Transcripts & Summaries
# ------------------------------------------------------------------


class TestTranscriptsAndSummaries:
    def test_transcript_not_found(self):
        resp = client.get("/api/episodes/999/transcript")
        assert resp.status_code == 404

    def test_summary_not_found(self):
        resp = client.get("/api/episodes/999/summary")
        assert resp.status_code == 404

    def test_get_transcript(self):
        db = deps.get_db()
        pid = db.add_podcast("Pod", "http://example.com/rss")
        eid = db.add_episode(pid, "Ep", datetime.now(), "http://example.com/ep.mp3")
        db.add_transcript_segments(
            eid,
            [
                {
                    "start": 0,
                    "end": 5,
                    "text": "Hello",
                    "speaker": None,
                    "confidence": 0.9,
                }
            ],
        )
        resp = client.get(f"/api/episodes/{eid}/transcript")
        assert resp.status_code == 200
        segments = resp.json()
        assert len(segments) == 1

    def test_dedupe_transcripts_route(self):
        db = deps.get_db()
        pid = db.add_podcast("Pod", "http://example.com/rss")
        eid = db.add_episode(pid, "Ep", datetime.now(), "http://example.com/ep.mp3")
        db.conn.execute(
            "INSERT INTO transcripts (episode_id, timestamp_start, timestamp_end, text) "
            "VALUES (?, ?, ?, ?)",
            (eid, 0.0, 5.0, "Hello"),
        )
        db.conn.execute(
            "INSERT INTO transcripts (episode_id, timestamp_start, timestamp_end, text) "
            "VALUES (?, ?, ?, ?)",
            (eid, 0.0, 5.0, "Hello"),
        )

        resp = client.post("/api/episodes/transcripts/dedupe")
        assert resp.status_code == 200
        assert resp.json()["deleted"] == 1
        assert len(client.get(f"/api/episodes/{eid}/transcript").json()) == 1

    def test_get_summary(self):
        db = deps.get_db()
        pid = db.add_podcast("Pod", "http://example.com/rss")
        eid = db.add_episode(pid, "Ep", datetime.now(), "http://example.com/ep.mp3")
        db.add_summary(eid, ["AI"], ["tech"], ["quote"], ["Startup"], "Great ep.")
        resp = client.get(f"/api/episodes/{eid}/summary")
        assert resp.status_code == 200
        data = resp.json()
        assert data["full_summary"] == "Great ep."
        assert "AI" in data["key_topics"]

    def test_list_summaries_limit_keeps_the_newest(self):
        db = deps.get_db()
        pid = db.add_podcast("Pod", "http://example.com/rss")
        for n in range(3):
            eid = db.add_episode(pid, f"Ep {n}", None, f"http://example.com/{n}.mp3")
            db.add_summary(eid, [], [], [], [], f"Summary {n}")
        assert len(client.get("/api/summaries").json()) == 3
        (newest,) = client.get("/api/summaries", params={"limit": 1}).json()
        assert newest["full_summary"] == "Summary 2"
        assert client.get("/api/summaries", params={"limit": 0}).status_code == 422

    def test_list_summaries_since_keeps_that_day_and_later(self):
        from datetime import date

        db = deps.get_db()
        pid = db.add_podcast("Pod", "http://example.com/rss")
        for n, day in enumerate(
            [date(2026, 12, 18), date(2026, 12, 19), date(2026, 12, 20)]
        ):
            eid = db.add_episode(pid, f"Ep {n}", None, f"http://example.com/{n}.mp3")
            db.add_summary(eid, [], [], [], [], f"Summary {n}", digest_date=day)
        got = client.get("/api/summaries", params={"since": "2026-12-19"}).json()
        assert [s["full_summary"] for s in got] == ["Summary 2", "Summary 1"]


# ------------------------------------------------------------------
# Blogs
# ------------------------------------------------------------------


class TestBulkAdd:
    @pytest.fixture(autouse=True)
    def _no_run(self, monkeypatch):
        from p3.api import job_queue

        self.enqueued = []
        monkeypatch.setattr(
            job_queue.job_runner,
            "enqueue",
            lambda fn, *a: self.enqueued.append((fn.__name__, a)),
        )

    def test_queues_one_job_with_deduplicated_urls(self):
        resp = client.post(
            "/api/podcasts/bulk",
            json={"urls": [" http://a ", "", "http://b", "http://a"], "category": "x"},
        )
        assert resp.status_code == 200
        assert resp.json()["count"] == 2
        ((name, args),) = self.enqueued
        assert name == "task_bulk_add"
        assert args[1:] == (["http://a", "http://b"], "x", USER)
        assert deps.get_db().get_job(args[0])["job_type"] == "bulk_add"

    def test_rejects_empty_list(self):
        resp = client.post("/api/podcasts/bulk", json={"urls": ["  "]})
        assert resp.status_code == 400
        assert self.enqueued == []


class TestCleanupAudio:
    def test_removes_processed_audio(self, tmp_path):
        db = deps.get_db()
        pid = db.add_podcast("Pod", "http://example.com/rss")
        audio = tmp_path / "ep.wav"
        audio.write_bytes(b"x" * 10)
        eid = db.add_episode(
            pid, "Ep", None, "http://example.com/1", file_path=str(audio)
        )
        db.update_episode_status(eid, "processed")

        resp = client.post("/api/episodes/cleanup-audio")
        assert resp.status_code == 200
        assert resp.json() == {"episodes": 1, "bytes_freed": 10}
        assert not audio.exists()


class TestSearch:
    def _seed(self):
        db = deps.get_db()
        pid = db.add_podcast("Pod", "http://example.com/rss")
        eid = db.add_episode(pid, "Ep One", datetime.now(), "http://example.com/1")
        db.add_transcript_segments(
            eid,
            [
                {"start": 0, "end": 5, "text": "We grew 100% last year"},
                {"start": 5, "end": 9, "text": "Nothing else to add"},
            ],
        )
        db.add_summary(eid, ["AI"], [], [], [], "A talk about growth.")
        return eid

    def test_matches_transcript_segment(self):
        eid = self._seed()
        resp = client.get("/api/search", params={"q": "last year"})
        assert resp.status_code == 200
        (hit,) = resp.json()
        assert hit["episode_id"] == eid
        assert hit["segment_count"] == 1
        assert hit["segments"][0]["text"] == "We grew 100% last year"

    def test_matches_summary_with_snippet(self):
        self._seed()
        (hit,) = client.get("/api/search", params={"q": "GROWTH"}).json()
        assert "growth" in hit["summary_snippet"]

    def test_filters_by_show_and_days_and_pages_with_a_total(self):
        db = deps.get_db()
        one = db.add_podcast("One", "http://example.com/one")
        two = db.add_podcast("Two", "http://example.com/two")
        days = {}
        for n, (pid, day) in enumerate(
            [
                (one, datetime(2026, 12, 1, 9)),
                (one, datetime(2026, 12, 10, 9)),
                (two, datetime(2026, 12, 5, 9)),
            ]
        ):
            days[n] = db.add_episode(
                pid, f"Growth talk {n}", day, f"http://example.com/{n}"
            )

        def ids(**params):
            resp = client.get("/api/search", params={"q": "growth", **params})
            return int(resp.headers["X-Total-Count"]), {
                r["episode_id"] for r in resp.json()
            }

        assert ids() == (3, set(days.values()))
        assert ids(podcast_id=one) == (2, {days[0], days[1]})
        assert ids(after="2026-12-05", before="2026-12-10") == (2, {days[1], days[2]})
        total, page = ids(limit=2)
        _, rest = ids(limit=2, offset=2)
        assert total == 3 and len(page) == 2 and len(rest) == 1 and not page & rest

    def test_ask_index_ranks_and_folds_accents(self):
        from p3.indexer import index_episode

        db = deps.get_db()
        pid = db.add_podcast("Pod", "http://example.com/rss")
        rows = {
            "Brief": "Le Québec a voté. Puis on parle de sport longtemps encore.",
            "Deep": "Le Québec vote: au Québec, le vote du Québec compte.",
            "Other": "Le vote en Ontario.",
        }
        ids = {}
        for title, text in rows.items():
            ids[title] = db.add_episode(pid, title, datetime.now(), f"http://x/{title}")
            db.add_transcript_segments(
                ids[title], [{"start": 0, "end": 5, "text": text}]
            )
            index_episode(db, ids[title], None)
        hits = client.get("/api/search", params={"q": "quebec vote"}).json()
        assert [h["episode_title"] for h in hits] == ["Deep", "Brief"]  # all words
        assert "Québec" in hits[0]["segments"][0]["text"]

    def test_wildcards_are_literal(self):
        self._seed()
        assert len(client.get("/api/search", params={"q": "100%"}).json()) == 1
        assert client.get("/api/search", params={"q": "1_0"}).json() == []

    def test_no_match(self):
        self._seed()
        assert client.get("/api/search", params={"q": "zebra"}).json() == []

    def test_short_query_rejected(self):
        assert client.get("/api/search", params={"q": " a "}).status_code == 400


class TestDailyRun:
    def test_null_before_any_run(self):
        resp = client.get("/api/daily-run")
        assert resp.status_code == 200
        assert resp.json() is None

    def test_summarizes_the_last_run(self):
        from p3.api.tasks import daily_run

        db = deps.get_db()
        pid = db.add_podcast("Pod", "http://example.com/rss")
        db.set_state(daily_run.run_key("id", USER), "run-1")
        done = db.create_job("fetch", podcast_id=pid, run_id="run-1")
        db.update_job(done, status="completed")
        bad = db.create_job("fetch", podcast_id=pid, run_id="run-1")
        db.update_job(bad, status="failed", error="boom")

        data = client.get("/api/daily-run").json()
        # Not finished, and no run is active in this process.
        assert data["state"] == "interrupted"
        assert data["jobs"] == {"fetch": {"completed": 1, "failed": 1}}
        assert [f["error"] for f in data["failures"]] == ["boom"]

        db.set_state(daily_run.run_key("finished_id", USER), "run-1")
        assert client.get("/api/daily-run").json()["state"] == "finished"

    def test_lists_the_episodes_the_run_processed(self):
        from p3.api.tasks import daily_run

        db = deps.get_db()
        pid = db.add_podcast("Pod", "http://example.com/rss")
        eid = db.add_episode(pid, "Ep", None, "http://example.com/e.mp3")
        db.set_state(daily_run.run_key("id", USER), "run-1")
        for status in ("completed", "failed"):
            job = db.create_job(
                "full_pipeline", episode_id=eid, podcast_id=pid, run_id="run-1"
            )
            db.update_job(job, status=status)

        data = client.get("/api/daily-run").json()
        assert data["episodes"] == [{"id": eid, "title": "Ep", "podcast_title": "Pod"}]


class TestBlogs:
    def test_list_blogs(self):
        resp = client.get("/api/blogs")
        assert resp.status_code == 200
        assert isinstance(resp.json(), list)

    def test_blog_not_found(self):
        resp = client.get("/api/blogs/nonexistent-slug-xyz")
        assert resp.status_code == 404


# ------------------------------------------------------------------
# LinkedIn posts
# ------------------------------------------------------------------


class TestLinkedIn:
    def test_list_linkedin_posts(self):
        resp = client.get("/api/linkedin")
        assert resp.status_code == 200
        assert isinstance(resp.json(), list)

    def test_linkedin_post_not_found(self):
        resp = client.get("/api/linkedin/nonexistent-slug-xyz")
        assert resp.status_code == 404

    def test_create_linkedin_unknown_episode(self):
        resp = client.post("/api/linkedin", json={"episode_id": 999999})
        assert resp.status_code == 404


# ------------------------------------------------------------------
# Settings
# ------------------------------------------------------------------


class TestSettings:
    def test_get_settings(self):
        resp = client.get("/api/settings")
        assert resp.status_code == 200
        data = resp.json()
        assert "settings" in data
        assert "feeds" in data

    def test_update_settings(self):
        resp = client.put(
            "/api/settings",
            json={"settings": {"llm_provider": "openai", "llm_model": "gpt-4"}},
        )
        assert resp.status_code == 200
        data = resp.json()
        assert data["settings"]["llm_provider"] == "openai"

        # Verify persistence
        resp2 = client.get("/api/settings")
        assert resp2.json()["settings"]["llm_provider"] == "openai"


class TestCrossOriginGuard:
    def test_foreign_origin_write_is_refused(self):
        resp = client.post(
            "/api/jobs/retry-failed", headers={"Origin": "https://evil.example"}
        )
        assert resp.status_code == 403

    def test_foreign_origin_read_is_allowed(self):
        resp = client.get("/api/stats", headers={"Origin": "https://evil.example"})
        assert resp.status_code == 200

    def test_same_host_origin_write_is_allowed(self):
        resp = client.delete("/api/jobs", headers={"Origin": "http://testserver"})
        assert resp.status_code == 200

    def test_dev_server_origin_write_is_allowed(self):
        resp = client.delete("/api/jobs", headers={"Origin": "http://localhost:5173"})
        assert resp.status_code == 200


# ------------------------------------------------------------------
# YouTube sources
# ------------------------------------------------------------------


class TestYouTubeSources:
    VID = "aaaaaaaaaaa"

    @pytest.fixture(autouse=True)
    def _no_jobs(self, monkeypatch):
        from p3.api import job_queue

        self.enqueued = []
        monkeypatch.setattr(
            job_queue.job_runner,
            "enqueue",
            lambda fn, *args: self.enqueued.append((fn.__name__, args)),
        )

    def _video_info(self, **extra):
        return {
            "id": self.VID,
            "title": "A talk",
            "live_status": "not_live",
            "media_type": "video",
            **extra,
        }

    def test_add_video(self, monkeypatch):
        from p3 import youtube

        monkeypatch.setattr(youtube, "get_video_info", lambda u: self._video_info())
        resp = client.post(
            "/api/podcasts", json={"url": f"https://youtu.be/{self.VID}"}
        )
        assert resp.status_code == 200
        podcast = client.get(f"/api/podcasts/{resp.json()['podcast_id']}").json()
        assert podcast["source_type"] == "youtube_video"
        assert podcast["title"] == "A talk"
        assert podcast["rss_url"] == f"https://www.youtube.com/watch?v={self.VID}"
        assert self.enqueued[0][0] == "task_fetch"

        dup = client.post(
            "/api/podcasts",
            json={"url": f"https://www.youtube.com/watch?v={self.VID}"},
        )
        assert dup.status_code == 409

    def test_video_already_in_a_channel_is_409(self, monkeypatch):
        from p3 import youtube

        monkeypatch.setattr(youtube, "get_video_info", lambda u: self._video_info())
        db = deps.get_db()
        pid = db.add_podcast("Chan", "https://www.youtube.com/channel/UC" + "a" * 22)
        db.add_episode(
            pid, "A talk", None, f"https://www.youtube.com/watch?v={self.VID}"
        )
        resp = client.post(
            "/api/podcasts", json={"url": f"https://youtu.be/{self.VID}"}
        )
        assert resp.status_code == 409

    def test_livestream_video_is_400(self, monkeypatch):
        from p3 import youtube

        monkeypatch.setattr(
            youtube,
            "get_video_info",
            lambda u: self._video_info(live_status="is_upcoming"),
        )
        resp = client.post(
            "/api/podcasts", json={"url": f"https://youtu.be/{self.VID}"}
        )
        assert resp.status_code == 400
        assert "livestream" in resp.json()["detail"]
        assert client.get("/api/podcasts").json() == []

    def test_shorts_url_is_400(self):
        resp = client.post(
            "/api/podcasts",
            json={"url": f"https://www.youtube.com/shorts/{self.VID}"},
        )
        assert resp.status_code == 400

    def test_lookup_failure_is_502(self, monkeypatch):
        from p3 import youtube

        def boom(u):
            raise youtube.YouTubeError("Sign in to confirm you're not a bot")

        monkeypatch.setattr(youtube, "resolve_channel", boom)
        resp = client.post("/api/podcasts", json={"url": "https://www.youtube.com/@x"})
        assert resp.status_code == 502
        assert "not a bot" in resp.json()["detail"]

    def test_add_channel(self, monkeypatch):
        from p3 import youtube

        canonical = "https://www.youtube.com/channel/UC" + "b" * 22
        monkeypatch.setattr(youtube, "resolve_channel", lambda u: (canonical, "Chan"))
        resp = client.post(
            "/api/podcasts",
            json={"url": "https://www.youtube.com/@chan", "category": "ai"},
        )
        assert resp.status_code == 200
        [podcast] = client.get("/api/podcasts").json()
        assert podcast["source_type"] == "youtube_channel"
        assert podcast["rss_url"] == canonical
        assert podcast["category"] == "ai"

    def test_playlist_queues_import_job(self):
        resp = client.post(
            "/api/podcasts",
            json={
                "url": "https://www.youtube.com/playlist?list=PLx&si=abc",
                "category": "talks",
            },
        )
        assert resp.status_code == 200
        data = resp.json()
        assert data["podcast_id"] is None
        job = client.get(f"/api/jobs/{data['job_id']}").json()
        assert job["job_type"] == "import_playlist"
        assert self.enqueued == [
            (
                "task_import_playlist",
                (
                    data["job_id"],
                    "https://www.youtube.com/playlist?list=PLx",
                    "talks",
                    USER,
                ),
            )
        ]
        # No source is created up front.
        assert client.get("/api/podcasts").json() == []

    def test_date_added_is_when_the_user_followed_it(self):
        client.get("/api/me")  # the first user: the owner
        db = deps.get_db()
        db.ensure_user("bob")
        pid = db.add_podcast("Old", "http://example.com/old.rss")
        db.subscribe(USER, pid)
        db.subscribe("bob", pid)
        db.conn.execute(
            "UPDATE podcasts SET created_at = '2025-11-10 15:06' WHERE id = ?", (pid,)
        )
        db.conn.execute(
            "UPDATE user_podcasts SET created_at = '2026-10-17 12:04' "
            "WHERE podcast_id = ?",
            (pid,),
        )
        # The owner took it over later; it has been in their library since
        # it was added. Bob followed it on the later date.
        [mine] = client.get("/api/podcasts").json()
        assert mine["added_at"].startswith("2025-11-10")
        [bobs] = client.get("/api/podcasts", headers=BOB).json()
        assert bobs["added_at"].startswith("2026-10-17")

    def test_rss_sources_report_rss_type(self):
        client.post("/api/podcasts", json={"url": "http://example.com/feed.xml"})
        [podcast] = client.get("/api/podcasts").json()
        assert podcast["source_type"] == "rss"


# ------------------------------------------------------------------
# Users: sign-in, isolation, roles, per-user settings and content
# ------------------------------------------------------------------

BOB = {"Remote-User": "bob"}


class TestMultiUser:
    @pytest.fixture(autouse=True)
    def _no_run(self, monkeypatch):
        from p3.api import job_queue

        self.enqueued = []
        monkeypatch.setattr(
            job_queue.job_runner,
            "enqueue",
            lambda fn, *a: self.enqueued.append((fn.__name__, a)),
        )

    def _shared_podcast(self):
        """A podcast with one episode that tester (the owner) and bob both
        follow and have."""
        db = deps.get_db()
        pid = db.add_podcast("Pod", "http://example.com/rss")
        eid = db.add_episode(pid, "Ep", None, "http://example.com/1")
        client.get("/api/me")  # tester signs in first: admin, takes over
        client.get("/api/me", headers=BOB)
        db.subscribe("bob", pid)
        db.link_episode("bob", eid)
        return pid, eid

    def test_deleted_episodes_list_is_per_user_and_can_be_allowed(self):
        _, eid = self._shared_podcast()

        assert client.delete(f"/api/episodes/{eid}").status_code == 200
        [item] = client.get("/api/me/deleted-episodes").json()
        assert item["title"] == "Ep" and item["podcast_title"] == "Pod"
        assert client.get("/api/me/deleted-episodes", headers=BOB).json() == []

        body = {"url": "http://example.com/1"}
        assert (
            client.post("/api/me/deleted-episodes/allow", json=body, headers=BOB)
        ).status_code == 404
        assert (
            client.post("/api/me/deleted-episodes/allow", json=body).status_code == 200
        )
        assert client.get("/api/me/deleted-episodes").json() == []

    def test_requests_need_a_user(self, monkeypatch):
        monkeypatch.delenv("P3_DEV_USER")
        assert client.get("/api/podcasts").status_code == 401
        assert client.get("/api/podcasts", headers=BOB).status_code == 200

    def test_header_wins_over_dev_user(self):
        assert client.get("/api/me", headers=BOB).json()["username"] == "bob"

    def test_unsafe_username_rejected(self):
        resp = client.get("/api/me", headers={"Remote-User": "../etc"})
        assert resp.status_code == 400

    def test_users_only_see_their_own_library(self):
        db = deps.get_db()
        pid = db.add_podcast("Pod", "http://example.com/rss")
        eid = db.add_episode(pid, "Ep", None, "http://example.com/1")
        assert len(client.get("/api/podcasts").json()) == 1  # tester takes over

        assert client.get("/api/podcasts", headers=BOB).json() == []
        assert client.get(f"/api/podcasts/{pid}", headers=BOB).status_code == 404
        assert client.get(f"/api/episodes/{eid}", headers=BOB).status_code == 404
        assert client.get("/api/episodes", headers=BOB).json() == []
        assert client.get("/api/stats", headers=BOB).json()["total_podcasts"] == 0

    def test_adding_a_podcast_someone_follows_subscribes(self):
        client.post("/api/podcasts", json={"url": "http://example.com/feed.xml"})
        resp = client.post(
            "/api/podcasts", json={"url": "http://example.com/feed.xml"}, headers=BOB
        )
        assert resp.status_code == 200
        pid = resp.json()["podcast_id"]
        assert [p["id"] for p in client.get("/api/podcasts", headers=BOB).json()] == [
            pid
        ]
        again = client.post(
            "/api/podcasts", json={"url": "http://example.com/feed.xml"}, headers=BOB
        )
        assert again.status_code == 409
        assert self.enqueued[-1][1][-1] == "bob"  # bob's fetch runs for bob

    def test_deleting_an_episode_only_hides_it(self, tmp_path):
        pid, eid = self._shared_podcast()
        db = deps.get_db()
        audio = tmp_path / "ep.wav"
        audio.write_bytes(b"x")
        db.conn.execute(
            "UPDATE episodes SET file_path = ? WHERE id = ?", (str(audio), eid)
        )

        assert client.delete(f"/api/episodes/{eid}").status_code == 200
        assert client.get(f"/api/episodes/{eid}").status_code == 404
        assert client.get(f"/api/episodes/{eid}", headers=BOB).status_code == 200
        assert audio.exists()  # bob still has it

        client.delete(f"/api/episodes/{eid}", headers=BOB)
        assert not audio.exists()

    def test_deleting_a_podcast_unsubscribes_until_nobody_follows_it(self):
        pid, _ = self._shared_podcast()
        db = deps.get_db()

        assert client.delete(f"/api/podcasts/{pid}").status_code == 200
        assert db.get_podcast_by_id(pid) is not None
        assert client.get(f"/api/podcasts/{pid}", headers=BOB).status_code == 200

        client.delete(f"/api/podcasts/{pid}", headers=BOB)
        assert db.get_podcast_by_id(pid) is None

    def test_available_flags_only_the_users_episodes(self, monkeypatch):
        from p3 import downloader

        pid, eid = self._shared_podcast()
        client.delete(f"/api/episodes/{eid}", headers=BOB)
        listing = [
            {
                "title": "Ep",
                "url": "http://example.com/1",
                "date": None,
                "description": "",
                "guid": "1",
            }
        ]
        monkeypatch.setattr(
            downloader.PodcastDownloader,
            "list_preview_episodes",
            lambda self, url, months=12: listing,
        )
        mine = client.get(f"/api/podcasts/{pid}/available").json()["episodes"]
        bobs = client.get(f"/api/podcasts/{pid}/available", headers=BOB).json()
        assert mine[0]["in_library"] is True
        # Deleted by bob: pickable again (it is linked, not re-downloaded).
        assert bobs["episodes"][0]["in_library"] is False

    def test_shared_settings_are_admin_only(self):
        assert client.get("/api/settings").status_code == 200  # tester: admin
        assert client.get("/api/settings", headers=BOB).status_code == 403
        assert (
            client.put("/api/settings", json={"settings": {}}, headers=BOB).status_code
            == 403
        )
        assert (
            client.post("/api/episodes/cleanup-audio", headers=BOB).status_code == 403
        )

    def test_own_settings_with_fallbacks(self):
        client.get("/api/me")
        me = client.get("/api/me", headers=BOB).json()
        shared_model = deps.load_config()["settings"]["llm_model"]
        assert me["role"] == "user"
        assert me["settings"]["llm_model"] == shared_model
        assert me["settings"]["language"] == "en"

        resp = client.put(
            "/api/me/settings",
            json={"language": "fr", "tone": "Short and direct.", "llm_model": ""},
            headers=BOB,
        )
        assert resp.status_code == 200
        data = resp.json()
        assert data["own_settings"] == {"language": "fr", "tone": "Short and direct."}
        assert data["settings"]["language"] == "fr"
        assert data["settings"]["llm_model"] == shared_model
        # tester is unaffected
        assert client.get("/api/me").json()["settings"]["language"] == "en"

    def test_own_settings_validation(self):
        bad_time = client.put("/api/me/settings", json={"daily_run_time": "late"})
        assert bad_time.status_code == 400
        bad_lang = client.put("/api/me/settings", json={"language": "de"})
        assert bad_lang.status_code == 422

    def test_admins_manage_roles_but_keep_one_admin(self):
        client.get("/api/me")
        client.get("/api/me", headers=BOB)
        assert client.get("/api/admin/users", headers=BOB).status_code == 403
        users = client.get("/api/admin/users").json()
        assert [(u["username"], u["role"]) for u in users] == [
            ("tester", "admin"),
            ("bob", "user"),
        ]

        demote_self = client.patch("/api/admin/users/tester", json={"role": "user"})
        assert demote_self.status_code == 400
        promote = client.patch("/api/admin/users/bob", json={"role": "admin"})
        assert promote.json()["role"] == "admin"
        assert client.get("/api/settings", headers=BOB).status_code == 200
        assert (
            client.patch("/api/admin/users/nobody", json={"role": "user"}).status_code
            == 404
        )

    def test_delete_my_account_removes_my_data_only(self, tmp_path, monkeypatch):
        monkeypatch.chdir(tmp_path)  # content folders are relative to the cwd
        pid, eid = self._shared_podcast()
        for folder in ("linkedin_posts/bob", "exports/bob", "exports/tester"):
            (tmp_path / folder).mkdir(parents=True)
            (tmp_path / folder / "post.md").write_text("x")

        assert client.delete("/api/me", headers=BOB).json() == {"deleted": True}

        users = client.get("/api/admin/users").json()
        assert [u["username"] for u in users] == ["tester"]
        assert not (tmp_path / "linkedin_posts/bob").exists()
        assert not (tmp_path / "exports/bob").exists()
        assert (tmp_path / "exports/tester/post.md").exists()
        assert client.get(f"/api/episodes/{eid}").status_code == 200

    def test_only_admin_cannot_be_deleted(self, tmp_path, monkeypatch):
        monkeypatch.chdir(tmp_path)
        client.get("/api/me")
        client.get("/api/me", headers=BOB)
        assert client.delete("/api/me").status_code == 400
        assert client.delete("/api/admin/users/tester").status_code == 400
        assert deps.get_db().get_user("tester") is not None

        client.patch("/api/admin/users/bob", json={"role": "admin"})
        assert client.delete("/api/me").status_code == 200
        assert deps.get_db().get_user("tester") is None
        assert deps.get_db().get_user("bob")["role"] == "admin"

    def test_admin_deletes_users(self, tmp_path, monkeypatch):
        monkeypatch.chdir(tmp_path)
        client.get("/api/me")
        client.get("/api/me", headers=BOB)
        assert client.delete("/api/admin/users/tester", headers=BOB).status_code == 403
        assert client.delete("/api/admin/users/nobody").status_code == 404
        assert client.delete("/api/admin/users/bob").json() == {"deleted": True}
        assert deps.get_db().get_user("bob") is None

    def test_user_with_work_in_progress_cannot_be_deleted(self, tmp_path, monkeypatch):
        from p3.api.tasks import daily_run

        monkeypatch.chdir(tmp_path)
        db = deps.get_db()
        client.get("/api/me")
        client.get("/api/me", headers=BOB)
        job = db.create_job("fetch", username="bob")
        assert client.delete("/api/me", headers=BOB).status_code == 409
        assert client.delete("/api/admin/users/bob").status_code == 409
        db.update_job(job, status="completed")

        db.set_state(daily_run.run_key("id", "bob"), "run-1")
        monkeypatch.setattr(daily_run, "active_run_ids", {"run-1"})
        assert client.delete("/api/me", headers=BOB).status_code == 409
        assert db.get_user("bob") is not None

        monkeypatch.setattr(daily_run, "active_run_ids", set())
        assert client.delete("/api/me", headers=BOB).status_code == 200

    def test_search_is_scoped(self):
        db = deps.get_db()
        pid = db.add_podcast("Pod", "http://example.com/rss")
        eid = db.add_episode(pid, "Hello episode", None, "http://example.com/1")
        assert len(client.get("/api/search", params={"q": "hello"}).json()) == 1
        assert (
            client.get("/api/search", params={"q": "hello"}, headers=BOB).json() == []
        )

    def test_jobs_are_scoped(self):
        db = deps.get_db()
        client.get("/api/me")
        mine = db.create_job("export", username="tester")
        assert [j["id"] for j in client.get("/api/jobs").json()] == [mine]
        assert client.get("/api/jobs", headers=BOB).json() == []
        assert client.get(f"/api/jobs/{mine}", headers=BOB).status_code == 404

    def test_summary_has_both_languages(self):
        pid, eid = self._shared_podcast()
        db = deps.get_db()
        db.add_summary(eid, ["growth"], [], [], [], "English summary")
        db.update_summary_fields(
            eid, full_summary_fr="Résumé en français", key_topics_fr=["croissance"]
        )
        data = client.get(f"/api/episodes/{eid}/summary").json()
        assert data["full_summary"] == "English summary"
        assert data["full_summary_fr"] == "Résumé en français"
        assert data["key_topics_fr"] == ["croissance"]

    def test_posts_are_per_user_with_both_languages(self, tmp_path, monkeypatch):
        monkeypatch.chdir(tmp_path)
        client.get("/api/me")
        client.get("/api/me", headers=BOB)
        bob_dir = tmp_path / "linkedin_posts" / "bob"
        bob_dir.mkdir(parents=True)
        (bob_dir / "2026-10-17-pod-ep.md").write_text(
            '---\ntitle: "Ep"\n---\n\n## English\n\nHello\n\n'
            "## Français (Québec)\n\nBonjour\n"
        )
        # A file from before users existed belongs to the owner.
        (tmp_path / "linkedin_posts" / "2026-10-01-old.md").write_text("Old post")

        bobs = client.get("/api/linkedin", headers=BOB).json()
        assert [p["slug"] for p in bobs] == ["pod-ep"]
        post = client.get("/api/linkedin/pod-ep", headers=BOB).json()
        assert (post["content"], post["content_fr"]) == ("Hello", "Bonjour")
        assert [p["slug"] for p in client.get("/api/linkedin").json()] == ["old"]
        assert client.get("/api/linkedin/pod-ep").status_code == 404


def test_web_app_logs_info_messages(capsys, monkeypatch):
    """The p3.* loggers reach stderr (the launchd log) at INFO, once."""
    import logging

    from p3.api.main import _P3LogHandler, configure_logging

    p3_logger = logging.getLogger("p3")
    # Rebind to this test's captured stderr; restored afterwards.
    monkeypatch.setattr(
        p3_logger,
        "handlers",
        [h for h in p3_logger.handlers if not isinstance(h, _P3LogHandler)],
    )
    configure_logging()
    configure_logging()
    logging.getLogger("p3.api.tasks").info("daily report emailed (test)")
    err = capsys.readouterr().err
    assert err.count("daily report emailed (test)") == 1
    assert "INFO p3.api.tasks:" in err


class TestOriginalLanguage:
    def test_original_is_a_language_setting(self):
        client.get("/api/me")
        resp = client.put("/api/me/settings", json={"language": "original"})
        assert resp.status_code == 200
        assert resp.json()["settings"]["language"] == "original"

    def test_summaries_carry_their_episode_language(self):
        db = deps.get_db()
        pid = db.add_podcast("Pod", "http://example.com/rss")
        eid = db.add_episode(pid, "Ep", None, "http://example.com/ep.mp3")
        db.set_episode_language(eid, "fr")
        db.add_summary(eid, [], [], [], [], "Summary")
        assert db.get_summary_by_episode(eid)["episode_language"] == "fr"
        assert db.get_all_summaries()[0]["episode_language"] == "fr"


class TestRefreshAll:
    def test_admin_queues_one_refresh_job(self):
        client.get("/api/me")
        with patch("p3.api.routers.episodes.job_runner") as runner:
            resp = client.post("/api/episodes/refresh-all?stop_at=03:40")
        assert resp.status_code == 200
        args = runner.enqueue.call_args.args
        assert args[1] == resp.json()["job_id"] and args[2] == "03:40"
        job = deps.get_db().get_job(resp.json()["job_id"])
        assert job["job_type"] == "refresh"
        assert client.get(f"/api/jobs/{job['id']}").status_code == 200

    def test_only_admins_and_a_valid_time(self):
        client.get("/api/me")
        with patch("p3.api.routers.episodes.job_runner") as runner:
            assert (
                client.post("/api/episodes/refresh-all", headers=BOB).status_code == 403
            )
            assert (
                client.post("/api/episodes/refresh-all?stop_at=4am").status_code == 422
            )
        runner.enqueue.assert_not_called()


# ------------------------------------------------------------------
# Downloads, saved posts, unreadable sources
# ------------------------------------------------------------------


class TestDownloadNames:
    def _episode(self, podcast_title, title):
        db = deps.get_db()
        client.get("/api/me")
        pid = db.add_podcast(podcast_title, "http://example.com/rss")
        db.subscribe(USER, pid)
        eid = db.add_episode(pid, title, None, "http://example.com/1")
        db.link_episode(USER, eid)
        db.add_transcript_segments(eid, [{"start": 0, "end": 1, "text": "Bonjour"}])
        return pid, eid

    def test_a_title_outside_latin_1_downloads(self):
        """A header can't hold "œ" (or Japanese): the response used to fail."""
        pid, eid = self._episode("Le cœur", "日本語 épisode")
        resp = client.get(f"/api/episodes/{eid}/transcript/export")
        assert resp.status_code == 200
        header = resp.headers["content-disposition"]
        assert 'filename="Le cur- episode.md"' in header
        assert (
            "filename*=UTF-8''Le%20c%C5%93ur-"
            "%E6%97%A5%E6%9C%AC%E8%AA%9E%20%C3%A9pisode.md" in header
        )
        resp = client.post(f"/api/podcasts/{pid}/transcripts/export")
        assert resp.status_code == 200
        assert (
            "filename*=UTF-8''Le%20c%C5%93ur.zip" in resp.headers["content-disposition"]
        )

    def test_a_name_with_nothing_in_ascii_still_has_a_plain_form(self):
        assert deps.attachment("日本語")["Content-Disposition"].startswith(
            'attachment; filename="download"; '
        )


class TestSavedPosts:
    @pytest.fixture
    def posts(self, tmp_path, monkeypatch):
        monkeypatch.chdir(tmp_path)
        client.get("/api/me")
        folder = tmp_path / "linkedin_posts" / USER
        folder.mkdir(parents=True)
        for day, text in (("2026-10-01", "First take"), ("2026-10-09", "Second take")):
            (folder / f"{day}-pod-ep.md").write_text(
                f'---\ntitle: "She said "no""\n---\n\n## English\n\n{text}\n\n'
                "## Français (Québec)\n\nEn français\n",
                encoding="utf-8",
            )

    def test_two_posts_on_one_episode_are_both_reachable(self, posts):
        """They share their slug; by slug only the newest could be opened."""
        listed = client.get("/api/linkedin").json()
        assert [p["filename"] for p in listed] == [
            "2026-10-09-pod-ep.md",
            "2026-10-01-pod-ep.md",
        ]
        first = client.get("/api/linkedin/2026-10-01-pod-ep").json()
        second = client.get("/api/linkedin/2026-10-09-pod-ep").json()
        assert (first["content"], second["content"]) == ("First take", "Second take")
        # A bare slug still works, for the newest.
        assert client.get("/api/linkedin/pod-ep").json()["content"] == "Second take"

    def test_quotes_inside_a_title_are_kept(self, posts):
        assert client.get("/api/linkedin").json()[0]["title"] == 'She said "no"'


class TestUnreadableSources:
    def test_previewing_a_feed_that_cannot_be_read_is_an_error(self, monkeypatch):
        """It used to come back as a source with no episodes."""
        from p3 import downloader

        def refuse(method, url, **kwargs):
            raise OSError("timed out")

        monkeypatch.setattr(downloader, "_retry_request", refuse)
        resp = client.get(
            "/api/podcasts/preview", params={"url": "http://example.com/feed.xml"}
        )
        assert resp.status_code == 502
        assert "Could not read the feed" in resp.json()["detail"]

    def test_a_failed_apple_lookup_is_reported_not_a_crash(self, monkeypatch):
        import requests

        from p3 import url_resolver

        def offline(url, **kwargs):
            raise requests.ConnectionError("no network")

        monkeypatch.setattr(url_resolver.requests, "get", offline)
        resp = client.get(
            "/api/podcasts/preview",
            params={"url": "https://podcasts.apple.com/us/podcast/x/id123"},
        )
        assert resp.status_code == 400
        assert "Apple Podcasts lookup failed" in resp.json()["detail"]


class TestSearchFrench:
    def test_a_word_only_in_the_french_summary_is_found(self):
        db = deps.get_db()
        client.get("/api/me")
        pid = db.add_podcast("Pod", "http://example.com/rss")
        eid = db.add_episode(pid, "Ep", None, "http://example.com/1")
        db.link_episode(USER, eid)
        db.add_summary(eid, [], [], [], [], "A talk about growth.")
        db.update_summary_fields(
            eid, full_summary_fr="Une discussion sur la croissance."
        )

        results = client.get("/api/search", params={"q": "croissance"}).json()
        assert [r["episode_id"] for r in results] == [eid]
        assert "croissance" in results[0]["summary_snippet"]


class TestConfigFile:
    def test_sections_left_empty_read_as_empty(self, tmp_path):
        """YAML reads `settings:` with nothing under it as null."""
        path = tmp_path / "feeds.yaml"
        path.write_text("feeds:\nsettings:\n", encoding="utf-8")
        assert deps.read_config(path) == {"feeds": [], "settings": {}}
        assert deps.read_config(tmp_path / "missing.yaml") == {
            "feeds": [],
            "settings": {},
        }

    def test_the_cli_reads_it_the_same_way(self, tmp_path):
        from p3.cli import load_config

        path = tmp_path / "feeds.yaml"
        path.write_text("settings:\n", encoding="utf-8")
        assert load_config(str(path)) == {"feeds": [], "settings": {}}


class TestEpisodePosts:
    def test_lists_the_episodes_posts_with_their_grades(self, tmp_path, monkeypatch):
        from p3.writer import BlogWriter

        monkeypatch.chdir(tmp_path)
        client.get("/api/me")
        db = deps.get_db()
        pid = db.add_podcast("Pod A", "http://example.com/rss")
        eid = db.add_episode(pid, "Episode 1", datetime.now(), "http://example.com/1")
        other = db.add_episode(pid, "Episode 2", datetime.now(), "http://example.com/2")
        for e in (eid, other):
            db.link_episode(USER, e)
        writer = BlogWriter(db=None)
        meta = {
            "episode_title": "Episode 1",
            "podcast_title": "Pod A",
            "generated_at": "2026-11-14T12:00:00",
            "model_used": "gemma4:12b",
        }
        writer.save_blog_post(
            {
                "topic": "Rates",
                "slug": "rates",
                "final_post": "Post",
                "final_post_fr": "Billet",
                "final_grade": "A",
                "final_score": 92.0,
                "iterations": [
                    {"iteration": 1, "grade": "B", "score": 78.0, "feedback": ""},
                    {"iteration": 2, "grade": "A", "score": 92.0, "feedback": ""},
                ],
                "metadata": {**meta, "source_count": 2, "episode_ids": [other, eid]},
            },
            output_dir=str(tmp_path / "blog_posts" / USER),
        )
        writer.save_linkedin_post(
            {
                "english": "Hello",
                "french_quebec": "Bonjour",
                "slug": "pod-a-episode-1",
                "metadata": {**meta, "episode_id": other},
            },
            output_dir=str(tmp_path / "linkedin_posts" / USER),
        )
        # A post from before ids were kept names its episode.
        (tmp_path / "linkedin_posts" / USER / "2026-10-01-old.md").write_text(
            '---\ntitle: "Episode 1"\nsource_episode: "Episode 1"\n'
            'source_podcast: "Pod A"\n---\n\n## English\n\nOld\n'
        )
        posts = client.get(f"/api/episodes/{eid}/posts").json()
        assert [(p["kind"], p["slug"]) for p in posts] == [
            ("blog", "rates"),
            ("linkedin", "old"),
        ]
        assert posts[0]["grades"] == "B 78; A 92"
        assert posts[0]["final_score"] == 92.0 and posts[0]["content"]
        assert [
            p["kind"] for p in client.get(f"/api/episodes/{other}/posts").json()
        ] == [
            "blog",
            "linkedin",
        ]
        assert client.get("/api/episodes/9999/posts").status_code == 404


class TestDiscover:
    def test_marks_followed_feeds_and_checks_its_input(self, monkeypatch):
        from p3 import directory

        client.get("/api/me")
        db = deps.get_db()
        pid = db.add_podcast("Mine", "https://feeds.example.com/1")
        db.subscribe(USER, pid)
        shows = [
            {"name": n, "feed_url": f"https://feeds.example.com/{i}"}
            for i, n in ((1, "Mine"), (2, "New"))
        ]
        monkeypatch.setattr(directory, "search", lambda term, country, genre: shows)
        monkeypatch.setattr(directory, "top", lambda genre, country: shows[1:])
        hits = client.get("/api/podcasts/discover", params={"q": "x"}).json()
        assert [(h["name"], h["in_library"]) for h in hits] == [
            ("Mine", True),
            ("New", False),
        ]
        top = client.get("/api/podcasts/discover", params={"genre": 1321}).json()
        assert [h["name"] for h in top] == ["New"]
        assert client.get("/api/podcasts/discover").status_code == 400
        assert (
            client.get("/api/podcasts/discover", params={"genre": 1}).status_code == 400
        )
        categories = client.get("/api/podcasts/discover/categories").json()
        assert {"id": 1318, "name": "Technology"} in categories

        def down(*a):
            raise directory.DirectoryError("down")

        monkeypatch.setattr(directory, "search", down)
        assert (
            client.get("/api/podcasts/discover", params={"q": "x"}).status_code == 502
        )
