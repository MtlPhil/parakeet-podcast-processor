"""Recommendations from the episodes a user liked: past episodes of the shows
they follow, and episodes of shows they don't, found in Apple's directory by
the liked episodes' guests and topics (only those words are sent).

Candidates are compared by meaning (the Ask embedding model) with each liked
episode; one nearer to an episode the user disliked is left out. Without the
embedding model the comparison is by shared words.
"""

import json
import logging
import math
from collections import Counter
from datetime import datetime
from typing import Any, Callable, Dict, List, Optional, Set, Tuple

from . import directory, youtube
from .chunker import clean_summary, notes_text, tokenize
from .database import P3Database
from .downloader import PodcastDownloader
from .embedder import Embedder

logger = logging.getLogger(__name__)

# The latest likes and dislikes that count.
MAX_LIKES = 20
MAX_DISLIKES = 50
# How many are shown, and how many of them may be of one show.
MAX_EPISODES = 4
MAX_PER_SHOW = 2
MAX_PODCASTS = 4
# Candidates compared by meaning: those sharing the most telling words with a
# liked episode, since feeds list thousands.
_SHORTLIST = 300
# Apple allows about 20 searches a minute.
_MAX_SEARCHES = 12
_TOPICS_PER_LIKE = 2
_TEXT_CHARS = 700
_EXCERPT_CHARS = 220

Scores = List[List[float]]


def taste_text(title: str, summary: Optional[Dict[str, Any]]) -> str:
    """What an episode is about, for comparing: its title, topics, themes and
    the start of its summary."""
    summary = summary or {}
    subjects = [*(summary.get("key_topics") or []), *(summary.get("themes") or [])]
    text = clean_summary(summary.get("full_summary") or "")
    return "\n".join(p for p in (title, ", ".join(subjects), text[:_TEXT_CHARS]) if p)


def _state_key(username: str) -> str:
    return f"recommendations:{username}"


def _dismissed_key(username: str) -> str:
    return f"recommendations_dismissed:{username}"


def _dismissed(db: P3Database, username: str) -> Set[str]:
    return set(json.loads(db.get_state(_dismissed_key(username)) or "[]"))


def dismiss(db: P3Database, username: str, key: str):
    """Never recommend this episode or show to the user again."""
    keys = sorted(_dismissed(db, username) | {key})
    db.set_state(_dismissed_key(username), json.dumps(keys))


def _title_key(title: Optional[str]) -> str:
    return " ".join(tokenize(title or ""))


def _feed_key(url: str) -> str:
    return url.split("://", 1)[-1].rstrip("/").lower()


class _Library:
    """What the user already has, deleted or dismissed."""

    def __init__(self, db: P3Database, username: str):
        self.dismissed = _dismissed(db, username)
        self.podcasts = {p["id"]: p for p in db.get_all_podcasts(username)}
        self.feeds = {_feed_key(p["rss_url"]) for p in self.podcasts.values()}
        self.names = {_title_key(p["title"]) for p in self.podcasts.values()} - {""}
        known = db.known_episodes(username)
        self.urls = {k["url"] for k in known}
        self.guids = {(k["podcast_id"], k["guid"]) for k in known if k["guid"]}
        # By title too: a feed may list an episode again under a new id.
        self.titles = {(k["podcast_id"], _title_key(k["title"])) for k in known}

    def wants_episode(self, podcast_id: int, episode: Dict[str, Any]) -> bool:
        return (
            podcast_id in self.podcasts
            and episode.get("url") not in self.urls
            and (podcast_id, episode["guid"]) not in self.guids
            and (podcast_id, _title_key(episode["title"])) not in self.titles
            and f"{podcast_id}:{episode['guid']}" not in self.dismissed
        )

    def wants_podcast(self, show: Dict[str, Any]) -> bool:
        return (
            _feed_key(show["feed_url"]) not in self.feeds
            and _title_key(show["name"]) not in self.names
            and show["feed_url"] not in self.dismissed
        )


def current(db: P3Database, username: str) -> Dict[str, Any]:
    """The stored recommendations still worth showing: not those added,
    deleted or dismissed since, nor those from a like taken back."""
    found = json.loads(db.get_state(_state_key(username)) or "{}")
    liked = db.liked_episode_ids(username)
    library = _Library(db, username)
    return {
        "episodes": [
            e
            for e in found.get("episodes", [])
            if e["because"]["id"] in liked and library.wants_episode(e["podcast_id"], e)
        ],
        "podcasts": [
            p
            for p in found.get("podcasts", [])
            if p["because"]["id"] in liked and library.wants_podcast(p)
        ],
        "likes": len(liked),
        "updated_at": found.get("updated_at"),
    }


class Recommender:
    def __init__(self, db: P3Database, username: str, embedder: Optional[Embedder]):
        self.db = db
        self.username = username
        self.embedder = embedder
        # What couldn't be read, one readable line each; never fatal.
        self.problems: List[str] = []

    def build(
        self, progress: Optional[Callable[[float, str], None]] = None
    ) -> Dict[str, Any]:
        """Work out the user's recommendations anew and store them."""
        report = progress or (lambda fraction, message: None)
        likes = self.db.liked_episodes(self.username, MAX_LIKES)
        dislikes = self.db.disliked_texts(self.username, MAX_DISLIKES)
        library = _Library(self.db, self.username)
        episodes: List[Dict[str, Any]] = []
        podcasts: List[Dict[str, Any]] = []
        if likes:
            report(0.0, "Reading the feeds you follow...")
            past = self._past_episodes(library)
            report(0.4, "Searching Apple's directory...")
            shows = self._new_shows(likes, library)
            report(0.6, "Comparing with what you liked...")
            tastes = [taste_text(e["title"], e["summary"]) for e in likes]
            episodes = self._best(
                past, likes, tastes, dislikes, "podcast_id", MAX_PER_SHOW, MAX_EPISODES
            )
            podcasts = self._best(
                shows, likes, tastes, dislikes, "feed_url", 1, MAX_PODCASTS
            )
        found = {
            "episodes": episodes,
            "podcasts": podcasts,
            "updated_at": datetime.now().isoformat(timespec="seconds"),
        }
        self.db.set_state(_state_key(self.username), json.dumps(found))
        return found

    def _past_episodes(self, library: _Library) -> List[Dict[str, Any]]:
        """What the user's shows offer that they don't have."""
        found = []
        for podcast in library.podcasts.values():
            if podcast["source_type"] == youtube.SOURCE_VIDEO:
                continue
            downloader = PodcastDownloader(db=self.db)
            try:
                listed = downloader.list_preview_episodes(podcast["rss_url"])
            except Exception as e:
                logger.warning("Listing %s failed: %s", podcast["title"], e)
                self.problems.append(f"{podcast['title']}: {e}")
                continue
            self.problems.extend(downloader.problems)
            for episode in listed:
                if not library.wants_episode(podcast["id"], episode):
                    continue
                date = episode["date"]
                found.append(
                    {
                        "key": f"{podcast['id']}:{episode['guid']}",
                        "podcast_id": podcast["id"],
                        "podcast_title": podcast["title"],
                        "guid": episode["guid"],
                        "title": episode["title"],
                        "date": date.isoformat() if date else None,
                        "description": notes_text(episode["description"]),
                    }
                )
        return found

    def _new_shows(
        self, likes: List[Dict[str, Any]], library: _Library
    ) -> List[Dict[str, Any]]:
        """Episodes of shows the user doesn't follow, on the liked episodes'
        guests and topics."""
        terms: List[str] = []
        for episode in likes:
            topics = (episode["summary"] or {}).get("key_topics") or []
            terms += [*episode["guests"], *topics[:_TOPICS_PER_LIKE]]
        found: Dict[Tuple[str, str], Dict[str, Any]] = {}
        for term in list(dict.fromkeys(terms))[:_MAX_SEARCHES]:
            try:
                results = directory.search_episodes(term)
            except directory.DirectoryError as e:
                logger.warning("Directory search failed: %s", e)
                self.problems.append(str(e))
                break
            for episode in results:
                if library.wants_podcast(episode):
                    found[episode["feed_url"], episode["title"]] = {
                        **episode,
                        "key": episode["feed_url"],
                        "description": notes_text(episode["description"]),
                    }
        return list(found.values())

    def _best(
        self,
        candidates: List[Dict[str, Any]],
        likes: List[Dict[str, Any]],
        tastes: List[str],
        dislikes: List[str],
        show: str,
        per_show: int,
        limit: int,
    ) -> List[Dict[str, Any]]:
        """The candidates nearest to a liked episode, each like in turn, at
        most ``per_show`` of each show (their ``show`` field), without those
        nearer to a disliked one."""
        texts = [f"{c['title']}\n{c['description'][:_TEXT_CHARS]}" for c in candidates]
        profiles = tastes + dislikes
        scores = _shared_words(texts, profiles)
        order = sorted(
            range(len(texts)), key=lambda i: max(scores[i][: len(tastes)]), reverse=True
        )[:_SHORTLIST]
        candidates = [candidates[i] for i in order]
        scores = self._by_meaning([texts[i] for i in order], profiles) or [
            scores[i] for i in order
        ]
        ranked = []
        for candidate, row in zip(candidates, scores):
            nearest = max(range(len(tastes)), key=lambda j: row[j])
            if row[nearest] > max(row[len(tastes) :], default=0.0):
                ranked.append((row[nearest], candidate, likes[nearest]))
        ranked.sort(key=lambda r: r[0], reverse=True)
        of_show: Counter = Counter()
        of_like: Counter = Counter()
        turns = []
        for _, candidate, liked in ranked:
            if of_show[candidate[show]] < per_show:
                of_show[candidate[show]] += 1
                turns.append((of_like[liked["id"]], candidate, liked))
                of_like[liked["id"]] += 1
        # Every like's best, then every like's second best...: one like with
        # many close matches would otherwise fill the list.
        turns.sort(key=lambda t: t[0])
        return [
            {
                **candidate,
                "description": _excerpt(candidate["description"]),
                "because": {"id": liked["id"], "title": liked["title"]},
            }
            for _, candidate, liked in turns[:limit]
        ]

    def _by_meaning(self, texts: List[str], profiles: List[str]) -> Optional[Scores]:
        """How close each text is to each profile (cosine), or None when the
        embedding model can't be used."""
        if self.embedder is None or not texts:
            return None
        try:
            vectors = self.embedder.embed(texts + profiles)
        except Exception as e:
            logger.warning("Embedding failed, comparing by words: %s", e)
            self.problems.append(f"Compared by words only: {e}")
            self.embedder = None
            return None
        targets = vectors[len(texts) :]
        return [
            [sum(a * b for a, b in zip(v, t)) for t in targets]
            for v in vectors[: len(texts)]
        ]


def _excerpt(text: str) -> str:
    text = " ".join(text.split())
    if len(text) <= _EXCERPT_CHARS:
        return text
    return text[:_EXCERPT_CHARS].rsplit(" ", 1)[0] + "…"


def _shared_words(texts: List[str], profiles: List[str]) -> Scores:
    """How much each text shares with each profile: the words in common, rare
    ones counting more, over the text's length."""
    words = [set(tokenize(t)) for t in texts]
    wanted = [set(tokenize(p)) for p in profiles]
    counts = Counter(w for ws in words for w in ws)
    weight = {w: math.log(1 + len(texts) / n) for w, n in counts.items()}
    return [
        [sum(weight[w] for w in ws & ps) / math.sqrt(len(ws) or 1) for ps in wanted]
        for ws in words
    ]
