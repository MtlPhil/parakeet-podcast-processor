"""Tests for downloader utilities.

Most tests here exercise pure utility functions without importing the full
downloader module (which requires feedparser, which may not be installable
in all environments). TestProcessFeedResume does import it — network and
ffmpeg calls are mocked out, matching the "no mocking of external services
beyond that" convention: only PodcastDownloader's own methods are stubbed.
"""

import hashlib
import re
from unittest.mock import MagicMock


def _safe_filename(title: str, max_length: int = 50) -> str:
    """Mirror of p3.downloader._safe_filename for isolated testing."""
    cleaned = re.sub(r"[^\w\s-]", "", title)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    if not cleaned:
        cleaned = "untitled"
    return cleaned[:max_length]


class TestSafeFilename:
    def test_basic_title(self):
        assert _safe_filename("My Podcast Episode") == "My Podcast Episode"

    def test_special_characters_stripped(self):
        result = _safe_filename("Episode: The Best! (Part 1)")
        assert ":" not in result
        assert "!" not in result
        assert "(" not in result

    def test_truncation(self):
        long_title = "A" * 100
        result = _safe_filename(long_title, max_length=50)
        assert len(result) == 50

    def test_empty_title(self):
        assert _safe_filename("") == "untitled"

    def test_all_special_chars(self):
        assert _safe_filename("!!!???...") == "untitled"

    def test_whitespace_collapse(self):
        result = _safe_filename("Too   many    spaces")
        assert "  " not in result


class TestProcessFeedResume:
    """A completed download+normalize must survive an interrupted process:
    process_feed uses a stable (non-timestamped) filename per episode and
    reuses it if already present, instead of redoing the download and the
    slow ffmpeg normalize."""

    def _episode(self, url="http://example.com/ep.mp3", title="Ep 1"):
        return {
            "title": title,
            "url": url,
            "date": None,
            "description": "",
            "guid": url,
        }

    def _downloader(self, tmp_path, progress_callback=None):
        from p3.downloader import PodcastDownloader

        db = MagicMock()
        db.get_podcast_by_url.return_value = {"id": 1, "title": "Pod"}
        db.episode_exists.return_value = False
        db.get_episode_url_by_guid.return_value = None
        dl = PodcastDownloader(
            db=db,
            data_dir=str(tmp_path),
            max_episodes=5,
            progress_callback=progress_callback,
        )
        return dl, db

    def test_reuses_existing_file_without_redownloading(self, tmp_path, monkeypatch):
        ep = self._episode()
        dl, db = self._downloader(tmp_path)
        monkeypatch.setattr(dl, "fetch_episodes", lambda url: [ep])

        # Pre-create the deterministic output file, as if a prior run
        # finished the download+normalize but was interrupted before recording it.
        url_hash = hashlib.sha1(ep["url"].encode()).hexdigest()[:10]
        expected_path = tmp_path / "audio" / f"1_Ep 1_{url_hash}.wav"
        expected_path.parent.mkdir(parents=True, exist_ok=True)
        expected_path.write_bytes(b"fake audio")

        def boom(*a, **k):
            raise AssertionError("should not re-download when the file already exists")

        monkeypatch.setattr(dl, "download_episode", boom)

        count = dl.process_feed("http://example.com/feed.xml")

        assert count == 1
        db.add_episode.assert_called_once()
        assert db.add_episode.call_args.kwargs["file_path"] == str(expected_path)

    def test_downloads_when_no_existing_file(self, tmp_path, monkeypatch):
        ep = self._episode(url="http://example.com/ep2.mp3", title="Ep 2")
        dl, db = self._downloader(tmp_path)
        monkeypatch.setattr(dl, "fetch_episodes", lambda url: [ep])
        monkeypatch.setattr(
            dl, "download_episode", lambda url, filename: f"data/audio/{filename}.wav"
        )

        count = dl.process_feed("http://example.com/feed.xml")

        assert count == 1
        db.add_episode.assert_called_once()

    def test_progress_callback_reports_per_episode_messages(
        self, tmp_path, monkeypatch
    ):
        ep = self._episode(url="http://example.com/ep3.mp3", title="Ep 3")
        calls = []
        dl, db = self._downloader(
            tmp_path,
            progress_callback=lambda done, total, msg: calls.append((done, total, msg)),
        )
        monkeypatch.setattr(dl, "fetch_episodes", lambda url: [ep])
        monkeypatch.setattr(
            dl, "download_episode", lambda url, filename: f"data/audio/{filename}.wav"
        )

        dl.process_feed("http://example.com/feed.xml")

        assert calls == [
            (0, 1, "Downloading: Ep 3"),
            (1, 1, "Downloaded: Ep 3"),
        ]

    def test_skips_episodes_already_in_db(self, tmp_path, monkeypatch):
        ep = self._episode()
        dl, db = self._downloader(tmp_path)
        db.episode_exists.return_value = True
        monkeypatch.setattr(dl, "fetch_episodes", lambda url: [ep])

        count = dl.process_feed("http://example.com/feed.xml")

        assert count == 0
        db.add_episode.assert_not_called()

    def test_episode_guids_downloads_only_selected_episodes(
        self, tmp_path, monkeypatch
    ):
        def ep(guid, title):
            return {
                "title": title,
                "url": f"http://x/{guid}.mp3",
                "date": None,
                "description": "",
                "guid": guid,
            }

        eps = [ep("a", "A"), ep("b", "B"), ep("c", "C")]
        # max_episodes=1 in _downloader; the explicit selection must still
        # win over that default top-N limit.
        dl, db = self._downloader(tmp_path)
        monkeypatch.setattr(dl, "_rss_episodes", lambda url: eps)
        monkeypatch.setattr(
            dl, "download_episode", lambda url, filename: f"data/audio/{filename}.wav"
        )

        count = dl.process_feed("http://example.com/feed.xml", episode_guids=["a", "c"])

        assert count == 2
        titles = {c.kwargs["title"] for c in db.add_episode.call_args_list}
        assert titles == {"A", "C"}

    def test_empty_episode_guids_downloads_nothing(self, tmp_path, monkeypatch):
        # Adding a podcast with no episode picked must not fall back to top-N.
        dl, db = self._downloader(tmp_path)
        monkeypatch.setattr(
            dl,
            "_rss_episodes",
            lambda url: [
                {
                    "title": "A",
                    "url": "http://x/a.mp3",
                    "date": None,
                    "description": "",
                    "guid": "a",
                }
            ],
        )
        monkeypatch.setattr(
            dl, "download_episode", lambda url, filename: f"data/audio/{filename}.wav"
        )

        assert dl.process_feed("http://example.com/feed.xml", episode_guids=[]) == 0
        db.add_episode.assert_not_called()


class TestFetchEpisodesDates:
    _FEED = """<?xml version="1.0"?><rss version="2.0"><channel><title>T</title>
<item><title>A</title><pubDate>Tue, 02 Sep 2025 14:30:00 -0400</pubDate>
<enclosure url="http://x/a.mp3" type="audio/mpeg"/></item>
<item><title>B</title><enclosure url="http://x/b.mp3" type="audio/mpeg"/></item>
</channel></rss>"""

    def test_publication_dates_are_utc_or_none(self, tmp_path, monkeypatch):
        from datetime import datetime, timezone

        import feedparser

        from p3 import downloader

        feed = feedparser.parse(self._FEED)
        monkeypatch.setattr(downloader, "_read_feed", lambda url: feed)
        dl = downloader.PodcastDownloader(db=MagicMock(), data_dir=str(tmp_path))

        episodes = dl.fetch_episodes("http://example.com/rss")

        assert episodes[0]["date"] == datetime(2025, 9, 2, 18, 30, tzinfo=timezone.utc)
        assert episodes[1]["date"] is None


class TestListPreviewEpisodes:
    """The preview listing shown when hand-picking episodes at add time."""

    def test_rss_returns_every_entry_ignoring_max_episodes(self, tmp_path, monkeypatch):
        import feedparser

        from p3 import downloader

        feed_xml = """<?xml version="1.0"?><rss version="2.0"><channel><title>T</title>
<item><title>A</title><enclosure url="http://x/a.mp3" type="audio/mpeg"/></item>
<item><title>B</title><enclosure url="http://x/b.mp3" type="audio/mpeg"/></item>
<item><title>C</title><enclosure url="http://x/c.mp3" type="audio/mpeg"/></item>
</channel></rss>"""
        feed = feedparser.parse(feed_xml)
        monkeypatch.setattr(downloader, "_read_feed", lambda url: feed)
        dl = downloader.PodcastDownloader(
            db=MagicMock(), data_dir=str(tmp_path), max_episodes=1
        )

        episodes = dl.list_preview_episodes("http://example.com/rss")

        assert [e["title"] for e in episodes] == ["A", "B", "C"]

    def test_playlist_is_rejected(self, tmp_path):
        import pytest

        from p3 import downloader

        dl = downloader.PodcastDownloader(db=MagicMock(), data_dir=str(tmp_path))

        with pytest.raises(ValueError):
            dl.list_preview_episodes("https://www.youtube.com/playlist?list=PL1")

    def test_single_video_needs_no_network_call(self, tmp_path):
        from p3 import downloader

        dl = downloader.PodcastDownloader(db=MagicMock(), data_dir=str(tmp_path))
        vid = "a" * 11

        [episode] = dl.list_preview_episodes(f"https://youtu.be/{vid}")

        assert episode["guid"] == vid

    def test_channel_maps_fields_and_uses_12_month_cutoff(self, tmp_path, monkeypatch):
        from datetime import datetime, timedelta, timezone

        from p3 import downloader
        from p3 import youtube as yt_module

        captured = {}

        def fake_since(channel, since, max_scan=500):
            captured["channel"] = channel
            captured["since"] = since
            return [
                {
                    "id": "vid1",
                    "title": "A talk",
                    "date": datetime(2024, 1, 1, tzinfo=timezone.utc),
                    "description": "desc",
                }
            ]

        monkeypatch.setattr(yt_module, "list_channel_videos_since", fake_since)
        dl = downloader.PodcastDownloader(db=MagicMock(), data_dir=str(tmp_path))
        channel_url = f"https://www.youtube.com/channel/UC{'a' * 22}"

        episodes = dl.list_preview_episodes(channel_url)

        assert episodes == [
            {
                "title": "A talk",
                "url": yt_module.video_url("vid1"),
                "date": datetime(2024, 1, 1, tzinfo=timezone.utc),
                "description": "desc",
                "guid": "vid1",
            }
        ]
        assert captured["channel"] == channel_url
        now = datetime.now(timezone.utc)
        # Roughly a year back (30-day months), with slack for test runtime.
        assert now - timedelta(days=370) < captured["since"] < now - timedelta(days=350)


class TestConfigFeedImport:
    """feeds.yaml entries are imported into the library once."""

    def test_new_library_imports_every_feed_once(self, tmp_path):
        from p3.database import P3Database
        from p3.downloader import mark_config_feeds_imported, new_config_feeds

        db = P3Database(str(tmp_path / "test.duckdb"))
        feeds = [{"name": "A", "url": "http://a"}, {"name": "B", "url": "http://b"}]
        assert new_config_feeds(db, feeds) == feeds

        mark_config_feeds_imported(db, feeds[:1])
        assert new_config_feeds(db, feeds) == feeds[1:]
        db.close()

    def test_existing_library_baselines_current_feeds(self, tmp_path):
        # Feeds already in use before import-once existed are not imported
        # again, so a podcast deleted in the web app stays deleted.
        from p3.database import P3Database
        from p3.downloader import new_config_feeds

        db = P3Database(str(tmp_path / "test.duckdb"))
        db.add_podcast("Kept", "http://a")
        feeds = [{"name": "A", "url": "http://a"}, {"name": "Gone", "url": "http://b"}]
        assert new_config_feeds(db, feeds) == []

        added = [{"name": "C", "url": "http://c"}]
        assert new_config_feeds(db, feeds + added) == added
        db.close()


class TestProblemsAreRecorded:
    """Failures never stop a fetch but must be reported with their reason."""

    def test_unreadable_feed_is_a_problem(self, tmp_path, monkeypatch):
        import feedparser

        from p3 import downloader

        feed = feedparser.parse("not a feed")
        monkeypatch.setattr(downloader, "_read_feed", lambda url: feed)
        dl = downloader.PodcastDownloader(db=MagicMock(), data_dir=str(tmp_path))

        assert dl.fetch_episodes("http://example.com/rss") == []
        assert len(dl.problems) == 1
        assert "http://example.com/rss" in dl.problems[0]

    def test_failed_download_names_the_episode_and_reason(self, tmp_path, monkeypatch):
        import feedparser

        from p3 import downloader

        xml = """<?xml version="1.0"?><rss version="2.0"><channel><title>T</title>
<item><title>A</title><enclosure url="http://x/a.mp3" type="audio/mpeg"/></item>
</channel></rss>"""
        feed = feedparser.parse(xml)
        monkeypatch.setattr(downloader, "_read_feed", lambda url: feed)

        def refuse(*args, **kwargs):
            raise OSError("connection refused")

        monkeypatch.setattr(downloader, "_retry_request", refuse)
        db = MagicMock()
        db.get_podcast_by_url.return_value = {"id": 1}
        db.episode_exists.return_value = False
        db.get_episode_url_by_guid.return_value = None
        dl = downloader.PodcastDownloader(db=db, data_dir=str(tmp_path))

        assert dl.process_feed("http://example.com/rss") == 0
        assert dl.problems == ["Download failed for A: connection refused"]

    def test_audio_is_requested_as_a_browser(self, tmp_path, monkeypatch):
        from p3 import downloader

        seen = {}

        def respond(method, url, **kwargs):
            seen.update(kwargs)
            return MagicMock(iter_content=lambda chunk_size: [b"audio"])

        monkeypatch.setattr(downloader, "_retry_request", respond)
        dl = downloader.PodcastDownloader(db=MagicMock(), data_dir=str(tmp_path))
        monkeypatch.setattr(dl, "_normalize", lambda path, name: f"{name}.wav")

        assert dl.download_episode("http://x/a.mp3", "a") == "a.wav"
        assert seen["headers"]["User-Agent"].startswith("Mozilla/5.0")

    def test_ffmpeg_output_that_is_not_utf8_is_not_an_error(
        self, tmp_path, monkeypatch
    ):
        """ffmpeg cuts long show notes mid-character when it prints them."""
        import sys

        from p3 import downloader

        real_run = downloader.subprocess.run

        def ffmpeg(cmd, **kwargs):
            script = (
                "import sys; open(sys.argv[1], 'wb').write(b'audio'); "
                "sys.stderr.buffer.write(b'subscribe\\xe2\\n  : more')"
            )
            return real_run([sys.executable, "-c", script, cmd[-1]], **kwargs)

        monkeypatch.setattr(downloader.subprocess, "run", ffmpeg)
        dl = downloader.PodcastDownloader(db=MagicMock(), data_dir=str(tmp_path))

        for convert in (
            lambda: dl._normalize("in.mp3", "a"),
            lambda: dl._fallback_conversion("in.mp3", dl.audio_dir / "b.wav"),
        ):
            path = convert()
            assert path is not None
            with open(path, "rb") as f:
                assert f.read() == b"audio"
        assert not list(dl.audio_dir.glob("*.partial"))

    def test_deleted_episodes_are_skipped_not_problems(self, tmp_path, monkeypatch):
        import feedparser

        from p3 import downloader

        xml = """<?xml version="1.0"?><rss version="2.0"><channel><title>T</title>
<item><title>A</title><enclosure url="http://x/a.mp3" type="audio/mpeg"/></item>
</channel></rss>"""
        feed = feedparser.parse(xml)
        monkeypatch.setattr(downloader, "_read_feed", lambda url: feed)
        db = MagicMock()
        db.get_podcast_by_url.return_value = {"id": 1}
        db.episode_exists.return_value = True
        db.is_url_deleted.return_value = True
        dl = downloader.PodcastDownloader(db=db, data_dir=str(tmp_path), username="ann")

        assert dl.process_feed("http://example.com/rss") == 0
        assert dl.skipped == ["A"]
        assert dl.problems == []


class TestShowNotes:
    """The feed's show notes are kept with each episode."""

    def test_full_content_wins_over_a_teaser_description(self):
        from p3.downloader import _show_notes

        entry = {
            "description": "Teaser",
            "content": [{"value": "<p>With guest Aishwarya Srinivasan</p>"}],
        }
        assert _show_notes(entry) == "<p>With guest Aishwarya Srinivasan</p>"
        assert _show_notes({"description": "Only this"}) == "Only this"
        assert _show_notes({"description": "Long description", "content": [{}]}) == (
            "Long description"
        )
        assert _show_notes({}) == ""

    def _downloader(self, tmp_path, monkeypatch, exists):
        from p3.downloader import PodcastDownloader

        db = MagicMock()
        db.get_podcast_by_url.return_value = {"id": 1, "title": "Pod"}
        db.episode_exists.return_value = exists
        db.was_deleted.return_value = False
        db.get_episode_url_by_guid.return_value = None
        dl = PodcastDownloader(db=db, data_dir=str(tmp_path), max_episodes=5)
        ep = {
            "title": "Ep",
            "url": "http://example.com/ep.mp3",
            "date": None,
            "description": "Notes",
            "guid": "g",
        }
        monkeypatch.setattr(dl, "fetch_episodes", lambda url: [ep])
        monkeypatch.setattr(dl, "_was_deleted", lambda *a: False)
        monkeypatch.setattr(dl, "_claim_existing", lambda *a: False)
        monkeypatch.setattr(
            dl, "download_episode", lambda url, filename: f"data/audio/{filename}.wav"
        )
        return dl, db

    def test_new_episode_is_stored_with_its_notes(self, tmp_path, monkeypatch):
        dl, db = self._downloader(tmp_path, monkeypatch, exists=False)
        dl.process_feed("http://example.com/feed.xml")
        assert db.add_episode.call_args.kwargs["description"] == "Notes"

    def test_known_episode_gets_missing_notes(self, tmp_path, monkeypatch):
        dl, db = self._downloader(tmp_path, monkeypatch, exists=True)
        dl.process_feed("http://example.com/feed.xml")
        db.set_missing_description.assert_called_once_with(
            "http://example.com/ep.mp3", "Notes"
        )
        db.add_episode.assert_not_called()


class TestFillMissingShowNotes:
    def test_rss_by_url_then_title_and_youtube(self, tmp_path, monkeypatch):
        from datetime import datetime

        from p3 import youtube
        from p3.database import P3Database
        from p3.downloader import PodcastDownloader

        db = P3Database(str(tmp_path / "test.duckdb"))
        try:
            rss = db.add_podcast("Pod", "http://example.com/rss")
            yt = db.add_podcast(
                "Chan", "https://www.youtube.com/@chan", source_type="youtube_channel"
            )
            a = db.add_episode(rss, "A", datetime.now(), "http://x/a.mp3")
            b = db.add_episode(rss, "B", datetime.now(), "http://x/b-old.mp3")
            c = db.add_episode(rss, "C", datetime.now(), "http://x/c.mp3")
            v = db.add_episode(
                yt, "V", datetime.now(), "https://www.youtube.com/watch?v=abc"
            )
            dl = PodcastDownloader(db=db, data_dir=str(tmp_path))
            listing = [
                {"url": "http://x/a.mp3", "title": "A", "description": "Notes A"},
                # The feed changed B's URL; it's found by title.
                {"url": "http://x/b-new.mp3", "title": "B ", "description": "Notes B"},
            ]
            monkeypatch.setattr(dl, "_rss_episodes", lambda url: listing)
            monkeypatch.setattr(
                youtube, "get_video_info", lambda url: {"description": "Notes V"}
            )
            assert dl.fill_missing_show_notes() == 3
            notes = {i: db.get_episode_by_id(i)["description"] for i in (a, b, c, v)}
            assert notes == {a: "Notes A", b: "Notes B", c: None, v: "Notes V"}
        finally:
            db.close()


class TestReadingFeeds:
    _FEED = b"""<?xml version="1.0"?><rss version="2.0"><channel><title>T</title>
<item><title>Typed</title><enclosure url="http://x/a.mp3" type="audio/mpeg"/></item>
<item><title>Untyped</title><enclosure url="http://x/b.m4a?token=1"/></item>
<item><title>Video</title><enclosure url="http://x/c.mp4" type="video/mp4"/></item>
<item><title>No file</title></item>
</channel></rss>"""

    def _serve(self, monkeypatch, seen=None):
        from p3 import downloader

        def respond(method, url, **kwargs):
            if seen is not None:
                seen.update(kwargs)
            return MagicMock(content=self._FEED, headers={})

        monkeypatch.setattr(downloader, "_retry_request", respond)
        return downloader

    def test_the_feed_download_has_a_time_limit(self, tmp_path, monkeypatch):
        seen = {}
        downloader = self._serve(monkeypatch, seen)
        dl = downloader.PodcastDownloader(db=MagicMock(), data_dir=str(tmp_path))
        assert dl.fetch_episodes("http://example.com/rss")
        assert seen["timeout"] == 60

    def test_an_enclosure_without_a_type_is_recognized_by_its_name(
        self, tmp_path, monkeypatch
    ):
        downloader = self._serve(monkeypatch)
        dl = downloader.PodcastDownloader(db=MagicMock(), data_dir=str(tmp_path))
        episodes = dl.fetch_episodes("http://example.com/rss")
        assert [e["title"] for e in episodes] == ["Typed", "Untyped"]
        assert dl.problems == []

    def test_a_feed_that_cannot_be_downloaded_is_a_problem(self, tmp_path, monkeypatch):
        from p3 import downloader

        def refuse(method, url, **kwargs):
            raise OSError("timed out")

        monkeypatch.setattr(downloader, "_retry_request", refuse)
        dl = downloader.PodcastDownloader(db=MagicMock(), data_dir=str(tmp_path))
        assert dl.fetch_episodes("http://example.com/rss") == []
        assert dl.problems == [
            "Could not read the feed http://example.com/rss: timed out"
        ]
