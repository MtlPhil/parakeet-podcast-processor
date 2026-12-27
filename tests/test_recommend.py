"""Likes, dislikes and what they recommend: feeds, Apple's directory and the
embedding model are stand-ins."""

import os
import tempfile
from datetime import datetime, timezone
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

_tmp_dir = tempfile.mkdtemp()
_tmp_db = os.path.join(_tmp_dir, "test.duckdb")

import p3.api.deps as deps

os.environ["P3_AUTH"] = "proxy"
os.environ["P3_DEV_USER"] = "tester"
USER = "tester"

from p3 import directory, recommend
from p3.api.main import app
from p3.api.tasks import daily_run
from p3.api.tasks import recommend as recommend_task
from p3.database import P3Database
from p3.downloader import PodcastDownloader

client = TestClient(app)
FEED = "https://feeds.example.com/econ"


@pytest.fixture(autouse=True)
def _env(monkeypatch):
    """A clean database, no real work: queued jobs are only recorded."""
    monkeypatch.setattr(deps, "_DB_PATH", _tmp_db)
    config = Path(_tmp_dir) / "feeds.yaml"
    config.write_text("feeds: []\nsettings: {}\n")
    monkeypatch.setattr(deps, "_CONFIG_PATH", str(config))
    deps.close_db()
    if os.path.exists(_tmp_db):
        os.unlink(_tmp_db)
    queued = []
    monkeypatch.setattr(
        recommend_task.job_runner, "enqueue", lambda fn, *args: queued.append(args)
    )
    yield queued
    deps.close_db()


@pytest.fixture
def library():
    """tester follows one show and has two of its episodes, summarized."""
    db = deps.get_db()
    pid = db.add_podcast("Econ Hour", FEED)
    ids = {}
    for name, topics in (
        ("Inflation", ["inflation", "central banks"]),
        ("Football", ["football transfers", "stadiums"]),
    ):
        ids[name] = db.add_episode(
            pid, name, datetime(2026, 12, 1), f"{FEED}/{name}.mp3", guid=f"g-{name}"
        )
        db.add_summary(ids[name], topics, [], [], [], f"All about {topics[0]}.")
    db.ensure_user(USER)
    return db, pid, ids


def _listed(title, notes="", guid=None):
    return {
        "title": title,
        "url": f"{FEED}/{title}.mp3",
        "date": datetime(2025, 1, 1, tzinfo=timezone.utc),
        "description": notes,
        "guid": guid or title,
    }


def _found(name, title, notes=""):
    return {
        "feed_url": f"https://other.example.com/{name}",
        "name": name,
        "artwork": None,
        "title": title,
        "description": notes,
        "guid": f"{name}-1",
    }


@pytest.fixture
def world(monkeypatch):
    """What the feed lists and the directory finds; ``terms`` are the
    searches sent."""
    state = {"feed": [], "directory": [], "terms": []}
    monkeypatch.setattr(
        PodcastDownloader, "list_preview_episodes", lambda self, url: state["feed"]
    )

    def search(term):
        state["terms"].append(term)
        return state["directory"]

    monkeypatch.setattr(directory, "search_episodes", search)
    return state


class FakeEmbedder:
    """Two meanings, money and sport, whatever the words."""

    model = "fake"

    def embed(self, texts):
        def vector(text):
            t = text.lower()
            money = any(w in t for w in ("inflation", "interest rate", "prix"))
            sport = any(w in t for w in ("football", "goalkeeper"))
            return [float(money), float(sport), 0.1]

        return [vector(t) for t in texts]


def _titles(items):
    return [i["title"] for i in items]


class TestRatings:
    def test_like_is_stored_and_queues_one_job(self, library, _env):
        _, _, ids = library
        url = f"/api/episodes/{ids['Inflation']}"
        assert client.get(url).json()["liked"] is False

        first = client.put(f"{url}/like").json()
        again = client.put(f"{url}/like").json()

        assert first["liked"] and first["job_id"] == again["job_id"]
        assert len(_env) == 1
        assert client.get(url).json()["liked"] is True
        liked = {
            s["episode_id"]: s["liked"] for s in client.get("/api/summaries").json()
        }
        assert liked == {ids["Inflation"]: True, ids["Football"]: False}
        assert client.get("/api/recommendations").json()["job_id"] == first["job_id"]

        client.delete(f"{url}/like")
        assert client.get(url).json()["liked"] is False

    def test_dislike_deletes_for_good_and_keeps_what_it_was_about(self, library):
        db, pid, ids = library
        eid = ids["Football"]

        assert client.post(f"/api/episodes/{eid}/dislike").json() == {"deleted": True}

        assert client.get(f"/api/episodes/{eid}").status_code == 404
        assert db.get_episode_by_id(eid) is None
        assert db.is_guid_deleted(USER, pid, "g-Football")
        assert "stadiums" in db.disliked_texts(USER, 10)[0]

    def test_a_plain_delete_says_nothing_about_taste(self, library):
        db, _, ids = library
        client.delete(f"/api/episodes/{ids['Football']}")
        assert db.disliked_texts(USER, 10) == []

    def test_ratings_are_each_users_own(self, library):
        db, pid, ids = library
        other = {"Remote-User": "bob"}
        eid = ids["Inflation"]
        assert client.put(f"/api/episodes/{eid}/like", headers=other).status_code == 404
        assert (
            client.post(f"/api/episodes/{eid}/dislike", headers=other).status_code
            == 404
        )
        db.subscribe("bob", pid)
        db.link_episode("bob", eid)
        client.put(f"/api/episodes/{eid}/like")
        assert not client.get(f"/api/episodes/{eid}", headers=other).json()["liked"]

        client.post(f"/api/episodes/{eid}/dislike", headers=other)
        assert client.get(f"/api/episodes/{eid}").json()["liked"] is True


class TestRecommender:
    def test_past_episodes_by_meaning_away_from_dislikes(self, library, world):
        db, pid, ids = library
        db.set_liked(USER, ids["Inflation"], True)
        client.post(f"/api/episodes/{ids['Football']}/dislike")
        world["feed"] = [
            _listed("Inflation", guid="g-Inflation"),  # in the library
            _listed("Football", guid="moved"),  # disliked, under a new id
            _listed("La hausse des prix"),  # shares no word with the like
            _listed("The goalkeeper"),
        ]

        found = recommend.Recommender(db, USER, FakeEmbedder()).build()

        assert _titles(found["episodes"]) == ["La hausse des prix"]
        episode = found["episodes"][0]
        assert episode["because"] == {"id": ids["Inflation"], "title": "Inflation"}
        assert episode["podcast_id"] == pid and episode["date"].startswith("2025")

    def test_at_most_two_of_a_show(self, library, world):
        db, _, ids = library
        db.set_liked(USER, ids["Inflation"], True)
        world["feed"] = [_listed(f"Interest rate {n}") for n in range(5)]
        found = recommend.Recommender(db, USER, FakeEmbedder()).build()
        assert len(found["episodes"]) == recommend.MAX_PER_SHOW

    def test_each_like_gets_a_turn(self, library, world, monkeypatch):
        db, _, ids = library
        for episode_id in ids.values():
            db.set_liked(USER, episode_id, True)
        monkeypatch.setattr(recommend, "MAX_PODCASTS", 2)
        world["directory"] = [
            _found("Money 1", "Inflation"),
            _found("Money 2", "Inflation"),
            _found("Match Day", "Football tonight"),
        ]
        found = recommend.Recommender(db, USER, FakeEmbedder()).build()
        assert {p["because"]["title"] for p in found["podcasts"]} == {
            "Inflation",
            "Football",
        }

    def test_new_shows_come_from_guests_and_topics(self, library, world):
        db, _, ids = library
        db.set_liked(USER, ids["Inflation"], True)
        db.replace_episode_speakers(
            ids["Inflation"],
            {
                "SPEAKER_00": {"name": "Ann Host", "role": "host", "seconds": 9},
                "SPEAKER_01": {"name": "Maya Okafor", "role": "guest", "seconds": 5},
            },
        )
        world["directory"] = [
            _found("Money Talk", "What an interest rate is", "<p>Notes &amp; more</p>"),
            _found("Money Talk", "Interest rate again"),
            _found("Econ Hour", "Inflation, mirrored"),  # followed, another feed
            _found("Match Day", "Football tonight"),
        ]

        found = recommend.Recommender(db, USER, FakeEmbedder()).build()

        assert world["terms"] == ["Maya Okafor", "inflation", "central banks"]
        names = [p["name"] for p in found["podcasts"]]
        assert names[0] == "Money Talk" and names.count("Money Talk") == 1
        assert "Econ Hour" not in names
        assert found["podcasts"][0]["description"] == "Notes & more"

    def test_by_words_when_the_model_is_down(self, library, world):
        db, _, ids = library
        db.set_liked(USER, ids["Inflation"], True)
        world["feed"] = [_listed("Gardening"), _listed("Inflation and central banks")]

        class Down:
            def embed(self, texts):
                raise RuntimeError("no Ollama")

        recommender = recommend.Recommender(db, USER, Down())
        assert _titles(recommender.build()["episodes"]) == [
            "Inflation and central banks"
        ]
        assert "no Ollama" in recommender.problems[0]

    def test_a_feed_or_directory_failure_is_noted_not_fatal(
        self, library, world, monkeypatch
    ):
        db, _, ids = library
        db.set_liked(USER, ids["Inflation"], True)

        def broken(*args):
            raise directory.DirectoryError("offline")

        monkeypatch.setattr(directory, "search_episodes", broken)
        monkeypatch.setattr(PodcastDownloader, "list_preview_episodes", broken)
        job_id = db.create_job("recommend", username=USER)
        monkeypatch.setattr(recommend_task, "_make_embedder", lambda s: FakeEmbedder())

        recommend_task.task_recommend(job_id, USER)

        job = db.get_job(job_id)
        assert job["status"] == "completed"
        assert "Econ Hour: offline" in job["error"]


class TestCurrent:
    @pytest.fixture
    def recommended(self, library, world):
        db, _, ids = library
        db.set_liked(USER, ids["Inflation"], True)
        world["feed"] = [_listed("Interest rate 1"), _listed("Interest rate 2")]
        world["directory"] = [_found("Money Talk", "Interest rate")]
        recommend.Recommender(db, USER, FakeEmbedder()).build()
        return library

    def _get(self):
        return client.get("/api/recommendations").json()

    def test_dismissed_stays_away(self, recommended):
        db = recommended[0]
        found = self._get()
        assert found["likes"] == 1 and found["updated_at"]
        for item in (found["episodes"][0], found["podcasts"][0]):
            client.post("/api/recommendations/dismiss", json={"key": item["key"]})
        after = self._get()
        assert _titles(after["episodes"]) == ["Interest rate 2"]
        assert after["podcasts"] == []
        rebuilt = recommend.Recommender(db, USER, FakeEmbedder()).build()
        assert _titles(rebuilt["episodes"]) == ["Interest rate 2"]

    def test_gone_once_added_or_the_like_is_taken_back(self, recommended):
        db, pid, ids = recommended
        eid = db.add_episode(
            pid, "Interest rate 1", None, "https://cdn/1", guid="Interest rate 1"
        )
        db.link_episode(USER, eid)
        assert _titles(self._get()["episodes"]) == ["Interest rate 2"]
        client.delete(f"/api/episodes/{ids['Inflation']}/like")
        assert self._get()["episodes"] == [] and self._get()["podcasts"] == []

    def test_nobody_else_sees_them_and_they_go_with_the_user(self, recommended):
        db = recommended[0]
        found = client.get("/api/recommendations", headers={"Remote-User": "bob"})
        assert found.json()["episodes"] == [] and found.json()["likes"] == 0
        db.delete_user(USER)
        assert db.get_state(f"recommendations:{USER}") is None


def test_the_daily_run_refreshes_them_only_with_likes(library, _env):
    db, _, ids = library
    daily_run.daily_finish("run-1", USER)
    kinds = [j["job_type"] for j in db.get_active_jobs(USER)]
    assert "recommend" not in kinds
    db.set_liked(USER, ids["Inflation"], True)
    daily_run.daily_finish("run-2", USER)
    assert "recommend" in [j["job_type"] for j in db.get_active_jobs(USER)]


def test_an_older_database_gets_likes(tmp_path):
    path = str(tmp_path / "old.duckdb")
    db = P3Database(path)
    pid = db.add_podcast("Pod", FEED)
    eid = db.add_episode(pid, "Ep", None, f"{FEED}/1")
    db.ensure_user("ann")
    db.conn.execute("ALTER TABLE user_deleted_episodes DROP COLUMN disliked")
    db.conn.execute("DELETE FROM schema_migrations WHERE version = 9")
    db.close()
    db = P3Database(path)
    db.set_liked("ann", eid, True)
    assert db.liked_episode_ids("ann") == {eid}
    db.close()
